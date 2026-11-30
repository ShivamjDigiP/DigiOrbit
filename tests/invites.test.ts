import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {} }));

const PW = "correct horse battery";

async function fresh() {
  vi.resetModules();
  process.env.PLATFORM_DB = ":memory:";
  process.env.KV_BACKEND = "memory";
  delete process.env.PLATFORM_SIGNUP;
  delete process.env.PLATFORM_ALLOWED_EMAIL_DOMAINS;
  delete process.env.APP_URL;
  delete (globalThis as any).__platformDb;
  const auth = await import("../lib/platform/auth");
  const invites = await import("../modules/identity/invites");
  const { db } = await import("../lib/db");
  const { listAudit } = await import("../modules/audit");
  return { auth, invites, db, listAudit };
}

function addPerson(db: () => any, workspaceId: string, id: string, name: string, email: string | null) {
  db().prepare("INSERT INTO people (id, workspace_id, name, email, start_date, created_at) VALUES (?, ?, ?, ?, 0, 0)").run(id, workspaceId, name, email);
}

const membership = (db: () => any, userId: string) => db().prepare("SELECT workspace_id, access, person_id, role FROM memberships WHERE user_id = ?").all(userId) as any[];

// scrypt and first-time route imports are slow when test files run in parallel
vi.setConfig({ testTimeout: 30_000 });
beforeEach(() => vi.restoreAllMocks());

describe("invites", () => {
  it("stores only a hash of the token, lasts 7 days, and can be looked up by token while open", async () => {
    const { auth, invites, db } = await fresh();
    const admin = await auth.signUp({ email: "boss@digi.com", name: "Boss", password: PW, workspaceName: "Digi" });
    const { invite, token } = invites.createInvite(admin.workspaceId, admin.userId, { email: " Dev@Digi.com ", access: ["manager"] }, 1_000);
    expect(invite).toMatchObject({ email: "dev@digi.com", access: ["employee", "manager"], status: "pending", expiresAt: 1_000 + 7 * 86_400_000 });
    expect(JSON.stringify(db().prepare("SELECT * FROM invites").all())).not.toContain(token);
    expect(invites.inviteByToken(token, 2_000)).toMatchObject({ workspaceId: admin.workspaceId, orgName: "Digi", email: "dev@digi.com" });
    expect(invites.inviteByToken(token, 1_000 + invites.INVITE_TTL_MS)).toBeNull(); // expired
    expect(invites.listInvites(admin.workspaceId, 1_000 + invites.INVITE_TTL_MS)[0].status).toBe("expired");
    expect(invites.inviteByToken("x".repeat(43))).toBeNull();
  });

  it("refuses bad e-mails, existing members, and people from another org; a new invite replaces the open one", async () => {
    const { auth, invites, db } = await fresh();
    const a = await auth.signUp({ email: "a@digi.com", name: "A", password: PW });
    const b = await auth.signUp({ email: "b@other.com", name: "B", password: PW });
    addPerson(db, b.workspaceId, "p_other", "Other", null);
    expect(() => invites.createInvite(a.workspaceId, a.userId, { email: "nope" })).toThrow(/valid e-mail/);
    expect(() => invites.createInvite(a.workspaceId, a.userId, { email: "a@digi.com" })).toThrow(/already belongs/);
    expect(() => invites.createInvite(a.workspaceId, a.userId, { email: "x@digi.com", personId: "p_other" })).toThrow(/not in this org/);
    const first = invites.createInvite(a.workspaceId, a.userId, { email: "x@digi.com" });
    const second = invites.createInvite(a.workspaceId, a.userId, { email: "x@digi.com", access: ["hr"] });
    expect(invites.inviteByToken(first.token)).toBeNull();
    expect(invites.listInvites(a.workspaceId).map((i) => i.id)).toEqual([second.invite.id]);
  });

  it("revoking removes an open invite in the caller's org only, and every change is audited", async () => {
    const { auth, invites, listAudit } = await fresh();
    const a = await auth.signUp({ email: "a@digi.com", name: "A", password: PW });
    const b = await auth.signUp({ email: "b@other.com", name: "B", password: PW });
    const { invite, token } = invites.createInvite(a.workspaceId, a.userId, { email: "x@digi.com" });
    expect(invites.revokeInvite(b.workspaceId, b.userId, invite.id)).toBe(false); // someone else's id does nothing
    expect(invites.revokeInvite(a.workspaceId, a.userId, invite.id)).toBe(true);
    expect(invites.inviteByToken(token)).toBeNull();
    const actions = listAudit(a.workspaceId).map((e) => e.action);
    expect(actions).toEqual(expect.arrayContaining(["invite.create", "invite.revoke"]));
    expect(JSON.stringify(listAudit(a.workspaceId))).not.toContain(token);
  });
});

describe("joining the org at sign-up", () => {
  it("a new user with the invite link joins that org with its access and person, and the invite is used up", async () => {
    const { auth, invites, db, listAudit } = await fresh();
    const admin = await auth.signUp({ email: "boss@digi.com", name: "Boss", password: PW, workspaceName: "Digi" });
    addPerson(db, admin.workspaceId, "p_dev", "Dev", null);
    const { token } = invites.createInvite(admin.workspaceId, admin.userId, { email: "dev@gmail.com", access: ["manager"], personId: "p_dev" });
    const dev = await auth.signUp({ email: "dev@gmail.com", name: "Dev", password: PW, inviteToken: token });
    expect(dev.workspaceId).toBe(admin.workspaceId);
    expect(membership(db, dev.userId)).toEqual([{ workspace_id: admin.workspaceId, access: "employee,manager", person_id: "p_dev", role: "manager" }]);
    expect(invites.inviteByToken(token)).toBeNull();
    expect(listAudit(admin.workspaceId).map((e) => e.action)).toContain("invite.accept");
  });

  it("an invite token must match the e-mail and still be open", async () => {
    const { auth, invites } = await fresh();
    const admin = await auth.signUp({ email: "boss@digi.com", name: "Boss", password: PW });
    const { token } = invites.createInvite(admin.workspaceId, admin.userId, { email: "dev@digi.com" });
    await expect(auth.signUp({ email: "someone@else.com", name: "S", password: PW, inviteToken: token })).rejects.toMatchObject({ code: "invite" });
    await expect(auth.signUp({ email: "dev@digi.com", name: "D", password: PW, inviteToken: "y".repeat(43) })).rejects.toMatchObject({ code: "invite" });
    const dev = await auth.signUp({ email: "dev@digi.com", name: "D", password: PW, inviteToken: token });
    expect(dev.workspaceId).toBe(admin.workspaceId);
  });

  it("invites and join domains work even when open sign-up is closed; the env domain list still applies", async () => {
    const { auth, invites, db } = await fresh();
    const admin = await auth.signUp({ email: "boss@digi.com", name: "Boss", password: PW });
    db().prepare("UPDATE workspaces SET join_domains = 'digi.com' WHERE id = ?").run(admin.workspaceId);
    process.env.PLATFORM_SIGNUP = "closed";
    const c = invites.createInvite(admin.workspaceId, admin.userId, { email: "contractor@freelance.io" });
    expect((await auth.signUp({ email: "contractor@freelance.io", name: "C", password: PW, inviteToken: c.token })).workspaceId).toBe(admin.workspaceId);
    expect(auth.upsertGoogleUser({ sub: "g-dev", email: "dev@digi.com", name: "D" }).workspaceId).toBe(admin.workspaceId);
    await expect(auth.signUp({ email: "x@random.com", name: "X", password: PW })).rejects.toMatchObject({ code: "closed" });
    process.env.PLATFORM_ALLOWED_EMAIL_DOMAINS = "digi.com";
    const y = invites.createInvite(admin.workspaceId, admin.userId, { email: "y@freelance.io" });
    await expect(auth.signUp({ email: "y@freelance.io", name: "Y", password: PW, inviteToken: y.token })).rejects.toMatchObject({ code: "domain" });
  });

  it("a Google login on a join domain joins as an employee, linked to the matching person", async () => {
    const { auth, db, listAudit } = await fresh();
    const admin = await auth.signUp({ email: "boss@digi.com", name: "Boss", password: PW });
    db().prepare("UPDATE workspaces SET join_domains = 'digi.com,digi.io' WHERE id = ?").run(admin.workspaceId);
    addPerson(db, admin.workspaceId, "p_asha", "Asha", "Asha@digi.io");
    const asha = auth.upsertGoogleUser({ sub: "g-asha", email: "asha@digi.io", name: "Asha" });
    expect(membership(db, asha.userId)).toEqual([{ workspace_id: admin.workspaceId, access: "employee", person_id: "p_asha", role: "developer" }]);
    expect(listAudit(admin.workspaceId).map((e) => e.action)).toContain("member.join_domain");
  });

  it("a password sign-up never takes an invite or a join domain without the link", async () => {
    const { auth, invites, db } = await fresh();
    const admin = await auth.signUp({ email: "boss@digi.com", name: "Boss", password: PW });
    db().prepare("UPDATE workspaces SET join_domains = 'digi.com' WHERE id = ?").run(admin.workspaceId);
    addPerson(db, admin.workspaceId, "p_asha", "Asha", "asha@digi.com");
    invites.createInvite(admin.workspaceId, admin.userId, { email: "hr@gmail.com", access: ["hr"] });
    await expect(auth.signUp({ email: "hr@gmail.com", name: "Not HR", password: PW })).rejects.toMatchObject({ code: "invite" });
    await expect(auth.signUp({ email: "asha@digi.com", name: "Not Asha", password: PW })).rejects.toMatchObject({ code: "domain" });
    expect(db().prepare("SELECT COUNT(*) AS n FROM memberships WHERE workspace_id = ?").get(admin.workspaceId)).toEqual({ n: 1 });
  });

  it("whoever starts an org is its admin", async () => {
    const { auth, db } = await fresh();
    const a = await auth.signUp({ email: "a@b.co", name: "A", password: PW });
    expect(membership(db, a.userId)[0]).toMatchObject({ access: "org_admin,leadership", role: "owner" });
    expect(auth.resolveSession(auth.createSession(a.userId, a.workspaceId).token)?.access).toEqual(["employee", "leadership", "org_admin"]);
  });
});

describe("accepting with an existing account", () => {
  it("acceptInvite adds the org to an existing login; someone else's invite is refused", async () => {
    const { auth, invites, db } = await fresh();
    const admin = await auth.signUp({ email: "boss@digi.com", name: "Boss", password: PW });
    const other = await auth.signUp({ email: "dev@other.com", name: "Dev", password: PW });
    const { token } = invites.createInvite(admin.workspaceId, admin.userId, { email: "dev@other.com", access: ["hr"] });
    const third = invites.createInvite(admin.workspaceId, admin.userId, { email: "z@other.com" });
    expect(() => invites.acceptInvite(third.token, other.userId)).toThrow(/different e-mail/);
    expect(invites.acceptInvite(token, other.userId)).toBe(admin.workspaceId);
    expect(membership(db, other.userId).map((m) => m.workspace_id).sort()).toEqual([admin.workspaceId, other.workspaceId].sort());
    expect(() => invites.acceptInvite(token, other.userId)).toThrow(/not valid/); // used up
  });
});

describe("invite routes", () => {
  it("admins create, list and revoke invites; the link carries the token once; the public lookup says which org", async () => {
    const { auth } = await fresh();
    const admin = await auth.signUp({ email: "boss@digi.com", name: "Boss", password: PW, workspaceName: "Digi" });
    const cookie = `px_session=${auth.createSession(admin.userId, admin.workspaceId).token}`;
    const route = await import("../app/api/cxo/invites/route");
    const one = await import("../app/api/cxo/invites/[id]/route");
    const lookup = await import("../app/api/platform/invite/[token]/route");
    const post = await route.POST(new Request("http://localhost/api/cxo/invites", { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ email: "new@digi.com", access: ["manager"] }) }));
    expect(post.status).toBe(201);
    const { invite, link } = await post.json();
    const token = new URL(link).searchParams.get("invite")!;
    expect(token.length).toBeGreaterThan(20);
    const listed = await (await route.GET(new Request("http://localhost/api/cxo/invites", { headers: { cookie } }))).json();
    expect(JSON.stringify(listed)).not.toContain(token);
    const info = await lookup.GET(new Request("http://localhost/x"), { params: Promise.resolve({ token }) });
    expect(await info.json()).toMatchObject({ email: "new@digi.com", orgName: "Digi", access: ["employee", "manager"] });
    expect((await one.DELETE(new Request("http://localhost/x", { method: "DELETE", headers: { cookie } }), { params: Promise.resolve({ id: invite.id }) })).status).toBe(200);
    expect((await lookup.GET(new Request("http://localhost/x"), { params: Promise.resolve({ token }) })).status).toBe(404);
  });

  it("employees and managers cannot invite", async () => {
    const { auth, db } = await fresh();
    const a = await auth.signUp({ email: "a@digi.com", name: "A", password: PW });
    db().prepare("UPDATE memberships SET access = 'manager' WHERE user_id = ?").run(a.userId);
    const cookie = `px_session=${auth.createSession(a.userId, a.workspaceId).token}`;
    const route = await import("../app/api/cxo/invites/route");
    const res = await route.POST(new Request("http://localhost/api/cxo/invites", { method: "POST", headers: { cookie }, body: JSON.stringify({ email: "x@digi.com" }) }));
    expect(res.status).toBe(403);
  });

  it("signing in with an invite token joins and opens the invited org", async () => {
    const { auth, invites } = await fresh();
    const admin = await auth.signUp({ email: "boss@digi.com", name: "Boss", password: PW });
    const dev = await auth.signUp({ email: "dev@other.com", name: "Dev", password: PW });
    const { token } = invites.createInvite(admin.workspaceId, admin.userId, { email: "dev@other.com" });
    const login = await import("../app/api/platform/login/route");
    const res = await login.POST(new Request("http://localhost/api/platform/login", { method: "POST", body: JSON.stringify({ email: "dev@other.com", password: PW, inviteToken: token }) }));
    expect(res.status).toBe(200);
    expect((await res.json()).invite).toEqual({ ok: true });
    const session = res.headers.get("set-cookie")!.match(/px_session=([^;]+)/)![1];
    expect(auth.resolveSession(session)?.workspaceId).toBe(admin.workspaceId);
    expect(dev.workspaceId).not.toBe(admin.workspaceId);
  });

  it("sign-up with an invite token through the route", async () => {
    const { auth, invites } = await fresh();
    const admin = await auth.signUp({ email: "boss@digi.com", name: "Boss", password: PW });
    const { token } = invites.createInvite(admin.workspaceId, admin.userId, { email: "new@digi.com" });
    const signup = await import("../app/api/platform/signup/route");
    const bad = await signup.POST(new Request("http://localhost/x", { method: "POST", body: JSON.stringify({ email: "other@digi.com", name: "O", password: PW, inviteToken: token }) }));
    expect(bad.status).toBe(410);
    const ok = await signup.POST(new Request("http://localhost/x", { method: "POST", body: JSON.stringify({ email: "new@digi.com", name: "N", password: PW, inviteToken: token }) }));
    expect(ok.status).toBe(201);
    const session = ok.headers.get("set-cookie")!.match(/px_session=([^;]+)/)![1];
    expect(auth.resolveSession(session)).toMatchObject({ workspaceId: admin.workspaceId, access: ["employee"] });
  });
});
