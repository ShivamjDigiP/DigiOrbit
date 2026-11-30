import type { DatabaseSync } from "node:sqlite";

// SQL for proposed actions waiting for approval. Shape matches Pending in lib/approval/gate.ts.
export const PENDING_TTL_MS = 15 * 60_000;
const GRACE_MS = 60_000; // kept a minute past the TTL so a late click gets "expired", not "unknown"

export type PendingRow = { id: string; tool: string; args: unknown; summary: string; details?: string; createdAt: number };
type Raw = { id: string; tool: string; args_json: string; summary: string; details: string | null; created_at: number; expires_at: number };

export function putPending(d: DatabaseSync, user: string, p: PendingRow, onlyIfMissing = false) {
  d.prepare(
    `INSERT INTO store_pending (user_key, id, tool, args_json, summary, details, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (user_key, id) DO ${onlyIfMissing ? "NOTHING" : "UPDATE SET tool = excluded.tool, args_json = excluded.args_json, summary = excluded.summary, details = excluded.details, created_at = excluded.created_at, expires_at = excluded.expires_at"}`,
  ).run(user, p.id, p.tool, JSON.stringify(p.args ?? null), p.summary, p.details ?? null, p.createdAt, p.createdAt + PENDING_TTL_MS + GRACE_MS);
}

// Reads and deletes in one statement, so an id can only be used once.
export function takePending(d: DatabaseSync, user: string, id: string, now = Date.now()): PendingRow | null {
  const r = d.prepare("DELETE FROM store_pending WHERE user_key = ? AND id = ? RETURNING *").get(user, id) as Raw | undefined;
  if (!r || r.expires_at < now) return null;
  return { id: r.id, tool: r.tool, args: JSON.parse(r.args_json), summary: r.summary, ...(r.details !== null ? { details: r.details } : {}), createdAt: r.created_at };
}

export function dropExpiredPending(d: DatabaseSync, now = Date.now()) {
  d.prepare("DELETE FROM store_pending WHERE expires_at < ?").run(now);
}

export const pendingAlive = (createdAt: number, now = Date.now()) => createdAt + PENDING_TTL_MS + GRACE_MS >= now;
