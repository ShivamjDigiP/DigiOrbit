import { db, tx } from "@/lib/db";
import { audit } from "@/modules/audit";
import { formatAccess, parseAccess, type Access } from "./access";
import { roleForAccess } from "./invites";

// Org members (logins) and org settings, for the admin screens. Every change is written to the audit log.
export class MemberError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export type Member = { userId: string; name: string; email: string; access: Access[]; personId: string | null; personName: string | null; lastLoginAt: number | null; joinedAt: number };

// A to Z by name (people lists are never ordered by anything that reads as a ranking).
export function listMembers(workspaceId: string): Member[] {
  const rows = db()
    .prepare(
      `SELECT m.user_id, u.name, u.email, m.access, m.person_id, p.name AS person_name, u.last_login_at, m.created_at
       FROM memberships m JOIN users u ON u.id = m.user_id LEFT JOIN people p ON p.id = m.person_id
       WHERE m.workspace_id = ? ORDER BY lower(u.name), u.email`,
    )
    .all(workspaceId) as { user_id: string; name: string; email: string; access: string; person_id: string | null; person_name: string | null; last_login_at: number | null; created_at: number }[];
  return rows.map((r) => ({ userId: r.user_id, name: r.name, email: r.email, access: parseAccess(r.access), personId: r.person_id, personName: r.person_name, lastLoginAt: r.last_login_at, joinedAt: r.created_at }));
}

const adminCount = (workspaceId: string) =>
  (db().prepare("SELECT access FROM memberships WHERE workspace_id = ?").all(workspaceId) as { access: string }[]).filter((r) => parseAccess(r.access).includes("org_admin")).length;

// Changes a member's access levels and/or the person they are linked to (personId null unlinks).
export function updateMember(workspaceId: string, actorUserId: string | null, userId: string, change: { access?: readonly string[]; personId?: string | null }, now = Date.now()): Member {
  const d = db();
  const row = d.prepare("SELECT access, person_id FROM memberships WHERE workspace_id = ? AND user_id = ?").get(workspaceId, userId) as { access: string; person_id: string | null } | undefined;
  if (!row) throw new MemberError("No such member in this org.", 404);
  const before = parseAccess(row.access);

  tx(() => {
    if (change.access !== undefined) {
      const after = parseAccess(change.access.join(","));
      if (before.includes("org_admin") && !after.includes("org_admin") && adminCount(workspaceId) <= 1) throw new MemberError("This is the last admin of the org. Make someone else an admin first.");
      if (formatAccess(after) !== formatAccess(before)) {
        d.prepare("UPDATE memberships SET access = ?, role = ? WHERE workspace_id = ? AND user_id = ?").run(formatAccess(after), roleForAccess(after), workspaceId, userId);
        audit(workspaceId, actorUserId, "member.access", { kind: "user", id: userId }, { from: before, to: after }, now);
      }
    }
    if (change.personId !== undefined && change.personId !== row.person_id) {
      const pid = change.personId;
      if (pid !== null) {
        if (!d.prepare("SELECT 1 FROM people WHERE id = ? AND workspace_id = ?").get(pid, workspaceId)) throw new MemberError("That person is not in this org.");
        if (d.prepare("SELECT 1 FROM memberships WHERE workspace_id = ? AND person_id = ? AND user_id <> ?").get(workspaceId, pid, userId)) throw new MemberError("That person is already linked to another login.", 409);
      }
      d.prepare("UPDATE memberships SET person_id = ? WHERE workspace_id = ? AND user_id = ?").run(pid, workspaceId, userId);
      audit(workspaceId, actorUserId, pid ? "member.link" : "member.unlink", { kind: "user", id: userId }, { from: row.person_id, to: pid }, now);
    }
  });
  return listMembers(workspaceId).find((m) => m.userId === userId)!;
}

// ---- org settings ----

export type Org = { id: string; name: string; joinDomains: string[] };

export const parseDomains = (raw: string | null | undefined) => [...new Set((raw ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean))];

// Free e-mail providers can never be join domains: anyone could sign up with them.
const PUBLIC_DOMAINS = new Set(["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "yahoo.com", "ymail.com", "icloud.com", "me.com", "aol.com", "proton.me", "protonmail.com", "gmx.com", "zoho.com", "yandex.com", "mail.com", "rediffmail.com"]);
const DOMAIN = /^(?=.{3,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export function getOrg(workspaceId: string): Org | null {
  const r = db().prepare("SELECT id, name, join_domains FROM workspaces WHERE id = ?").get(workspaceId) as { id: string; name: string; join_domains: string | null } | undefined;
  return r ? { id: r.id, name: r.name, joinDomains: parseDomains(r.join_domains) } : null;
}

export function updateOrg(workspaceId: string, actorUserId: string | null, change: { name?: string; joinDomains?: readonly string[] }, now = Date.now()): Org {
  const d = db();
  const org = getOrg(workspaceId);
  if (!org) throw new MemberError("No such org.", 404);
  const name = change.name?.trim();
  if (change.name !== undefined && (!name || name.length > 80)) throw new MemberError("Enter an org name (up to 80 characters).");
  let domains: string[] | undefined;
  if (change.joinDomains !== undefined) {
    domains = parseDomains(change.joinDomains.join(",")).map((x) => x.replace(/^@/, ""));
    if (domains.length > 10) throw new MemberError("Up to 10 join domains.");
    for (const dom of domains) {
      if (!DOMAIN.test(dom)) throw new MemberError(`"${dom}" is not a valid domain.`);
      if (PUBLIC_DOMAINS.has(dom)) throw new MemberError(`"${dom}" is a public e-mail provider and cannot be a join domain.`);
    }
    // a domain may belong to one org only, so joining by domain is never ambiguous
    const others = d.prepare("SELECT join_domains FROM workspaces WHERE id <> ? AND join_domains IS NOT NULL").all(workspaceId) as { join_domains: string }[];
    const taken = new Set(others.flatMap((o) => parseDomains(o.join_domains)));
    const clash = domains.find((x) => taken.has(x));
    if (clash) throw new MemberError(`"${clash}" is already used by another org.`, 409);
  }
  tx(() => {
    if (name !== undefined && name !== org.name) {
      d.prepare("UPDATE workspaces SET name = ? WHERE id = ?").run(name, workspaceId);
      audit(workspaceId, actorUserId, "org.rename", { kind: "org", id: workspaceId }, { from: org.name, to: name }, now);
    }
    if (domains && domains.join(",") !== org.joinDomains.join(",")) {
      d.prepare("UPDATE workspaces SET join_domains = ? WHERE id = ?").run(domains.length ? domains.join(",") : null, workspaceId);
      audit(workspaceId, actorUserId, "org.join_domains", { kind: "org", id: workspaceId }, { from: org.joinDomains, to: domains }, now);
    }
  });
  return getOrg(workspaceId)!;
}

// The org whose join domains include this e-mail's domain, or null.
export function orgForEmailDomain(email: string): string | null {
  const domain = email.trim().toLowerCase().split("@")[1];
  if (!domain) return null;
  const rows = db().prepare("SELECT id, join_domains FROM workspaces WHERE join_domains IS NOT NULL ORDER BY created_at").all() as { id: string; join_domains: string }[];
  return rows.find((r) => parseDomains(r.join_domains).includes(domain))?.id ?? null;
}

// Every join domain of every org (used to limit Google sign-in).
export const allJoinDomains = (): string[] =>
  [...new Set((db().prepare("SELECT join_domains FROM workspaces WHERE join_domains IS NOT NULL").all() as { join_domains: string }[]).flatMap((r) => parseDomains(r.join_domains)))].sort();
