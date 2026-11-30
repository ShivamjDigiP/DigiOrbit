import { describe, expect, it, vi } from "vitest";
import { nc } from "./helpers";

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {} }));
vi.setConfig({ testTimeout: 30_000 });

const NOW = Date.now();
const DAY = 86_400_000;

async function world() {
  vi.resetModules();
  process.env.PLATFORM_DB = ":memory:";
  process.env.KV_BACKEND = "memory";
  delete (globalThis as any).__platformDb;
  const auth = await import("../lib/platform/auth");
  const admin = await auth.signUp({ email: "boss@digi.com", name: "Boss", password: "correct horse battery", workspaceName: "Digi" });
  const ws = admin.workspaceId;
  const { saveBatch } = await import("../lib/integrations/sync");
  const { db } = await import("../lib/db");
  const gh = (n: string) => ({ provider: "github" as const, externalId: n, login: n, name: n, email: `${n}@digi.com` });
  const ann = gh("ann");
  const bob = gh("bob");
  const roster = (n: string) => ({ provider: "clickup" as const, externalId: `cu-${n}`, name: n, email: `${n}@digi.com` });
  saveBatch(ws, { people: [roster("ann"), roster("bob"), ann, bob], notes: [], tasks: [], prs: [], commits: [nc({ repo: "o/r", sha: "a1", author: ann, at: NOW - 2 * DAY }), nc({ repo: "o/r", sha: "b1", author: bob, at: NOW - DAY })] }, NOW);
  const pid = (name: string) => (db().prepare("SELECT id FROM people WHERE workspace_id = ? AND name = ?").get(ws, name) as { id: string }).id;
  const P = { ann: pid("ann"), bob: pid("bob") };
  const login = (userId: string, email: string, access: string, personId: string | null) => {
    db().prepare("INSERT INTO users (id, email, name, created_at) VALUES (?, ?, ?, ?)").run(userId, email, userId, NOW);
    db().prepare("INSERT INTO memberships (user_id, workspace_id, role, created_at, person_id, access) VALUES (?, ?, 'developer', ?, ?, ?)").run(userId, ws, NOW, personId, access);
    return `px_session=${auth.createSession(userId, ws).token}`;
  };
  const cookie = { ann: login("u_ann", "ann@digi.com", "employee", P.ann), bob: login("u_bob", "bob@digi.com", "employee", P.bob), boss: `px_session=${auth.createSession(admin.userId, ws).token}`, hr: login("u_hr", "hr@digi.com", "employee,hr", null) };
  const route = await import("../app/api/cxo/people/[id]/facts/route");
  const me = await import("../app/api/cxo/me/data/route");
  const tpl = await import("../app/api/cxo/role-templates/route");
  const { listAudit } = await import("../modules/audit");
  return { P, cookie, route, me, tpl, db: db(), ws, listAudit };
}

const req = (cookie: string, path = "/api/cxo/people/x/facts", init: RequestInit = {}) => new Request(`http://localhost${path}`, { ...init, headers: { cookie, host: "localhost", ...(init.body ? { "content-type": "application/json" } : {}) } });

describe("GET /api/cxo/people/[id]/facts", () => {
  it("self and HR can read, a peer gets 403, nobody signed in gets 401", async () => {
    const { P, cookie, route } = await world();
    const get = (c: string, id: string) => route.GET(req(c, "/api/cxo/people/x/facts?days=30"), { params: Promise.resolve({ id }) });
    const own = await get(cookie.ann, P.ann);
    expect(own.status).toBe(200);
    const body = await own.json();
    expect(body.personId).toBe(P.ann);
    expect(body.facts.find((f: any) => f.key === "tasks.finished")).toBeTruthy();
    expect((await get(cookie.hr, P.ann)).status).toBe(200);
    expect((await get(cookie.bob, P.ann)).status).toBe(403);
    expect((await route.GET(new Request("http://localhost/x", { headers: { host: "localhost" } }), { params: Promise.resolve({ id: P.ann }) })).status).toBe(401);
  });
});

describe("role template editing", () => {
  it("turns signals off, renames one, via PATCH, audited; employees cannot", async () => {
    const { cookie, tpl, listAudit, ws } = await world();
    const patch = (c: string, body: unknown) => tpl.PATCH(req(c, "/api/cxo/role-templates", { method: "PATCH", body: JSON.stringify(body) }));
    expect((await patch(cookie.ann, { key: "developer", signals: ["tasks.finished"] })).status).toBe(403);
    const res = await patch(cookie.boss, { key: "developer", signals: ["tasks.finished", "wins.logged"], signalLabels: { "wins.logged": "Wins I am proud of" } });
    expect(res.status).toBe(200);
    expect((await res.json()).template).toMatchObject({ signals: ["tasks.finished", "wins.logged"], signalLabels: { "wins.logged": "Wins I am proud of" } });
    const stored = (await (await tpl.GET(req(cookie.boss))).json()).templates.find((t: any) => t.key === "developer");
    expect(stored.signalLabels).toEqual({ "wins.logged": "Wins I am proud of" });
    const entry = listAudit(ws).find((e) => e.action === "role_template.update") as any;
    expect(entry.detail.changed.signalsSwitched.off).toContain("code.commits");
    // blank puts the default name back
    const cleared = await patch(cookie.boss, { key: "developer", signalLabels: { "wins.logged": "" } });
    expect((await cleared.json()).template.signalLabels).toEqual({});
    expect((await patch(cookie.boss, { key: "developer", signalLabels: { "nope.x": "A" } })).status).toBe(400);
  });
});

describe("GET /api/cxo/me/data", () => {
  it("exports only the caller's own data, and works before wins or kudos exist", async () => {
    const { P, cookie, me, db } = await world();
    db.exec("DROP TABLE wins; DROP TABLE kudos;");
    const res = await me.GET(req(cookie.ann, "/api/cxo/me/data"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toContain("attachment");
    const data = await res.json();
    expect(data.person.id).toBe(P.ann);
    expect(data.identities.map((i: any) => i.login).filter(Boolean)).toEqual(["ann"]);
    expect(data.identities.every((i: any) => i.email === "ann@digi.com")).toBe(true);
    expect(data.facts.map((f: any) => f.period)).toEqual(["7d", "30d", "90d", "365d", "all"]);
    expect(data.wins).toBeNull();
    const text = JSON.stringify(data);
    expect(text).not.toContain(P.bob);
    expect(text).not.toMatch(/bob@digi|"bob"/);
  });

  it("includes own wins and kudos given and received once those tables exist, nobody else's", async () => {
    const { P, cookie, me, db, ws } = await world();
    const now = Date.now();
    db.prepare("INSERT INTO wins (id, workspace_id, person_id, title, occurred_on, created_at) VALUES ('w-a', ?, ?, 'Mine', '2026-01-01', ?)").run(ws, P.ann, now);
    db.prepare("INSERT INTO wins (id, workspace_id, person_id, title, occurred_on, created_at) VALUES ('w-b', ?, ?, 'Bobs', '2026-01-01', ?)").run(ws, P.bob, now);
    db.prepare("INSERT INTO kudos (id, workspace_id, from_person_id, to_person_id, message, created_at) VALUES ('k1', ?, ?, ?, 'For Ann', ?)").run(ws, P.bob, P.ann, now);
    const data = await (await me.GET(req(cookie.ann, "/api/cxo/me/data"))).json();
    expect(data.wins.map((w: any) => w.id)).toEqual(["w-a"]);
    expect(data.kudosReceived.map((k: any) => k.id)).toEqual(["k1"]);
    expect(data.kudosGiven).toEqual([]);
  });

  it("?view=collect lists what is collected per source and what never is", async () => {
    const { cookie, me } = await world();
    const body = await (await me.GET(req(cookie.ann, "/api/cxo/me/data?view=collect"))).json();
    const gh = body.sources.find((s: any) => s.provider === "github");
    expect(gh.neverStores.join(" ")).toMatch(/Lines of code/);
    expect(gh.neverStores.join(" ")).toMatch(/Private repository contents/);
    expect(body.never.join(" ")).toMatch(/Message text/);
  });
});
