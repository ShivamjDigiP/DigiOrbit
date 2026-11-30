import { createHash, randomBytes, randomUUID } from "node:crypto";
import { db, tx } from "@/lib/db";
import { audit } from "@/modules/audit";
import { personForEmail } from "@/modules/people/org";
import { formatAccess, parseAccess, type Access } from "./access";

// Invitations: an admin invites an e-mail address into the org with chosen access levels (and optionally the person it is).
// Only a sha256 hash of the token is stored, so a copy of the database cannot be used to join. Invites last 7 days.
export const INVITE_TTL_MS = 7 * 86_400_000;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

export class InviteError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export type InviteStatus = "pending" | "expired" | "accepted";
export type Invite = { id: string; email: string; access: Access[]; personId: string | null; personName: string | null; createdBy: string | null; createdByName: string | null; createdAt: number; expiresAt: number; acceptedAt: number | null; status: InviteStatus };

type Row = { id: string; workspace_id: string; email: string; access: string; person_id: string | null; created_by: string | null; created_at: number; expires_at: number; accepted_at: number | null };

const statusOf = (r: Pick<Row, "accepted_at" | "expires_at">, now: number): InviteStatus => (r.accepted_at ? "accepted" : r.expires_at <= now ? "expired" : "pending");

export function createInvite(workspaceId: string, actorUserId: string | null, input: { email: string; access?: readonly string[]; personId?: string | null }, now = Date.now()): { invite: Invite; token: string } {
  const d = db();
  const email = input.email.trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 200) throw new InviteError("Enter a valid e-mail address.");
  const access = parseAccess((input.access ?? []).join(","));
  const personId = input.personId ?? null;
  if (personId) {
    if (!d.prepare("SELECT 1 FROM people WHERE id = ? AND workspace_id = ?").get(personId, workspaceId)) throw new InviteError("That person is not in this org.");
    if (d.prepare("SELECT 1 FROM memberships WHERE workspace_id = ? AND person_id = ?").get(workspaceId, personId)) throw new InviteError("That person already has a login.", 409);
  }
  if (d.prepare("SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = ? AND u.email = ?").get(workspaceId, email)) throw new InviteError("This e-mail already belongs to a member of this org.", 409);

  const token = randomBytes(32).toString("base64url");
  const id = randomUUID();
  tx(() => {
    // a new invite to the same address replaces any open one
    d.prepare("DELETE FROM invites WHERE workspace_id = ? AND email = ? AND accepted_at IS NULL").run(workspaceId, email);
    d.prepare("INSERT INTO invites (id, workspace_id, email, access, person_id, token_hash, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
      id, workspaceId, email, formatAccess(access), personId, hashToken(token), actorUserId, now, now + INVITE_TTL_MS,
    );
    audit(workspaceId, actorUserId, "invite.create", { kind: "invite", id }, { email, access, personId }, now);
  });
  return { invite: listInvites(workspaceId, now).find((i) => i.id === id)!, token };
}

export function listInvites(workspaceId: string, now = Date.now()): Invite[] {
  const rows = db()
    .prepare(
      `SELECT i.*, p.name AS person_name, u.name AS created_by_name FROM invites i
       LEFT JOIN people p ON p.id = i.person_id LEFT JOIN users u ON u.id = i.created_by
       WHERE i.workspace_id = ? ORDER BY i.created_at DESC LIMIT 500`,
    )
    .all(workspaceId) as (Row & { person_name: string | null; created_by_name: string | null })[];
  return rows.map((r) => ({
    id: r.id, email: r.email, access: parseAccess(r.access), personId: r.person_id, personName: r.person_name, createdBy: r.created_by, createdByName: r.created_by_name,
    createdAt: r.created_at, expiresAt: r.expires_at, acceptedAt: r.accepted_at, status: statusOf(r, now),
  }));
}

// Removes an invite that has not been used. Returns false when there is no such open invite in this org.
export function revokeInvite(workspaceId: string, actorUserId: string | null, id: string, now = Date.now()): boolean {
  const row = db().prepare("SELECT email FROM invites WHERE id = ? AND workspace_id = ? AND accepted_at IS NULL").get(id, workspaceId) as { email: string } | undefined;
  if (!row) return false;
  db().prepare("DELETE FROM invites WHERE id = ? AND workspace_id = ?").run(id, workspaceId);
  audit(workspaceId, actorUserId, "invite.revoke", { kind: "invite", id }, { email: row.email }, now);
  return true;
}

export type OpenInvite = { id: string; workspaceId: string; orgName: string; email: string; access: Access[]; personId: string | null; expiresAt: number };

const toOpen = (r: Row & { org_name: string }): OpenInvite => ({ id: r.id, workspaceId: r.workspace_id, orgName: r.org_name, email: r.email, access: parseAccess(r.access), personId: r.person_id, expiresAt: r.expires_at });

// The open (not used, not expired) invite behind a token, or null.
export function inviteByToken(token: string | null | undefined, now = Date.now()): OpenInvite | null {
  if (!token || token.length < 20 || token.length > 100) return null;
  const r = db()
    .prepare("SELECT i.*, w.name AS org_name FROM invites i JOIN workspaces w ON w.id = i.workspace_id WHERE i.token_hash = ? AND i.accepted_at IS NULL AND i.expires_at > ?")
    .get(hashToken(token), now) as (Row & { org_name: string }) | undefined;
  return r ? toOpen(r) : null;
}

// The newest open invite for an e-mail address in any org, or null.
export function openInviteForEmail(email: string, now = Date.now()): OpenInvite | null {
  const r = db()
    .prepare("SELECT i.*, w.name AS org_name FROM invites i JOIN workspaces w ON w.id = i.workspace_id WHERE i.email = ? AND i.accepted_at IS NULL AND i.expires_at > ? ORDER BY i.created_at DESC LIMIT 1")
    .get(email.trim().toLowerCase(), now) as (Row & { org_name: string }) | undefined;
  return r ? toOpen(r) : null;
}

// The old membership role column, kept for compatibility, derived from access levels.
export const roleForAccess = (access: readonly Access[]) => (access.includes("org_admin") ? "owner" : access.includes("leadership") || access.includes("hr") ? "cxo" : access.includes("manager") ? "manager" : "developer");

// Puts a login into the invite's org with the invite's access and person link, and marks the invite used.
// Does NOT open a transaction: callers run it inside theirs (sign-up) or use acceptInvite.
export function joinByInvite(inv: OpenInvite, userId: string, now = Date.now()): string {
  const d = db();
  const user = d.prepare("SELECT email FROM users WHERE id = ?").get(userId) as { email: string } | undefined;
  if (!user) throw new InviteError("No such account.", 404);
  if (user.email !== inv.email) throw new InviteError("This invitation was sent to a different e-mail address.", 403);
  // claim the invite first, so two sign-ups racing on one invite cannot both use it
  if (Number(d.prepare("UPDATE invites SET accepted_at = ? WHERE id = ? AND accepted_at IS NULL").run(now, inv.id).changes) === 0) throw new InviteError("This invitation has already been used.", 409);
  const free = (pid: string | null) => !!pid && !d.prepare("SELECT 1 FROM memberships WHERE workspace_id = ? AND person_id = ? AND user_id <> ?").get(inv.workspaceId, pid, userId);
  const invited = inv.personId && d.prepare("SELECT 1 FROM people WHERE id = ? AND workspace_id = ?").get(inv.personId, inv.workspaceId) ? inv.personId : null;
  const matched = personForEmail(inv.workspaceId, user.email);
  const personId = free(invited) ? invited : free(matched) ? matched : null;
  const existing = d.prepare("SELECT access, person_id FROM memberships WHERE user_id = ? AND workspace_id = ?").get(userId, inv.workspaceId) as { access: string; person_id: string | null } | undefined;
  if (existing) {
    // already a member: keep what they had and add what the invite gives
    const access = parseAccess(`${existing.access},${inv.access.join(",")}`);
    d.prepare("UPDATE memberships SET access = ?, person_id = COALESCE(person_id, ?) WHERE user_id = ? AND workspace_id = ?").run(formatAccess(access), personId, userId, inv.workspaceId);
  } else {
    d.prepare("INSERT INTO memberships (user_id, workspace_id, role, created_at, person_id, access) VALUES (?, ?, ?, ?, ?, ?)").run(userId, inv.workspaceId, roleForAccess(inv.access), now, personId, formatAccess(inv.access));
  }
  audit(inv.workspaceId, userId, "invite.accept", { kind: "invite", id: inv.id }, { email: inv.email, access: inv.access, personId }, now);
  return inv.workspaceId;
}

// Accepts an invite by token for an existing login (sign-in with an invite link). Returns the org joined.
export function acceptInvite(token: string, userId: string, now = Date.now()): string {
  const inv = inviteByToken(token, now);
  if (!inv) throw new InviteError("This invitation link is not valid any more. Ask for a new one.", 404);
  return tx(() => joinByInvite(inv, userId, now));
}
