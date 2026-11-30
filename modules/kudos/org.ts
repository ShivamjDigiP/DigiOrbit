import { db } from "@/lib/db";
import { has, seesEveryone, type AccessCtx } from "@/modules/identity/access";
import { Forbidden } from "@/modules/identity/policy";

// Who is whose manager and team, for kudos visibility. Reads the current reporting lines (valid_to IS NULL).
export const DAY = 86_400_000;

export const isModerator = (ctx: Pick<AccessCtx, "access">) => has(ctx, "hr") || has(ctx, "org_admin");
// HR, leadership and admins run nomination cycles and read the HR views
export const isHrView = (ctx: Pick<AccessCtx, "access">) => seesEveryone(ctx);
export function requireHr(ctx: AccessCtx) {
  if (!has(ctx, "hr")) throw new Forbidden("This view is for HR.");
}
export function requireHrView(ctx: AccessCtx) {
  if (!isHrView(ctx)) throw new Forbidden("The HR views are for HR, leadership and admins.");
}

const LINES = "valid_to IS NULL AND kind IN ('line', 'lead')";

export function managersOf(ws: string, personId: string): string[] {
  const rows = db().prepare(`SELECT DISTINCT manager_person_id AS id FROM reporting_lines WHERE workspace_id = ? AND person_id = ? AND ${LINES}`).all(ws, personId) as { id: string }[];
  return rows.map((r) => r.id);
}

export function directReports(ws: string, managerId: string): string[] {
  const rows = db().prepare(`SELECT DISTINCT person_id AS id FROM reporting_lines WHERE workspace_id = ? AND manager_person_id = ? AND ${LINES}`).all(ws, managerId) as { id: string }[];
  return rows.map((r) => r.id);
}

// A person's team: themselves, their manager(s), people who share a manager, their direct reports, and anyone with the same team name.
export function teamOf(ws: string, personId: string): Set<string> {
  const d = db();
  const out = new Set<string>([personId]);
  for (const m of managersOf(ws, personId)) {
    out.add(m);
    for (const r of directReports(ws, m)) out.add(r);
  }
  for (const r of directReports(ws, personId)) out.add(r);
  const team = d.prepare("SELECT team FROM people WHERE id = ? AND workspace_id = ?").get(personId, ws) as { team: string | null } | undefined;
  if (team?.team) for (const r of d.prepare("SELECT id FROM people WHERE workspace_id = ? AND team = ? AND active = 1").all(ws, team.team) as { id: string }[]) out.add(r.id);
  return out;
}

export function personNames(ws: string, ids: string[]): Map<string, string> {
  const out = new Map<string, string>();
  const unique = [...new Set(ids)];
  for (let i = 0; i < unique.length; i += 400) {
    const part = unique.slice(i, i + 400);
    const rows = db().prepare(`SELECT id, name FROM people WHERE workspace_id = ? AND id IN (${part.map(() => "?").join(",")})`).all(ws, ...part) as { id: string; name: string }[];
    for (const r of rows) out.set(r.id, r.name);
  }
  return out;
}

export const activePerson = (ws: string, id: string) => !!db().prepare("SELECT 1 FROM people WHERE id = ? AND workspace_id = ? AND active = 1").get(id, ws);
