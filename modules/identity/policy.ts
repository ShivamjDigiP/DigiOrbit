import { db } from "@/lib/db";
import { canManageOrg, has, seesEveryone, type AccessCtx } from "./access";

// THE place that decides who can see whom. Routes, AI tools and jobs all ask here; nothing else decides.
//   self        always (the same page their manager sees)
//   manager     everyone below them in the current reporting lines, at any depth
//   hr / leadership / admin   everyone in the org
// A person in another org is never visible: every query is scoped to ctx.workspaceId.

export class Forbidden extends Error {
  status = 403;
  constructor(message = "You do not have access to this person.") {
    super(message);
  }
}

// Everyone below `managerPersonId` in the current reporting lines (direct and indirect), via one recursive query.
export function reportsOf(workspaceId: string, managerPersonId: string): Set<string> {
  const rows = db()
    .prepare(
      `WITH RECURSIVE chain(id, depth) AS (
         SELECT person_id, 1 FROM reporting_lines WHERE workspace_id = ? AND manager_person_id = ? AND valid_to IS NULL
         UNION
         SELECT r.person_id, c.depth + 1 FROM reporting_lines r JOIN chain c ON r.manager_person_id = c.id
         WHERE r.workspace_id = ? AND r.valid_to IS NULL AND c.depth < 20
       )
       SELECT DISTINCT id FROM chain`,
    )
    .all(workspaceId, managerPersonId, workspaceId) as { id: string }[];
  const out = new Set(rows.map((r) => r.id));
  out.delete(managerPersonId); // a cycle in the data never makes someone their own report
  return out;
}

// The people this login may see, or "all" for HR / leadership / admins.
export function visiblePersonIds(ctx: AccessCtx): Set<string> | "all" {
  if (seesEveryone(ctx)) return "all";
  const ids = new Set<string>();
  if (ctx.personId) {
    ids.add(ctx.personId);
    if (has(ctx, "manager")) for (const id of reportsOf(ctx.workspaceId, ctx.personId)) ids.add(id);
  }
  return ids;
}

export function canViewPerson(ctx: AccessCtx, personId: string): boolean {
  const exists = db().prepare("SELECT 1 FROM people WHERE id = ? AND workspace_id = ?").get(personId, ctx.workspaceId);
  if (!exists) return false; // other orgs' people do not exist for this login
  const visible = visiblePersonIds(ctx);
  return visible === "all" || visible.has(personId);
}

export function assertCanViewPerson(ctx: AccessCtx, personId: string) {
  if (!canViewPerson(ctx, personId)) throw new Forbidden();
}

// Team-wide screens (overview, projects, repositories, the CXO chat) show only the people this login may see.
export const seesTeam = (ctx: AccessCtx) => seesEveryone(ctx) || has(ctx, "manager");
export { canManageOrg, seesEveryone };
