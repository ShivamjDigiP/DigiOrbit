import { randomUUID } from "node:crypto";
import { db, tx } from "@/lib/db";
import { reportsOf } from "@/modules/identity/policy";

// The org chart: who reports to whom. History is kept (a change closes the old line and opens a new one).
export type ReportingLine = { personId: string; managerPersonId: string; kind: "line" | "lead" | "dotted"; validFrom: number };

export function currentManagers(workspaceId: string): Map<string, string> {
  const rows = db().prepare("SELECT person_id, manager_person_id FROM reporting_lines WHERE workspace_id = ? AND valid_to IS NULL AND kind = 'line'").all(workspaceId) as { person_id: string; manager_person_id: string }[];
  return new Map(rows.map((r) => [r.person_id, r.manager_person_id]));
}

export class OrgError extends Error {
  status = 400;
}

// Sets (or clears, with null) a person's direct manager. Refuses anything that would make a loop in the chart.
export function setManager(workspaceId: string, personId: string, managerPersonId: string | null, now = Date.now()) {
  const d = db();
  const inOrg = (id: string) => !!d.prepare("SELECT 1 FROM people WHERE id = ? AND workspace_id = ?").get(id, workspaceId);
  if (!inOrg(personId)) throw new OrgError("No such person in this org.");
  if (managerPersonId !== null) {
    if (!inOrg(managerPersonId)) throw new OrgError("The manager is not in this org.");
    if (managerPersonId === personId) throw new OrgError("A person cannot report to themselves.");
    if (reportsOf(workspaceId, personId).has(managerPersonId)) throw new OrgError("That would make a loop: the chosen manager already reports to this person.");
  }
  tx(() => {
    d.prepare("UPDATE reporting_lines SET valid_to = ? WHERE workspace_id = ? AND person_id = ? AND kind = 'line' AND valid_to IS NULL").run(now, workspaceId, personId);
    if (managerPersonId) d.prepare("INSERT INTO reporting_lines (id, workspace_id, person_id, manager_person_id, kind, valid_from) VALUES (?, ?, ?, ?, 'line', ?)").run(randomUUID(), workspaceId, personId, managerPersonId, now);
  });
}

// The person a login IS, matched by e-mail (the person's own, or any of their tool accounts). Null when there is no match.
export function personForEmail(workspaceId: string, email: string): string | null {
  const e = email.trim().toLowerCase();
  const row = db()
    .prepare(
      `SELECT p.id FROM people p WHERE p.workspace_id = ? AND p.active = 1
         AND (lower(p.email) = ? OR p.id IN (SELECT i.person_id FROM identities i WHERE i.workspace_id = ? AND lower(i.email) = ?))
       ORDER BY p.created_at LIMIT 1`,
    )
    .get(workspaceId, e, workspaceId, e) as { id: string } | undefined;
  return row?.id ?? null;
}

// Fills in memberships.person_id for logins that are not linked yet (after a sync brings in new people or e-mails).
export function linkLoginsToPeople(workspaceId: string): number {
  const d = db();
  const unlinked = d.prepare("SELECT m.user_id, u.email FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = ? AND m.person_id IS NULL").all(workspaceId) as { user_id: string; email: string }[];
  let n = 0;
  for (const m of unlinked) {
    const pid = personForEmail(workspaceId, m.email);
    if (pid && !d.prepare("SELECT 1 FROM memberships WHERE workspace_id = ? AND person_id = ?").get(workspaceId, pid)) {
      d.prepare("UPDATE memberships SET person_id = ? WHERE workspace_id = ? AND user_id = ?").run(pid, workspaceId, m.user_id);
      n++;
    }
  }
  return n;
}
