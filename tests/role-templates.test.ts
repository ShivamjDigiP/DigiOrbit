import { describe, expect, it, vi } from "vitest";

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {} }));
vi.setConfig({ testTimeout: 30_000 });

const PW = "correct horse battery";

async function org() {
  vi.resetModules();
  process.env.PLATFORM_DB = ":memory:";
  process.env.KV_BACKEND = "memory";
  delete process.env.PLATFORM_SIGNUP;
  delete process.env.PLATFORM_ALLOWED_EMAIL_DOMAINS;
  delete (globalThis as any).__platformDb;
  const auth = await import("../lib/platform/auth");
  const members = await import("../modules/identity/members");
  const { listAudit } = await import("../modules/audit");
  const route = await import("../app/api/cxo/role-templates/route");
  const admin = await auth.signUp({ email: "boss@digi.com", name: "Boss", password: PW, workspaceName: "Digi" });
  members.updateOrg(admin.workspaceId, admin.userId, { joinDomains: ["digi.com"] });
  const amy = auth.upsertGoogleUser({ sub: "g-amy", email: "amy@digi.com", name: "Amy" }); // joins by domain
  const cookie = (userId: string) => `px_session=${auth.createSession(userId, admin.workspaceId).token}`;
  return { route, admin, amy, cookie, listAudit, ws: admin.workspaceId };
}

const get = (cookie: string) => new Request("http://localhost/api/cxo/role-templates", { headers: { cookie } });
const put = (cookie: string, body: unknown) => new Request("http://localhost/api/cxo/role-templates", { method: "PUT", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) });

describe("role templates API", () => {
  it("any member can read the templates and the catalogues; only admins may change them", async () => {
    const { route, admin, amy, cookie } = await org();
    const asAmy = await route.GET(get(cookie(amy.userId)));
    expect(asAmy.status).toBe(200);
    const body = await asAmy.json();
    expect(body.canManage).toBe(false);
    expect(body.templates.map((t: { key: string }) => t.key)).toContain("developer");
    expect(body.signals.map((s: { key: string }) => s.key)).toContain("code.reviews");
    expect(body.sections.map((s: { key: string }) => s.key)).toEqual(["summary", "tasks", "code", "projects", "activity", "recognition"]);
    expect((await route.PUT(put(cookie(amy.userId), { key: "developer", label: "Dev" }))).status).toBe(403);
    expect((await (await route.GET(get(cookie(admin.userId)))).json()).canManage).toBe(true);
  });

  it("updates label, description, signals and section order, and writes the audit log", async () => {
    const { route, admin, cookie, listAudit, ws } = await org();
    const res = await route.PUT(put(cookie(admin.userId), { key: "designer", label: "Designer", description: "", signals: ["tasks.finished", "design.versions"], sections: ["summary", "activity", "tasks"] }));
    expect(res.status).toBe(200);
    expect((await res.json()).template).toMatchObject({ key: "designer", label: "Designer", description: null, signals: ["tasks.finished", "design.versions"], sections: ["summary", "activity", "tasks"] });
    const stored = (await (await route.GET(get(cookie(admin.userId)))).json()).templates.find((t: { key: string }) => t.key === "designer");
    expect(stored.sections).toEqual(["summary", "activity", "tasks"]);
    const entry = listAudit(ws).find((e) => e.action === "role_template.update");
    expect(entry).toMatchObject({ actorUserId: admin.userId, subjectKind: "role_template", detail: { key: "designer" } });
    expect((entry!.detail as any).changed.label).toEqual({ from: "UI/UX Designer", to: "Designer" });
  });

  it("refuses unknown keys, unknown signals, repeated sections and empty bodies", async () => {
    const { route, admin, cookie } = await org();
    const c = cookie(admin.userId);
    expect((await route.PUT(put(c, { key: "nope", label: "X" }))).status).toBe(404);
    expect((await route.PUT(put(c, { key: "developer", signals: ["code.lines"] }))).status).toBe(400);
    expect((await route.PUT(put(c, { key: "developer", sections: ["tasks", "tasks"] }))).status).toBe(400);
    expect((await route.PUT(put(c, { key: "developer", sections: [] }))).status).toBe(400);
    expect((await route.PUT(put(c, { key: "developer" }))).status).toBe(400);
    expect((await route.PUT(put(c, { key: "developer", label: "Dev", score: 3 }))).status).toBe(400);
  });

  it("refuses requests from another site", async () => {
    const { route, admin, cookie } = await org();
    const req = new Request("http://localhost/api/cxo/role-templates", { method: "PUT", headers: { cookie: cookie(admin.userId), origin: "http://evil.test", host: "localhost" }, body: JSON.stringify({ key: "developer", label: "Dev" }) });
    expect((await route.PUT(req)).status).toBe(403);
  });
});

describe("invite page link", () => {
  it("turns the server's /login?invite= link into the /invite/<token> page that shows the org first", async () => {
    const { invitePageLink } = await import("../components/cxo/admin/shared");
    expect(invitePageLink("https://app.test/login?invite=abc_DEF-1")).toBe("https://app.test/invite/abc_DEF-1");
    expect(invitePageLink("https://app.test/somewhere")).toBe("https://app.test/somewhere");
    expect(invitePageLink("not a url")).toBe("not a url");
  });
});
