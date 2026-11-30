import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";

// The audit log: who changed what, when. Admin changes, access changes, approvals and recognition decisions are written
// here so HR and admins can always answer "who did this?". Never stores secrets or message text.
export type AuditEntry = { id: string; actorUserId: string | null; actorName: string | null; action: string; subjectKind: string | null; subjectId: string | null; detail: unknown; at: number };

export function audit(workspaceId: string, actorUserId: string | null, action: string, subject?: { kind: string; id: string } | null, detail?: unknown, now = Date.now()) {
  db()
    .prepare("INSERT INTO audit_log (id, workspace_id, actor_user_id, action, subject_kind, subject_id, detail_json, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(randomUUID(), workspaceId, actorUserId, action, subject?.kind ?? null, subject?.id ?? null, detail === undefined ? null : JSON.stringify(detail), now);
}

// Newest first. Paging cursor is (before, beforeId) = the last entry shown, so entries written in the same millisecond
// are never skipped. With `before` alone, everything at that time is treated as already shown.
export function listAudit(workspaceId: string, opts: { limit?: number; before?: number; beforeId?: string } = {}): AuditEntry[] {
  const before = opts.before ?? Number.MAX_SAFE_INTEGER;
  const rows = db()
    .prepare(
      `SELECT a.*, u.name AS actor_name FROM audit_log a LEFT JOIN users u ON u.id = a.actor_user_id
       WHERE a.workspace_id = ? AND (a.at < ? OR (a.at = ? AND a.id < ?)) ORDER BY a.at DESC, a.id DESC LIMIT ?`,
    )
    .all(workspaceId, before, before, opts.beforeId ?? "", Math.min(opts.limit ?? 100, 500)) as { id: string; actor_user_id: string | null; actor_name: string | null; action: string; subject_kind: string | null; subject_id: string | null; detail_json: string | null; at: number }[];
  return rows.map((r) => ({ id: r.id, actorUserId: r.actor_user_id, actorName: r.actor_name, action: r.action, subjectKind: r.subject_kind, subjectId: r.subject_id, detail: r.detail_json ? JSON.parse(r.detail_json) : null, at: r.at }));
}
