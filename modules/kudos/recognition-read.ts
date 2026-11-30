import { db } from "@/lib/db";
import { safeJson } from "./errors";

// Reads confirmed highlights and wins WITHOUT importing modules/recognition (it is built in parallel and may not exist yet).
// The contract it relies on (02-architecture §3), by table and column. Anything missing is skipped and the HR views and the
// export say "recognition not available" instead of failing:
//   highlights(workspace_id, id, person_id, status 'pending'|'confirmed'|'dismissed'|'snoozed', created_at, reviewed_at?, reviewer_person_id?,
//              final_text?, draft_text?, escalated_at?)
//   wins(workspace_id, id, person_id, title, description?, evidence_urls_json?, occurred_on?, created_at?, status 'logged'|'acknowledged'|'question'?)
// Only CONFIRMED highlights are ever returned by the functions below (D11); dismissed ones are only counted in the HR reviewer audit.
const cols = new Map<string, Set<string>>();
function columnsOf(table: string): Set<string> {
  const hit = cols.get(table);
  if (hit && hit.size) return hit;
  const rows = db().prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  const set = new Set(rows.map((r) => r.name));
  if (set.size) cols.set(table, set); // a missing table is re-checked next time (it may be created by a later migration)
  return set;
}

export const hasHighlights = () => {
  const c = columnsOf("highlights");
  return c.has("workspace_id") && c.has("person_id") && c.has("status");
};
export const hasWins = () => {
  const c = columnsOf("wins");
  return c.has("workspace_id") && c.has("person_id");
};

// epoch ms from a number, a numeric string or a date string; null when unknown
export function toMs(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string") {
    if (/^\d{9,}$/.test(v)) return Number(v);
    const t = Date.parse(v);
    return Number.isFinite(t) ? t : null;
  }
  return null;
}

const pick = (c: Set<string>, ...names: string[]) => names.find((n) => c.has(n)) ?? null;
const sel = (name: string | null, alias: string) => (name ? `${name} AS ${alias}` : `NULL AS ${alias}`);

export type ConfirmedHighlight = { id: string; personId: string; text: string; at: number | null; reviewerPersonId: string | null };

export function confirmedHighlights(ws: string, opts: { personId?: string; personIds?: string[]; from?: number; to?: number } = {}): ConfirmedHighlight[] {
  if (!hasHighlights()) return [];
  const c = columnsOf("highlights");
  const text = c.has("final_text") && c.has("draft_text") ? "COALESCE(final_text, draft_text)" : pick(c, "final_text", "draft_text");
  const at = c.has("reviewed_at") && c.has("created_at") ? "COALESCE(reviewed_at, created_at)" : pick(c, "reviewed_at", "created_at");
  const where = ["workspace_id = ?", "status = 'confirmed'"];
  const args: (string | number)[] = [ws];
  if (opts.personId) (where.push("person_id = ?"), args.push(opts.personId));
  if (opts.personIds) {
    if (!opts.personIds.length) return [];
    where.push(`person_id IN (${opts.personIds.map(() => "?").join(",")})`);
    args.push(...opts.personIds);
  }
  if (at && opts.from !== undefined) (where.push(`${at} >= ?`), args.push(opts.from));
  if (at && opts.to !== undefined) (where.push(`${at} <= ?`), args.push(opts.to));
  const rows = db()
    .prepare(`SELECT id, person_id, ${text ? `${text} AS text` : "NULL AS text"}, ${at ? `${at} AS at` : "NULL AS at"}, ${sel(pick(c, "reviewer_person_id"), "reviewer") } FROM highlights WHERE ${where.join(" AND ")} ORDER BY at DESC, id`)
    .all(...args) as { id: string; person_id: string; text: string | null; at: unknown; reviewer: string | null }[];
  return rows.map((r) => ({ id: String(r.id), personId: r.person_id, text: r.text ?? "", at: toMs(r.at), reviewerPersonId: r.reviewer }));
}

export type WinRow = { id: string; personId: string; title: string; description: string | null; evidenceUrls: string[]; at: number | null; status: string | null };

export function winsOf(ws: string, opts: { personId?: string; from?: number; to?: number; acknowledgedOnly?: boolean } = {}): WinRow[] {
  if (!hasWins()) return [];
  const c = columnsOf("wins");
  const at = pick(c, "occurred_on", "occurred_at", "created_at");
  const where = ["workspace_id = ?"];
  const args: (string | number)[] = [ws];
  if (opts.personId) (where.push("person_id = ?"), args.push(opts.personId));
  if (opts.acknowledgedOnly && c.has("status")) where.push("status = 'acknowledged'");
  const rows = db()
    .prepare(`SELECT id, person_id, ${sel(pick(c, "title"), "title")}, ${sel(pick(c, "description"), "description")}, ${sel(pick(c, "evidence_urls_json"), "evidence")}, ${sel(at, "at")}, ${sel(pick(c, "status"), "status")} FROM wins WHERE ${where.join(" AND ")}`)
    .all(...args) as { id: string; person_id: string; title: string | null; description: string | null; evidence: string | null; at: unknown; status: string | null }[];
  return rows
    .map((r) => ({ id: String(r.id), personId: r.person_id, title: r.title ?? "", description: r.description, evidenceUrls: safeJson<string[]>(r.evidence, []), at: toMs(r.at), status: r.status }))
    .filter((w) => (opts.from === undefined || (w.at !== null && w.at >= opts.from)) && (opts.to === undefined || (w.at !== null && w.at <= opts.to)))
    .sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
}

export type PendingHighlight = { id: string; personId: string; reviewerPersonId: string | null; text: string | null; createdAt: number; escalatedAt: number | null };

// Pending highlights (HR audit views only: the stale queue and the reviewer spread). Never reaches an employee-facing route.
export function pendingHighlights(ws: string, now = Date.now()): PendingHighlight[] {
  if (!hasHighlights()) return [];
  const c = columnsOf("highlights");
  const text = c.has("final_text") && c.has("draft_text") ? "COALESCE(final_text, draft_text)" : pick(c, "final_text", "draft_text");
  const rows = db()
    .prepare(`SELECT id, person_id, ${sel(pick(c, "reviewer_person_id"), "reviewer")}, ${text ? `${text} AS text` : "NULL AS text"}, ${sel(pick(c, "created_at"), "created")}, ${sel(pick(c, "escalated_at"), "esc")} FROM highlights WHERE workspace_id = ? AND (status = 'pending'${c.has("snoozed_until") ? " OR (status = 'snoozed' AND snoozed_until IS NOT NULL AND snoozed_until <= ?)" : ""})`)
    .all(...(c.has("snoozed_until") ? [ws, now] : [ws])) as { id: string; person_id: string; reviewer: string | null; text: string | null; created: unknown; esc: unknown }[];
  return rows.map((r) => ({ id: String(r.id), personId: r.person_id, reviewerPersonId: r.reviewer, text: r.text, createdAt: toMs(r.created) ?? 0, escalatedAt: toMs(r.esc) }));
}

// counts per reviewer by status (HR audit)
export function reviewerCounts(ws: string, now = Date.now()): { reviewer: string; status: string; n: number }[] {
  if (!hasHighlights() || !columnsOf("highlights").has("reviewer_person_id")) return [];
  // an expired snooze counts as pending (the stored status stays 'snoozed' until the reviewer acts)
  const eff = columnsOf("highlights").has("snoozed_until") ? "CASE WHEN status = 'snoozed' AND snoozed_until IS NOT NULL AND snoozed_until <= ? THEN 'pending' ELSE status END" : "status";
  return db().prepare(`SELECT reviewer_person_id AS reviewer, ${eff} AS status, COUNT(*) AS n FROM highlights WHERE workspace_id = ? AND reviewer_person_id IS NOT NULL GROUP BY reviewer_person_id, ${eff}`).all(...(columnsOf("highlights").has("snoozed_until") ? [now, ws, now] : [ws])) as { reviewer: string; status: string; n: number }[];
}
