import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {} }));

const PW = "correct horse battery";

async function fresh() {
  vi.resetModules();
  process.env.PLATFORM_DB = ":memory:";
  process.env.KV_BACKEND = "memory";
  delete process.env.PLATFORM_SIGNUP;
  delete process.env.PLATFORM_ALLOWED_EMAIL_DOMAINS;
  delete (globalThis as any).__platformDb;
  const auth = await import("../lib/platform/auth");
  const members = await import("../modules/identity/members");
  const { db } = await import("../lib/db");
  const { listAudit } = await import("../modules/audit");
  return { auth, members, db, listAudit };
}

const addPerson = (db: () => any, ws: string, id: string, name: string) => db().prepare("INSERT INTO people (id, workspace_id, name, start_date, created_at) VALUES (?, ?, ?, 0, 0)").run(id, ws, name);

// an org with an admin and two employees who joined by domain
async function org() {
  const f = await fresh();
  const admin = await f.auth.signUp({ email: "boss@digi.com", name: "Boss", password: PW, workspaceName: "Digi" });
  f.members.updateOrg(admin.workspaceId, admin.userId, { joinDomains: ["digi.com"] });
  const zed = f.auth.upsertGoogleUser({ sub: "g-zed", email: "zed@digi.com", name: "zed" }); // Google e-mails are verified, so they join by domain
  const amy = f.auth.upsertGoogleUser({ sub: "g-amy", email: "amy@digi.com", name: "Amy" });
  return { ...f, admin, zed, amy, ws: admin.workspaceId };
}

// scrypt and first-time route imports are slow when test files run in parallel
vi.setConfig({ testTimeout: 30_000 });
beforeEach(() => vi.restoreAllMocks());

describe("members", () => {
  it("lists members A to Z with access, linked person and last sign-in", async () => {
    const { members, ws, db, zed } = await org();
    addPerson(db, ws, "p_z", "Zed Person");
    db().prepare("UPDATE memberships SET person_id = 'p_z' WHERE user_id = ?").run(zed.userId);
    const list = members.listMembers(ws);
    expect(list.map((m) => m.name)).toEqual(["Amy", "Boss", "zed"]);
    expect(list[2]).toMatchObject({ email: "zed@digi.com", access: ["employee"], personId: "p_z", personName: "Zed Person" });
    expect(typeof list[0].lastLoginAt).toBe("number");
  });

  it("changes access levels and links / unlinks a person, writing the audit log", async () => {
    const { members, ws, db, admin, amy, zed, listAudit } = await org();
    addPerson(db, ws, "p_amy", "Amy P");
    expect(members.updateMember(ws, admin.userId, amy.userId, { access: ["manager"], personId: "p_amy" })).toMatchObject({ access: ["employee", "manager"], personId: "p_amy" });
    expect((db().prepare("SELECT role FROM memberships WHERE user_id = ?").get(amy.userId) as any).role).toBe("manager");
    expect(() => members.updateMember(ws, admin.userId, zed.userId, { personId: "p_amy" })).toThrow(/already linked/);
    expect(() => members.updateMember(ws, admin.userId, zed.userId, { personId: "p_nobody" })).toThrow(/not in this org/);
    expect(members.updateMember(ws, admin.userId, amy.userId, { personId: null }).personId).toBeNull();
    const log = listAudit(ws);
    expect(log.map((e) => e.action)).toEqual(expect.arrayContaining(["member.access", "member.link", "member.unlink"]));
    expect(log.find((e) => e.action === "member.access")).toMatchObject({ actorUserId: admin.userId, subjectId: amy.userId, detail: { from: ["employee"], to: ["employee", "manager"] } });
  });

  it("refuses removing the last admin, allows it once there is another", async () => {
    const { members, ws, admin, amy } = await org();
    expect(() => members.updateMember(ws, admin.userId, admin.userId, { access: ["leadership"] })).toThrow(/last admin/);
    members.updateMember(ws, admin.userId, amy.userId, { access: ["org_admin"] });
    expect(members.updateMember(ws, admin.userId, admin.userId, { access: ["leadership"] }).access).toEqual(["employee", "leadership"]);
  });

  it("a member of another org cannot be changed", async () => {
    const { members, auth, ws, admin } = await org();
    const outsider = await auth.signUp({ email: "x@elsewhere.com", name: "X", password: PW });
    expect(() => members.updateMember(ws, admin.userId, outsider.userId, { access: ["hr"] })).toThrow(/No such member/);
  });
});

describe("org settings", () => {
  it("renames and sets join domains, refusing public providers, bad domains and another org's domain", async () => {
    const { members, auth, ws, admin, listAudit } = await org();
    expect(members.updateOrg(ws, admin.userId, { name: " DigiProdigy ", joinDomains: ["Digi.com", "@digi.io", "digi.io"] })).toEqual({ id: ws, name: "DigiProdigy", joinDomains: ["digi.com", "digi.io"] });
    expect(() => members.updateOrg(ws, admin.userId, { joinDomains: ["gmail.com"] })).toThrow(/public/);
    expect(() => members.updateOrg(ws, admin.userId, { joinDomains: ["not a domain"] })).toThrow(/not a valid/);
    expect(() => members.updateOrg(ws, admin.userId, { name: "" })).toThrow(/org name/);
    const other = await auth.signUp({ email: "o@other.org", name: "O", password: PW });
    expect(() => members.updateOrg(other.workspaceId, other.userId, { joinDomains: ["digi.io"] })).toThrow(/another org/);
    expect(members.orgForEmailDomain("new@DIGI.io")).toBe(ws);
    expect(members.allJoinDomains()).toEqual(["digi.com", "digi.io"]);
    expect(listAudit(ws).map((e) => e.action)).toEqual(expect.arrayContaining(["org.rename", "org.join_domains"]));
  });
});

describe("admin routes", () => {
  const json = (r: Response) => r.json() as Promise<any>;

  it("members, org, audit log and me", async () => {
    const { auth, ws, admin, amy } = await org();
    const cookie = `px_session=${auth.createSession(admin.userId, ws).token}`;
    const membersRoute = await import("../app/api/cxo/members/route");
    const memberRoute = await import("../app/api/cxo/members/[userId]/route");
    const orgRoute = await import("../app/api/cxo/org/route");
    const auditRoute = await import("../app/api/cxo/audit-log/route");
    const meRoute = await import("../app/api/cxo/me/route");

    expect((await json(await membersRoute.GET(new Request("http://localhost/x", { headers: { cookie } })))).members).toHaveLength(3);
    const patched = await memberRoute.PATCH(new Request("http://localhost/x", { method: "PATCH", headers: { cookie }, body: JSON.stringify({ access: ["hr"] }) }), { params: Promise.resolve({ userId: amy.userId }) });
    expect((await json(patched)).member.access).toEqual(["employee", "hr"]);
    const lastAdmin = await memberRoute.PATCH(new Request("http://localhost/x", { method: "PATCH", headers: { cookie }, body: JSON.stringify({ access: [] }) }), { params: Promise.resolve({ userId: admin.userId }) });
    expect(lastAdmin.status).toBe(400);
    const badBody = await memberRoute.PATCH(new Request("http://localhost/x", { method: "PATCH", headers: { cookie }, body: JSON.stringify({ access: ["god"] }) }), { params: Promise.resolve({ userId: amy.userId }) });
    expect(badBody.status).toBe(400);

    const put = await orgRoute.PUT(new Request("http://localhost/x", { method: "PUT", headers: { cookie }, body: JSON.stringify({ name: "DigiProdigy" }) }));
    expect((await json(put)).org.name).toBe("DigiProdigy");
    expect((await json(await orgRoute.GET(new Request("http://localhost/x", { headers: { cookie } })))).org).toMatchObject({ name: "DigiProdigy", joinDomains: ["digi.com"] });
    expect((await orgRoute.PUT(new Request("http://localhost/x", { method: "PUT", headers: { cookie }, body: JSON.stringify({ joinDomains: ["gmail.com"] }) }))).status).toBe(400);

    const log = (await json(await auditRoute.GET(new Request("http://localhost/x?limit=2", { headers: { cookie } })))).entries;
    expect(log).toHaveLength(2);
    expect(log[0].at).toBeGreaterThanOrEqual(log[1].at);

    expect(await json(await meRoute.GET(new Request("http://localhost/x", { headers: { cookie } })))).toEqual({ name: "Boss", email: "boss@digi.com", personId: null, access: ["employee", "leadership", "org_admin"], orgName: "DigiProdigy" });
  });

  it("an employee sees /me but not members, org or audit log", async () => {
    const { auth, ws, amy } = await org();
    const cookie = `px_session=${auth.createSession(amy.userId, ws).token}`;
    const req = () => new Request("http://localhost/x", { headers: { cookie } });
    expect((await (await import("../app/api/cxo/members/route")).GET(req())).status).toBe(403);
    expect((await (await import("../app/api/cxo/org/route")).GET(req())).status).toBe(403);
    expect((await (await import("../app/api/cxo/audit-log/route")).GET(req())).status).toBe(403);
    const me = await (await import("../app/api/cxo/me/route")).GET(req());
    expect(me.status).toBe(200);
    expect((await me.json()).access).toEqual(["employee"]);
  });
});
