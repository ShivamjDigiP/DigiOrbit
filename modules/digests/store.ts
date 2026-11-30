import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { buildEmployeeWeek, buildManagerMonday, weekStart } from "./build";
import type { DigestKind, DigestResponse, EmployeeWeekDigest, ManagerMondayDigest, StoredDigest } from "./types";

type Row = { id: string; payload_json: string; read_at: number | null; created_at: number; period_start: number };

function save(ws: string, d: EmployeeWeekDigest | ManagerMondayDigest, now: number) {
  // one digest per person, kind and period: building again replaces it (and marks it unread again only when the text changed)
  const prev = db().prepare("SELECT id, text, read_at FROM digests WHERE workspace_id = ? AND person_id = ? AND kind = ? AND period_start = ?").get(ws, d.personId, d.kind, d.periodStart) as { id: string; text: string; read_at: number | null } | undefined;
  if (prev) {
    db().prepare("UPDATE digests SET payload_json = ?, text = ?, period_end = ?, created_at = ?, read_at = ? WHERE id = ?").run(JSON.stringify(d), d.text, d.periodEnd, now, prev.text === d.text ? prev.read_at : null, prev.id);
    return prev.id;
  }
  const id = randomUUID();
  db().prepare("INSERT INTO digests (id, workspace_id, person_id, kind, period_start, period_end, payload_json, text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(id, ws, d.personId, d.kind, d.periodStart, d.periodEnd, JSON.stringify(d), d.text, now);
  return id;
}

export function buildAndStore(ws: string, personId: string, kind: DigestKind, now = Date.now()): string | null {
  const d = kind === "employee_week" ? buildEmployeeWeek(ws, personId, now) : buildManagerMonday(ws, personId, now);
  return d ? save(ws, d, now) : null;
}

function latest<D>(ws: string, personId: string, kind: DigestKind): StoredDigest<D> | null {
  const r = db().prepare("SELECT id, payload_json, read_at, created_at, period_start FROM digests WHERE workspace_id = ? AND person_id = ? AND kind = ? ORDER BY period_start DESC LIMIT 1").get(ws, personId, kind) as Row | undefined;
  return r ? { id: r.id, readAt: r.read_at, digest: JSON.parse(r.payload_json) as D } : null;
}

// What the in-app view shows for one person. A stored digest is used when it exists for the current period (the employee one is rebuilt
// when older than an hour, because it covers the week so far); otherwise it is built now and stored, so the page works before the job ran.
export function digestsFor(ws: string, personId: string, now = Date.now()): DigestResponse {
  const d = db();
  const start = weekStart(now);
  const fresh = (kind: DigestKind, periodStart: number, maxAge: number) => {
    const r = d.prepare("SELECT created_at FROM digests WHERE workspace_id = ? AND person_id = ? AND kind = ? AND period_start = ?").get(ws, personId, kind, periodStart) as { created_at: number } | undefined;
    return !!r && now - r.created_at <= maxAge;
  };
  if (!fresh("employee_week", start, 3_600_000)) buildAndStore(ws, personId, "employee_week", now);
  if (!fresh("manager_monday", start - 7 * 86_400_000, Infinity)) buildAndStore(ws, personId, "manager_monday", now);
  return { employee: latest<EmployeeWeekDigest>(ws, personId, "employee_week"), manager: latest<ManagerMondayDigest>(ws, personId, "manager_monday"), delivery: "in-app" };
}

export function markRead(ws: string, personId: string, id: string, now = Date.now()): boolean {
  return Number(db().prepare("UPDATE digests SET read_at = ? WHERE id = ? AND workspace_id = ? AND person_id = ?").run(now, id, ws, personId).changes) > 0;
}
