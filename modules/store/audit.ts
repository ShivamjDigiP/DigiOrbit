import type { DatabaseSync } from "node:sqlite";

// SQL for the personal assistant's action log. Shape matches AuditEntry in lib/store.ts.
export const AUDIT_MAX = 500; // per person, oldest dropped first

export type AuditRow = { at: string; event: string; tool: string; summary: string; detail?: string };
type Raw = { at: string; event: string; tool: string; summary: string; detail: string | null };

export function addAudit(d: DatabaseSync, user: string, e: AuditRow) {
  d.prepare("INSERT INTO store_action_audit (user_key, at, event, tool, summary, detail) VALUES (?, ?, ?, ?, ?, ?)").run(
    user,
    e.at,
    e.event,
    e.tool,
    e.summary,
    e.detail ?? null,
  );
}

export function capAudit(d: DatabaseSync, user: string, max = AUDIT_MAX) {
  d.prepare(
    `DELETE FROM store_action_audit WHERE user_key = ? AND id NOT IN
       (SELECT id FROM store_action_audit WHERE user_key = ? ORDER BY at DESC, id DESC LIMIT ?)`,
  ).run(user, user, max);
}

// Newest first.
export function listAuditRows(d: DatabaseSync, user: string, limit: number): AuditRow[] {
  const rows = d.prepare("SELECT at, event, tool, summary, detail FROM store_action_audit WHERE user_key = ? ORDER BY at DESC, id DESC LIMIT ?").all(user, limit) as Raw[];
  return rows.map((r) => ({ at: r.at, event: r.event, tool: r.tool, summary: r.summary, ...(r.detail !== null ? { detail: r.detail } : {}) }));
}
