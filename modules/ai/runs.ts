import { createHash, randomUUID } from "node:crypto";
import { db } from "@/lib/db";

// ai_runs: the cost log and the monthly cap. Amounts are micro-dollars (1 USD = 1_000_000).
export type RunStatus = "ok" | "ungrounded" | "error" | "capped" | "no_provider";
export type RunRecord = {
  workspaceId: string; job: string; provider: string; model: string; promptKey: string; promptVersion: number; inputHash: string;
  inTokens?: number; outTokens?: number; costMicroUsd?: number; grounded?: boolean; status: RunStatus; ms?: number; now?: number;
};

export const inputHash = (promptKey: string, version: number, facts: unknown) => createHash("sha256").update(`${promptKey}@${version}:${JSON.stringify(facts)}`).digest("hex").slice(0, 32);

export function recordRun(r: RunRecord): string {
  const id = randomUUID();
  db()
    .prepare("INSERT INTO ai_runs (id, workspace_id, job, provider, model, prompt_key, prompt_version, input_hash, in_tokens, out_tokens, cost_micro_usd, grounded, status, ms, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(id, r.workspaceId, r.job, r.provider, r.model, r.promptKey, r.promptVersion, r.inputHash, r.inTokens ?? 0, r.outTokens ?? 0, r.costMicroUsd ?? 0, r.grounded ? 1 : 0, r.status, r.ms ?? 0, r.now ?? Date.now());
  return id;
}

// Monthly cap per org in US dollars: AI_MONTHLY_CAP_USD, default 5. A value of 0 blocks all runs; a bad value uses the default.
export function monthlyCapUsd(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.AI_MONTHLY_CAP_USD;
  if (raw === undefined || raw.trim() === "") return 5;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 5;
}

export const monthStart = (now = Date.now()) => {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
};

export function monthSpendMicro(workspaceId: string, now = Date.now()): number {
  const row = db().prepare("SELECT COALESCE(SUM(cost_micro_usd), 0) AS s FROM ai_runs WHERE workspace_id = ? AND created_at >= ?").get(workspaceId, monthStart(now)) as { s: number };
  return row.s;
}

export type CapState = { capUsd: number; spentUsd: number; remainingUsd: number; reached: boolean; message: string | null };

export function capState(workspaceId: string, now = Date.now(), env: NodeJS.ProcessEnv = process.env): CapState {
  const capUsd = monthlyCapUsd(env);
  const spentMicro = monthSpendMicro(workspaceId, now);
  const reached = spentMicro >= capUsd * 1_000_000;
  return {
    capUsd,
    spentUsd: spentMicro / 1_000_000,
    remainingUsd: Math.max(0, capUsd - spentMicro / 1_000_000),
    reached,
    message: reached ? `The monthly AI limit of $${capUsd.toFixed(2)} for this organisation is reached. AI drafting is paused until next month; text is built from the facts instead.` : null,
  };
}

export type Usage = { month: string; capUsd: number; spentUsd: number; remainingUsd: number; capReached: boolean; runsByJob: { job: string; runs: number; costUsd: number; used: number; ungrounded: number; failed: number; refused: number }[] };

export function usage(workspaceId: string, now = Date.now(), env: NodeJS.ProcessEnv = process.env): Usage {
  const cap = capState(workspaceId, now, env);
  const rows = db()
    .prepare(
      `SELECT job, COUNT(*) AS runs, SUM(cost_micro_usd) AS cost, SUM(grounded) AS used,
              SUM(status = 'ungrounded') AS ungrounded, SUM(status = 'error') AS failed, SUM(status IN ('capped', 'no_provider')) AS refused
       FROM ai_runs WHERE workspace_id = ? AND created_at >= ? GROUP BY job ORDER BY job`,
    )
    .all(workspaceId, monthStart(now)) as { job: string; runs: number; cost: number; used: number; ungrounded: number; failed: number; refused: number }[];
  return {
    month: new Date(monthStart(now)).toISOString().slice(0, 7),
    capUsd: cap.capUsd,
    spentUsd: cap.spentUsd,
    remainingUsd: cap.remainingUsd,
    capReached: cap.reached,
    runsByJob: rows.map((r) => ({ job: r.job, runs: r.runs, costUsd: (r.cost ?? 0) / 1_000_000, used: r.used ?? 0, ungrounded: r.ungrounded ?? 0, failed: r.failed ?? 0, refused: r.refused ?? 0 })),
  };
}
