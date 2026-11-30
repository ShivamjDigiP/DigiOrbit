import { randomUUID } from "crypto";
import type { AuditEntry } from "../store";
import { authKey } from "../auth/context";
import { storeDb, storeReady } from "../../modules/store/db";
import { dropExpiredPending, PENDING_TTL_MS, putPending, takePending } from "../../modules/store/pending";

// The approval gate. The LLM can only call propose(); nothing executes until
// resolve(id, "approve") is called by the user-facing API,.
// Pending proposals live in the store_pending table (not server memory) so approving works even when the
// approve request lands on a different server instance than the one that created the proposal.
export type Pending = {
  id: string;
  tool: string;
  args: unknown;
  summary: string;
  details?: string;
  createdAt: number;
};

export const TTL_MS = PENDING_TTL_MS;
// Rows are kept per person (authKey()): nobody can approve someone else's proposal.

export async function propose(tool: string, args: unknown, summary: string, details?: string): Promise<Pending> {
  const p: Pending = { id: randomUUID(), tool, args, summary, details, createdAt: Date.now() };
  await storeReady();
  const d = storeDb();
  dropExpiredPending(d);
  putPending(d, authKey(), p);
  return p;
}

export type Deps = {
  run: (tool: string, args: unknown) => Promise<unknown>;
  audit: (e: Omit<AuditEntry, "at">) => Promise<void>;
  now?: () => number;
};

export type Outcome =
  | { ok: true; result: unknown; summary: string }
  | { ok: false; error: string; summary?: string };

const SAFE_ID = /^[0-9a-f-]{36}$/i;

export async function resolve(id: string, decision: "approve" | "reject", deps: Deps): Promise<Outcome> {
  if (!SAFE_ID.test(id)) return { ok: false, error: "Unknown or already handled action." };
  // read and delete in one step: single use, so replaying the same id can never run it twice
  await storeReady();
  const p: Pending | null = takePending(storeDb(), authKey(), id);
  if (!p) return { ok: false, error: "Unknown or already handled action." };

  if (decision === "reject") {
    await deps.audit({ event: "rejected", tool: p.tool, summary: p.summary });
    return { ok: false, error: "Rejected. Nothing was changed.", summary: p.summary };
  }
  if ((deps.now?.() ?? Date.now()) - p.createdAt > TTL_MS) {
    await deps.audit({ event: "expired", tool: p.tool, summary: p.summary });
    return { ok: false, error: "This request expired (15 min). Ask again.", summary: p.summary };
  }

  await deps.audit({ event: "approved", tool: p.tool, summary: p.summary });
  try {
    const result = await deps.run(p.tool, p.args);
    await deps.audit({ event: "executed", tool: p.tool, summary: p.summary });
    return { ok: true, result, summary: p.summary };
  } catch (e) {
    const error = (e as Error).message;
    await deps.audit({ event: "failed", tool: p.tool, summary: p.summary, detail: error });
    return { ok: false, error, summary: p.summary };
  }
}
