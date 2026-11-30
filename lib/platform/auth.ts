import { createHash, randomBytes, randomUUID } from "node:crypto";
import { db, tx } from "../db";
import { dummyHash, hashPassword, passwordProblem, verifyPassword } from "./password";
import type { PlatformCtx, Role } from "./context";
import { parseAccess } from "@/modules/identity/access";
import { inviteByToken, InviteError, joinByInvite, openInviteForEmail, type OpenInvite } from "@/modules/identity/invites";
import { allJoinDomains, orgForEmailDomain } from "@/modules/identity/members";
import { personForEmail } from "@/modules/people/org";
import { audit } from "@/modules/audit";

// Platform accounts and sessions. ClickUp is NOT involved here: it is only a data source a workspace connects later.
export const SESSION_COOKIE = "px_session";
export const SESSION_TTL_MS = 30 * 86_400_000;

export class AuthError extends Error {
  constructor(message: string, public code: "invalid" | "taken" | "closed" | "weak" | "domain" | "invite") {
    super(message);
  }
}

export const normalizeEmail = (e: string) => e.trim().toLowerCase();
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

// Operator controls (environment): PLATFORM_SIGNUP=closed stops new people from starting their OWN org (after the first
// account); joining an org by invite or by its join domain still works. PLATFORM_ALLOWED_EMAIL_DOMAINS=acme.com,acme.io
// limits every new account to those domains, invited or not.
export const envAllowedDomains = () => (process.env.PLATFORM_ALLOWED_EMAIL_DOMAINS ?? "").split(",").map((d) => d.trim().toLowerCase()).filter(Boolean);

// The first account on a machine adopts the workspace that was synced before accounts existed (data from the
// ClickUp-login days), so nothing has to be connected or downloaded again.
function legacyWorkspace(): string | null {
  const row = db()
    .prepare(
      `SELECT w.id FROM workspaces w
       WHERE NOT EXISTS (SELECT 1 FROM memberships m WHERE m.workspace_id = w.id)
         AND EXISTS (SELECT 1 FROM integrations i WHERE i.workspace_id = w.id)
       ORDER BY (SELECT COUNT(*) FROM tasks t WHERE t.workspace_id = w.id) DESC LIMIT 1`,
    )
    .get() as { id: string } | undefined;
  return row?.id ?? null;
}

// Where a NEW account goes, decided before anything is written:
//   1. the invite behind the link they used (it must be for this e-mail; the link proves they read that inbox)
//   2. Google only (its e-mail is verified): an open invite for this e-mail in any org
//   3. Google only: the org whose join domains include this e-mail's domain, as an employee
//   4. otherwise their own org (the first account adopts the legacy workspace), unless sign-up is closed.
//      Google sign-in cannot start a new org once any org has join domains: it is for the org's own people.
// A password sign-up proves nothing about the e-mail, so it never takes an invite or join domain without the link.
type JoinPlan = { kind: "invite"; invite: OpenInvite } | { kind: "domain"; workspaceId: string } | { kind: "own"; first: boolean };

function planJoin(email: string, opts: { inviteToken?: string | null; google?: boolean }, now: number): JoinPlan {
  const allowed = envAllowedDomains();
  if (allowed.length && !allowed.includes(email.split("@")[1])) throw new AuthError("This e-mail domain is not allowed to sign up.", "domain");
  if (opts.inviteToken) {
    const inv = inviteByToken(opts.inviteToken, now);
    if (!inv) throw new AuthError("This invitation link is not valid any more. Ask for a new one.", "invite");
    if (inv.email !== email) throw new AuthError("This invitation was sent to a different e-mail address.", "invite");
    return { kind: "invite", invite: inv };
  }
  const inv = openInviteForEmail(email, now);
  if (inv) {
    if (opts.google) return { kind: "invite", invite: inv };
    throw new AuthError("An invitation was sent to this e-mail. Open the link in that e-mail to join.", "invite");
  }
  const ws = orgForEmailDomain(email);
  if (ws) {
    if (opts.google) return { kind: "domain", workspaceId: ws };
    throw new AuthError("People at this e-mail domain join with Google sign-in or an invitation link.", "domain");
  }
  const userCount = (db().prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n;
  if (process.env.PLATFORM_SIGNUP === "closed" && userCount > 0) throw new AuthError("Sign-up is closed. Ask your administrator for an invitation.", "closed");
  if (opts.google && allJoinDomains().length) throw new AuthError("Use your work Google account, or ask your administrator for an invitation.", "domain");
  return { kind: "own", first: userCount === 0 };
}

// The person this login is, when one matches the e-mail and no other login in the org already has them.
function freePersonFor(workspaceId: string, email: string): string | null {
  const pid = personForEmail(workspaceId, email);
  return pid && !db().prepare("SELECT 1 FROM memberships WHERE workspace_id = ? AND person_id = ?").get(workspaceId, pid) ? pid : null;
}

// Writes the membership for a plan. Runs inside the caller's transaction. `verified`: the e-mail is known to be theirs
// (Google), so the login may be linked to the person with that e-mail.
function applyJoin(plan: JoinPlan, userId: string, email: string, orgName: string, now: number, verified: boolean): string {
  const d = db();
  if (plan.kind === "invite") return joinByInvite(plan.invite, userId, now);
  if (plan.kind === "domain") {
    d.prepare("INSERT INTO memberships (user_id, workspace_id, role, created_at, person_id, access) VALUES (?, ?, 'developer', ?, ?, 'employee')").run(userId, plan.workspaceId, now, verified ? freePersonFor(plan.workspaceId, email) : null);
    audit(plan.workspaceId, userId, "member.join_domain", { kind: "user", id: userId }, { email }, now);
    return plan.workspaceId;
  }
  let workspaceId = plan.first ? legacyWorkspace() : null;
  if (workspaceId) d.prepare("UPDATE workspaces SET name = ? WHERE id = ?").run(orgName, workspaceId);
  else {
    workspaceId = `ws_${randomBytes(8).toString("hex")}`;
    d.prepare("INSERT INTO workspaces (id, name, created_at) VALUES (?, ?, ?)").run(workspaceId, orgName, now);
  }
  // whoever starts an org runs it
  d.prepare("INSERT INTO memberships (user_id, workspace_id, role, created_at, person_id, access) VALUES (?, ?, 'owner', ?, ?, 'org_admin,leadership')").run(userId, workspaceId, now, verified ? freePersonFor(workspaceId, email) : null);
  audit(workspaceId, userId, "org.create", { kind: "org", id: workspaceId }, { name: orgName }, now);
  return workspaceId;
}

export async function signUp(input: { email: string; name: string; password: string; workspaceName?: string; inviteToken?: string | null }): Promise<{ userId: string; workspaceId: string }> {
  const email = normalizeEmail(input.email);
  const name = input.name.trim();
  if (!EMAIL.test(email) || email.length > 200) throw new AuthError("Enter a valid e-mail address.", "invalid");
  if (name.length < 1 || name.length > 80) throw new AuthError("Enter your name.", "invalid");
  const weak = passwordProblem(input.password);
  if (weak) throw new AuthError(weak, "weak");

  const d = db();
  if (d.prepare("SELECT 1 FROM users WHERE email = ?").get(email)) throw new AuthError("An account with this e-mail already exists. Sign in instead.", "taken");
  const plan = planJoin(email, { inviteToken: input.inviteToken }, Date.now());
  const hash = await hashPassword(input.password); // slow on purpose: done before the transaction

  return tx(() => {
    if (d.prepare("SELECT 1 FROM users WHERE email = ?").get(email)) throw new AuthError("An account with this e-mail already exists. Sign in instead.", "taken");
    const now = Date.now();
    const userId = randomUUID();
    d.prepare("INSERT INTO users (id, email, name, password_hash, created_at, last_login_at) VALUES (?, ?, ?, ?, ?, ?)").run(userId, email, name, hash, now, now);
    const workspaceId = applyJoin(plan, userId, email, input.workspaceName?.trim().slice(0, 80) || `${name}'s workspace`, now, false);
    return { userId, workspaceId };
  });
}

export async function authenticate(emailRaw: string, password: string): Promise<{ userId: string; workspaceId: string } | null> {
  const email = normalizeEmail(emailRaw);
  const user = db().prepare("SELECT id, password_hash FROM users WHERE email = ?").get(email) as { id: string; password_hash: string | null } | undefined;
  // verify against a dummy hash when there is no such user, so timing does not reveal which e-mails have accounts
  const ok = await verifyPassword(password, user?.password_hash ?? (await dummyHash()));
  if (!user || !user.password_hash || !ok) return null;
  const m = db().prepare("SELECT workspace_id FROM memberships WHERE user_id = ? ORDER BY created_at LIMIT 1").get(user.id) as { workspace_id: string } | undefined;
  if (!m) return null;
  db().prepare("UPDATE users SET last_login_at = ? WHERE id = ?").run(Date.now(), user.id);
  return { userId: user.id, workspaceId: m.workspace_id };
}

export function createSession(userId: string, workspaceId: string, now = Date.now()) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = now + SESSION_TTL_MS;
  db().prepare("INSERT INTO sessions (id_hash, user_id, workspace_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)").run(sha(token), userId, workspaceId, now, expiresAt);
  return { token, expiresAt };
}

export function resolveSession(token: string | null | undefined, now = Date.now()): PlatformCtx | null {
  if (!token || token.length < 20 || token.length > 100) return null;
  const row = db()
    .prepare(
      `SELECT s.expires_at, s.user_id, s.workspace_id, u.name, u.email, m.role, m.person_id, m.access
       FROM sessions s JOIN users u ON u.id = s.user_id
       JOIN memberships m ON m.user_id = s.user_id AND m.workspace_id = s.workspace_id
       WHERE s.id_hash = ?`,
    )
    .get(sha(token)) as { expires_at: number; user_id: string; workspace_id: string; name: string; email: string; role: Role; person_id: string | null; access: string } | undefined;
  if (!row) return null;
  if (row.expires_at <= now) {
    destroySession(token);
    return null;
  }
  return { userId: row.user_id, workspaceId: row.workspace_id, role: row.role, name: row.name, email: row.email, personId: row.person_id, access: parseAccess(row.access) };
}

export const destroySession = (token: string) => void db().prepare("DELETE FROM sessions WHERE id_hash = ?").run(sha(token));

export function cookieValue(header: string | null, name: string): string | null {
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

export const sessionCookie = (token: string, expiresAt: number, secure: boolean) =>
  `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Expires=${new Date(expiresAt).toUTCString()}${secure ? "; Secure" : ""}`;
export const clearCookie = (secure: boolean) => `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`;

// Google sign-in: link to an existing account with the same verified e-mail, or create one (placed like signUp).
// With an invite token, an existing account also joins the invite's org and is signed in to it.
export function upsertGoogleUser(profile: { sub: string; email: string; name: string }, opts: { inviteToken?: string | null } = {}): { userId: string; workspaceId: string } {
  const d = db();
  const email = normalizeEmail(profile.email);
  const existing = (d.prepare("SELECT id FROM users WHERE google_sub = ?").get(profile.sub) ?? d.prepare("SELECT id FROM users WHERE email = ?").get(email)) as { id: string } | undefined;
  const now = Date.now();
  if (existing) {
    const inv = opts.inviteToken ? inviteByToken(opts.inviteToken, now) : null;
    return tx(() => {
      d.prepare("UPDATE users SET google_sub = COALESCE(google_sub, ?), last_login_at = ? WHERE id = ?").run(profile.sub, now, existing.id);
      if (inv) {
        try {
          return { userId: existing.id, workspaceId: joinByInvite(inv, existing.id, now) };
        } catch (e) {
          if (!(e instanceof InviteError)) throw e; // a stale or someone else's invite: sign in as usual
        }
      }
      const m = d.prepare("SELECT workspace_id FROM memberships WHERE user_id = ? ORDER BY created_at LIMIT 1").get(existing.id) as { workspace_id: string } | undefined;
      if (!m) throw new AuthError("This account is not a member of any org. Ask your administrator for an invitation.", "closed");
      return { userId: existing.id, workspaceId: m.workspace_id };
    });
  }
  const plan = planJoin(email, { inviteToken: opts.inviteToken, google: true }, now);
  const name = profile.name.trim().slice(0, 80) || email;
  return tx(() => {
    const userId = randomUUID();
    d.prepare("INSERT INTO users (id, email, name, google_sub, created_at, last_login_at) VALUES (?, ?, ?, ?, ?, ?)").run(userId, email, name, profile.sub, now, now);
    return { userId, workspaceId: applyJoin(plan, userId, email, `${name}'s workspace`, now, true) };
  });
}

// Where a signed-in login lands: the team overview when they see a team, their own page when they are a linked person,
// otherwise their personal workspace (My work).
export const destinationFor = (ctx: Pick<PlatformCtx, "role" | "personId" | "access">): string =>
  ctx.access.some((a) => a !== "employee") || ctx.role !== "developer" ? "/overview" : ctx.personId ? `/people/${ctx.personId}` : "/me";
