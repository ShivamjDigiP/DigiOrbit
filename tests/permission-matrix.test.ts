// Permission matrix: calls the real /api/cxo route handlers as every kind of viewer and checks allow / deny.
// Org A chart:  Mona (skip-level) <- Mike (direct manager) <- Ella (self), Pete (peer). Zoe reports to no one.
// HR, leadership and admin logins are people in org A too. Org B (Bob) must never see or touch org A.
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {} }));
vi.setConfig({ testTimeout: 30_000 });

const DAY = 86_400_000;
const NOW = Date.now();
const GH_TOKEN = "ghp_matrixSECRETtoken0123456789abcdef";
const DATA_KEY = "a".repeat(64);

type RouteCtx = { params: Promise<Record<string, string>> };
type Handler = (req: Request, ctx?: RouteCtx) => Promise<Response> | Response;
type Viewer = "self" | "manager" | "skip" | "peer" | "hr" | "leadership" | "admin" | "otherOrg";
const VIEWERS: Viewer[] = ["self", "manager", "skip", "peer", "hr", "leadership", "admin", "otherOrg"];

const A_PEOPLE = { mona: "Mona Skip", mike: "Mike Direct", ella: "Ella Self", pete: "Pete Peer", zoe: "Zoe Outside", hana: "Hana Hr", lea: "Lea Lead", ada: "Ada Admin" } as const;
type Key = keyof typeof A_PEOPLE | "bob";

let W: Awaited<ReturnType<typeof world>>;

async function world() {
  vi.resetModules();
  process.env.PLATFORM_DB = ":memory:";
  process.env.KV_BACKEND = "memory";
  process.env.DATA_KEY = DATA_KEY;
  process.env.DIGIORBIT_WORKER = "off";
  delete process.env.AUTH_SECRET;
  delete (globalThis as any).__platformDb;
  const store = await import("../lib/integrations/store");
  const { saveBatch } = await import("../lib/integrations/sync");
  const { db } = await import("../lib/db");
  const { setManager } = await import("../modules/people/org");
  const { saveProject } = await import("../lib/platform/projects");
  const auth = await import("../lib/platform/auth");

  const wsA = store.ensureWorkspace("ws_a", "Org A");
  const wsB = store.ensureWorkspace("ws_b", "Org B");

  // one task, one commit and one merged PR per person, all in org A's repo; Bob's work is in org B's repo
  const batch = (names: string[], repo: string) => ({
    people: names.map((n, i) => ({ provider: "clickup" as const, externalId: `${repo}-cu-${i}`, name: n })),
    tasks: names.map((n, i) => ({
      source: "clickup" as const, externalId: `${repo}-t-${i}`, assignee: { provider: "clickup" as const, externalId: `${repo}-cu-${i}`, name: n }, project: `${repo} list`, title: `Task of ${n}`,
      priority: "normal" as const, stage: "done" as const, status: "complete", createdAt: NOW - 20 * DAY, doneAt: NOW - 10 * DAY, updatedAt: NOW - 10 * DAY,
    })),
    commits: names.map((n, i) => ({ repo, sha: `${repo}-sha-${i}`, author: { provider: "github" as const, externalId: `gh-${repo}-${i}`, name: n, login: `gh-${repo}-${i}` }, at: NOW - 5 * DAY, message: `feat: work by ${n}`, additions: 1, deletions: 0 })),
    prs: names.map((n, i) => ({
      repo, number: i + 1, author: { provider: "github" as const, externalId: `gh-${repo}-${i}`, name: n, login: `gh-${repo}-${i}` }, title: `feat: PR by ${n}`, state: "merged" as const, baseBranch: "develop", headBranch: `feat/${i}`,
      labels: [], openedAt: NOW - 6 * DAY, mergedAt: NOW - 4 * DAY, commitCount: 1, reviewRounds: 0, approvals: 0, reviewed: false, changelogItems: 0, additions: 1, deletions: 0,
    })),
    notes: [],
  });
  saveBatch(wsA, batch(Object.values(A_PEOPLE), "acme/app"), NOW);
  saveBatch(wsB, batch(["Bob Otherorg"], "beta/secret"), NOW);

  const id = (ws: string, name: string) => (db().prepare("SELECT id FROM people WHERE workspace_id = ? AND name = ?").get(ws, name) as { id: string }).id;
  const P = Object.fromEntries(Object.entries(A_PEOPLE).map(([k, n]) => [k, id(wsA, n)])) as Record<Key, string>;
  P.bob = id(wsB, "Bob Otherorg");

  setManager(wsA, P.mike, P.mona);
  setManager(wsA, P.ella, P.mike);
  setManager(wsA, P.pete, P.mike);

  const login = (ws: string, userId: string, email: string, name: string, access: string, personId: string | null) => {
    db().prepare("INSERT INTO users (id, email, name, created_at) VALUES (?, ?, ?, ?)").run(userId, email, name, NOW);
    db().prepare("INSERT INTO memberships (user_id, workspace_id, role, created_at, person_id, access) VALUES (?, ?, 'developer', ?, ?, ?)").run(userId, ws, NOW, personId, access);
    return `px_session=${auth.createSession(userId, ws).token}`;
  };
  const U: Record<Viewer, string> = {
    self: "u_ella", manager: "u_mike", skip: "u_mona", peer: "u_pete", hr: "u_hana", leadership: "u_lea", admin: "u_ada", otherOrg: "u_bob",
  };
  const cookie: Record<Viewer, string> = {
    self: login(wsA, U.self, "ella@a.com", "Ella", "employee", P.ella),
    manager: login(wsA, U.manager, "mike@a.com", "Mike", "employee,manager", P.mike),
    skip: login(wsA, U.skip, "mona@a.com", "Mona", "employee,manager", P.mona),
    peer: login(wsA, U.peer, "pete@a.com", "Pete", "employee", P.pete),
    hr: login(wsA, U.hr, "hana@a.com", "Hana", "employee,hr", P.hana),
    leadership: login(wsA, U.leadership, "lea@a.com", "Lea", "employee,leadership", P.lea),
    admin: login(wsA, U.admin, "ada@a.com", "Ada", "employee,org_admin", P.ada),
    otherOrg: login(wsB, U.otherOrg, "bob@b.com", "Bob", "employee,org_admin", P.bob),
  };

  const projectA = saveProject(wsA, { name: "App", repos: [{ repo: "acme/app", layer: "frontend", part: null }], taskLists: [] })!;
  const integrationA = store.saveIntegration({ workspaceId: wsA, provider: "github", label: "acme", config: { repos: ["acme/app"] }, secret: GH_TOKEN });
  const sealed = (db().prepare("SELECT secret FROM integrations WHERE id = ?").get(integrationA) as { secret: string }).secret;

  const route = async (p: string) => (await import(/* @vite-ignore */ `../app/api/cxo/${p}/route`)) as Record<string, Handler>;
  const R = {
    people: await route("people"),
    person: await route("people/[id]"),
    overview: await route("overview"),
    projects: await route("projects"),
    project: await route("projects/[id]"),
    repos: await route("repos"),
    chat: await route("chat"),
    members: await route("members"),
    member: await route("members/[userId]"),
    invites: await route("invites"),
    invite: await route("invites/[id]"),
    org: await route("org"),
    auditLog: await route("audit-log"),
    me: await route("me"),
    integrations: await route("integrations"),
    jobs: await route("jobs/[id]"),
    roleTemplates: await route("role-templates"),
  };
  return { wsA, wsB, P, U, cookie, projectA, integrationA, sealed, R, db, auth };
}

async function call(h: Handler, who: Viewer, opts: { method?: string; body?: unknown; params?: Record<string, string>; query?: string } = {}) {
  const req = new Request(`http://localhost/api/cxo/x${opts.query ? `?${opts.query}` : ""}`, {
    method: opts.method ?? "GET",
    headers: { cookie: W.cookie[who], host: "localhost", ...(opts.body !== undefined ? { "content-type": "application/json" } : {}) },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const res = await h(req, opts.params ? { params: Promise.resolve(opts.params) } : undefined);
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text };
}

const ctxOf = (who: Viewer) => W.auth.resolveSession(W.cookie[who].split("=")[1])!;

beforeAll(async () => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] }); // every route sees the same "now", so two viewers' pages compare equal
  W = await world();
});

// ---- person detail -------------------------------------------------------------------------------------------------
describe("person detail GET /api/cxo/people/[id]", () => {
  const allA: Key[] = ["mona", "mike", "ella", "pete", "zoe", "hana", "lea", "ada"];
  const sees: Record<Viewer, Key[]> = {
    self: ["ella"],
    peer: ["pete"],
    manager: ["mike", "ella", "pete"],
    skip: ["mona", "mike", "ella", "pete"],
    hr: allA,
    leadership: allA,
    admin: allA,
    otherOrg: ["bob"],
  };
  for (const who of VIEWERS)
    it(`${who}: allowed exactly for ${sees[who].join(", ")}`, async () => {
      for (const target of [...allA, "bob"] as Key[]) {
        const r = await call(W.R.person.GET, who, { params: { id: W.P[target] } });
        expect([target, r.status]).toEqual([target, sees[who].includes(target) ? 200 : 403]);
      }
    });

  it("a person's own page carries the same numbers their manager sees (mirror rule)", async () => {
    const own = await call(W.R.person.GET, "self", { params: { id: W.P.ella } });
    const mgr = await call(W.R.person.GET, "manager", { params: { id: W.P.ella } });
    expect(own.json.work).toEqual(mgr.json.work);
    expect(own.json.devSignals).toEqual(mgr.json.devSignals);
    expect(own.json.card.metrics).toEqual(mgr.json.card.metrics);
  });

  it("PATCH (role, manager) is admin / leadership only", async () => {
    for (const who of ["self", "manager", "skip", "peer", "hr"] as Viewer[]) expect((await call(W.R.person.PATCH, who, { method: "PATCH", body: { level: "senior" }, params: { id: W.P.zoe } })).status).toBe(403);
    expect((await call(W.R.person.PATCH, "otherOrg", { method: "PATCH", body: { level: "senior" }, params: { id: W.P.zoe } })).status).toBe(404);
    expect((await call(W.R.person.PATCH, "admin", { method: "PATCH", body: { level: "mid" }, params: { id: W.P.zoe } })).status).toBe(200);
  });
});

// ---- people list ---------------------------------------------------------------------------------------------------
describe("people list GET /api/cxo/people", () => {
  const ids = (keys: Key[]) => keys.map((k) => W.P[k]).sort();
  const expected: Record<Viewer, Key[]> = {
    self: ["ella"],
    peer: ["pete"],
    manager: ["ella", "mike", "pete"],
    skip: ["ella", "mike", "mona", "pete"],
    hr: ["ada", "ella", "hana", "lea", "mike", "mona", "pete", "zoe"],
    leadership: ["ada", "ella", "hana", "lea", "mike", "mona", "pete", "zoe"],
    admin: ["ada", "ella", "hana", "lea", "mike", "mona", "pete", "zoe"],
    otherOrg: ["bob"],
  };
  for (const who of VIEWERS)
    it(`${who}: lists exactly the people they may see, A to Z`, async () => {
      const r = await call(W.R.people.GET, who);
      expect(r.status).toBe(200);
      const list = r.json.people as { id: string; name: string }[];
      expect(list.map((p) => p.id).sort()).toEqual(ids(expected[who]));
      const names = list.map((p) => p.name);
      expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
      // unmatched accounts are an admin tool
      if (!["admin", "leadership", "otherOrg"].includes(who)) expect(r.json.unlinked).toEqual([]);
    });
});

// ---- team screens --------------------------------------------------------------------------------------------------
describe("team screens: overview, projects, project detail, repos", () => {
  const hiddenFor: Partial<Record<Viewer, string[]>> = {
    manager: [A_PEOPLE.mona, A_PEOPLE.zoe, A_PEOPLE.hana, A_PEOPLE.lea, A_PEOPLE.ada, "Bob Otherorg"],
    skip: [A_PEOPLE.zoe, A_PEOPLE.hana, A_PEOPLE.lea, A_PEOPLE.ada, "Bob Otherorg"],
    hr: ["Bob Otherorg", "beta/secret"],
    leadership: ["Bob Otherorg", "beta/secret"],
    admin: ["Bob Otherorg", "beta/secret"],
    otherOrg: [...Object.values(A_PEOPLE), "acme/app", "Org A"],
  };

  for (const who of VIEWERS) {
    const employee = who === "self" || who === "peer";
    it(`${who}: ${employee ? "denied (403)" : "allowed, and nothing about hidden people or other orgs leaks"}`, async () => {
      const calls = {
        overview: await call(W.R.overview.GET, who),
        projects: await call(W.R.projects.GET, who),
        repos: await call(W.R.repos.GET, who),
        integrations: await call(W.R.integrations.GET, who),
      };
      for (const [name, r] of Object.entries(calls)) {
        expect([name, r.status]).toEqual([name, employee ? 403 : 200]);
        if (!employee) for (const hidden of hiddenFor[who]!) expect([name, r.text.includes(hidden)]).toEqual([name, false]);
      }
      const project = await call(W.R.project.GET, who, { params: { id: W.projectA } });
      expect(project.status).toBe(employee ? 403 : who === "otherOrg" ? 404 : 200);
      if (project.status === 200) for (const hidden of hiddenFor[who]!) expect(project.text.includes(hidden)).toBe(false);
    });
  }

  it("a manager's overview and repository numbers count only their chain", async () => {
    const repos = await call(W.R.repos.GET, "manager");
    const app = repos.json.repos.find((r: any) => r.repo === "acme/app");
    expect(app.total?.commits ?? app.commits).toBe(3); // Mike, Ella, Pete
    const ov = await call(W.R.overview.GET, "manager");
    expect(ov.json.cards.map((c: any) => c.person.name)).toEqual([A_PEOPLE.ella, A_PEOPLE.mike, A_PEOPLE.pete]);
  });

  // GET /api/cxo/projects used org-wide knownRepos(ws) counts, so a manager saw totals
  // that included people outside their chain. The route now counts from the scoped dataset.
  it("projects screen repository counts for a manager include only their chain", async () => {
    const r = await call(W.R.projects.GET, "manager");
    expect(r.json.repos.find((x: any) => x.repo === "acme/app").commits).toBe(3);
  });

  it("the CXO chat is a team screen: employees get 403 before any AI call", async () => {
    for (const who of ["self", "peer"] as Viewer[]) expect((await call(W.R.chat.POST, who, { method: "POST", body: { history: [{ role: "user", parts: [{ text: "hi" }] }] } })).status).toBe(403);
  });
});

// ---- chat tools ----------------------------------------------------------------------------------------------------
describe("chat tools see only who the asker may see", () => {
  async function tools(who: Viewer) {
    const { cxoTools } = await import("../lib/analytics/cxoTools");
    const { visiblePersonIds } = await import("../modules/identity/policy");
    const ctx = ctxOf(who);
    return cxoTools(ctx.workspaceId, NOW, visiblePersonIds(ctx)).tools;
  }
  const run = async (who: Viewer, name: string, args: unknown) => {
    const t = (await tools(who)).find((x) => x.name === name)!;
    try {
      return { ok: true, out: JSON.stringify(await t.run(args)) };
    } catch (e) {
      return { ok: false, out: (e as Error).message };
    }
  };

  it("manager: team overview names only the chain; others are unknown, and the error never lists them", async () => {
    const ov = await run("manager", "get_team_overview", { days: 0 });
    for (const n of [A_PEOPLE.ella, A_PEOPLE.mike, A_PEOPLE.pete]) expect(ov.out).toContain(n);
    for (const n of [A_PEOPLE.mona, A_PEOPLE.zoe, A_PEOPLE.ada, "Bob Otherorg"]) expect(ov.out).not.toContain(n);
    expect((await run("manager", "get_person_report", { person: A_PEOPLE.ella, days: 0 })).ok).toBe(true);
    const zoe = await run("manager", "get_person_report", { person: A_PEOPLE.zoe, days: 0 });
    expect(zoe.ok).toBe(false);
    expect(zoe.out).not.toContain(A_PEOPLE.mona);
    expect((await run("manager", "find_unlinked_accounts", {})).out).toBe("[]");
    const repo = await run("manager", "get_repo_activity", { days: 0 });
    for (const n of [A_PEOPLE.zoe, A_PEOPLE.ada]) expect(repo.out).not.toContain(n);
  });

  it("leadership sees everyone in org A; another org's admin sees no one from org A", async () => {
    expect((await run("leadership", "get_person_report", { person: A_PEOPLE.zoe, days: 0 })).ok).toBe(true);
    const b = await run("otherOrg", "get_person_report", { person: A_PEOPLE.ella, days: 0 });
    expect(b.ok).toBe(false);
    for (const n of Object.values(A_PEOPLE)) expect(b.out.split("People:")[1] ?? "").not.toContain(n);
    const ov = await run("otherOrg", "get_team_overview", { days: 0 });
    for (const n of Object.values(A_PEOPLE)) expect(ov.out).not.toContain(n);
  });
});

// ---- admin routes --------------------------------------------------------------------------------------------------
describe("members, invites, org and audit-log routes", () => {
  const allowed = new Set<Viewer>(["admin", "otherOrg"]); // org admins only (02-architecture §7); otherOrg is an admin of org B

  for (const who of VIEWERS)
    it(`${who}: ${allowed.has(who) ? "allowed, own org only" : "denied (403)"}`, async () => {
      const reads = { members: await call(W.R.members.GET, who), invites: await call(W.R.invites.GET, who), org: await call(W.R.org.GET, who), audit: await call(W.R.auditLog.GET, who) };
      for (const [name, r] of Object.entries(reads)) expect([name, r.status]).toEqual([name, allowed.has(who) ? 200 : 403]);
      const writes = {
        createInvite: await call(W.R.invites.POST, who, { method: "POST", body: { email: `new-${who}@a.com` } }),
        patchMember: await call(W.R.member.PATCH, who, { method: "PATCH", body: { access: ["manager"] }, params: { userId: W.U.peer } }),
        putOrg: await call(W.R.org.PUT, who, { method: "PUT", body: { name: who === "otherOrg" ? "Org B" : "Org A" } }),
      };
      if (!allowed.has(who)) for (const [name, r] of Object.entries(writes)) expect([name, r.status]).toEqual([name, 403]);
      if (who === "otherOrg") {
        expect(reads.members.json.members.map((m: any) => m.userId)).toEqual([W.U.otherOrg]);
        expect(reads.org.json.org.id).toBe(W.wsB);
        expect(reads.audit.text).not.toContain(W.wsA);
        expect(writes.patchMember.status).toBe(404); // a member of org A does not exist for org B
        expect(reads.invites.text).not.toContain("@a.com");
      }
      // me works for everyone and says who they are
      const me = await call(W.R.me.GET, who);
      expect(me.status).toBe(200);
    });

  it("another org cannot revoke org A's invite", async () => {
    const created = await call(W.R.invites.POST, "admin", { method: "POST", body: { email: "revoke-me@a.com" } });
    expect(created.status).toBe(201);
    expect((await call(W.R.invite.DELETE, "otherOrg", { method: "DELETE", params: { id: created.json.invite.id } })).status).toBe(404);
    expect((await call(W.R.invite.DELETE, "manager", { method: "DELETE", params: { id: created.json.invite.id } })).status).toBe(403);
    expect((await call(W.R.invite.DELETE, "admin", { method: "DELETE", params: { id: created.json.invite.id } })).status).toBe(200);
  });

  it("the invite list never carries a token or its hash", async () => {
    await call(W.R.invites.POST, "admin", { method: "POST", body: { email: "list@a.com" } });
    const list = await call(W.R.invites.GET, "admin");
    expect(list.text).not.toMatch(/token/i);
    const hashes = (W.db().prepare("SELECT token_hash FROM invites").all() as { token_hash: string }[]).map((r) => r.token_hash);
    for (const h of hashes) expect(list.text).not.toContain(h);
  });

  it("the last org_admin cannot be removed (route answers 400)", async () => {
    const r = await call(W.R.member.PATCH, "admin", { method: "PATCH", body: { access: ["leadership"] }, params: { userId: W.U.admin } });
    expect(r.status).toBe(400);
    expect(r.json.error).toMatch(/last admin/);
    expect(ctxOf("admin").access).toContain("org_admin");
  });

  // 02-architecture §7: canAdmin(ctx) = has(ctx, "org_admin"). Members / invites / org / audit-log use { admin: true }.
  it("leadership cannot grant itself org_admin", async () => {
    const r = await call(W.R.member.PATCH, "leadership", { method: "PATCH", body: { access: ["leadership", "org_admin"] }, params: { userId: W.U.leadership } });
    try {
      expect(r.status).toBe(403);
    } finally {
      W.db().prepare("UPDATE memberships SET access = 'employee,leadership' WHERE user_id = ?").run(W.U.leadership); // keep the matrix stable
    }
  });

  it("leadership cannot create an invite carrying org_admin", async () => {
    const r = await call(W.R.invites.POST, "leadership", { method: "POST", body: { email: "new-admin@a.com", access: ["org_admin"] } });
    expect(r.status).toBe(403);
  });
});

// ---- invites: single use and expiry ---------------------------------------------------------------------------------
describe("invites cannot be reused or used after expiry", () => {
  const user = (id: string, email: string) => W.db().prepare("INSERT INTO users (id, email, name, created_at) VALUES (?, ?, ?, ?)").run(id, email, id, NOW);

  it("an accepted invite cannot be used again, by the same login or another", async () => {
    const inv = await import("../modules/identity/invites");
    const { token } = inv.createInvite(W.wsA, W.U.admin, { email: "once@a.com", access: ["manager"] });
    user("u_once", "once@a.com");
    expect(inv.acceptInvite(token, "u_once")).toBe(W.wsA);
    expect(() => inv.acceptInvite(token, "u_once")).toThrow(/not valid/);
    expect(inv.inviteByToken(token)).toBeNull();
    const pub = (await import("../app/api/platform/invite/[token]/route")).GET;
    expect((await pub(new Request("http://localhost/x", { headers: { host: "localhost" } }), { params: Promise.resolve({ token }) })).status).toBe(404);
  });

  it("an expired invite cannot be accepted or looked up", async () => {
    const inv = await import("../modules/identity/invites");
    const { token } = inv.createInvite(W.wsA, W.U.admin, { email: "late@a.com" }, NOW - inv.INVITE_TTL_MS - 1000);
    user("u_late", "late@a.com");
    expect(inv.inviteByToken(token)).toBeNull();
    expect(() => inv.acceptInvite(token, "u_late")).toThrow(/not valid/);
    expect(W.db().prepare("SELECT 1 FROM memberships WHERE user_id = 'u_late'").get()).toBeUndefined();
  });

  // A password sign-up proves nothing about the e-mail, so without the token it is refused (lib/platform/auth.ts planJoin).
  it("a password sign-up without the invite token does not take that e-mail's invite access", async () => {
    delete process.env.PLATFORM_SIGNUP;
    delete process.env.PLATFORM_ALLOWED_EMAIL_DOMAINS;
    const inv = await import("../modules/identity/invites");
    inv.createInvite(W.wsA, W.U.admin, { email: "new-hr@a.com", access: ["hr"] });
    await expect(W.auth.signUp({ email: "new-hr@a.com", name: "Not HR", password: "correct horse battery" })).rejects.toMatchObject({ code: "invite" });
    expect(W.db().prepare("SELECT m.access FROM memberships m JOIN users u ON u.id = m.user_id WHERE u.email = 'new-hr@a.com'").get()).toBeUndefined();
  });

  it("an invite for one e-mail cannot be accepted by another login", async () => {
    const inv = await import("../modules/identity/invites");
    const { token } = inv.createInvite(W.wsA, W.U.admin, { email: "target@a.com", access: ["hr"] });
    user("u_thief", "thief@a.com");
    expect(() => inv.acceptInvite(token, "u_thief")).toThrow(/different e-mail/);
    expect(inv.inviteByToken(token)).not.toBeNull(); // still usable by the right person
  });
});

// ---- reporting lines -----------------------------------------------------------------------------------------------
describe("reporting-line loops are refused through the route", () => {
  const patch = (person: Key, managerId: string | null) => call(W.R.person.PATCH, "admin", { method: "PATCH", body: { managerId }, params: { id: W.P[person] } });

  it("refuses self, a two-level loop, and a manager from another org; the chart stays as it was", async () => {
    expect((await patch("mona", W.P.mona)).status).toBe(400);
    const loop = await patch("mona", W.P.ella); // Ella -> Mike -> Mona
    expect(loop.status).toBe(400);
    expect(loop.json.error).toMatch(/loop/);
    expect((await patch("mona", W.P.bob)).status).toBe(400);
    const { currentManagers } = await import("../modules/people/org");
    const m = currentManagers(W.wsA);
    expect(m.get(W.P.mona)).toBeUndefined();
    expect(m.get(W.P.ella)).toBe(W.P.mike);
  });
});

// ---- jobs ----------------------------------------------------------------------------------------------------------
describe("jobs", () => {
  it("dedupe per org, and a job id from another org reads as not found", async () => {
    const jobs = await import("../modules/jobs");
    const a1 = jobs.enqueue(W.wsA, "noop", {}, { dedupeKey: "k1" });
    const a2 = jobs.enqueue(W.wsA, "noop", {}, { dedupeKey: "k1" });
    const b1 = jobs.enqueue(W.wsB, "noop", {}, { dedupeKey: "k1" });
    expect(a2.id).toBe(a1.id);
    expect(a2.deduped).toBe(true);
    expect(b1.id).not.toBe(a1.id);
    expect((await call(W.R.jobs.GET, "admin", { params: { id: a1.id } })).status).toBe(200);
    expect((await call(W.R.jobs.GET, "otherOrg", { params: { id: a1.id } })).status).toBe(404);
    expect((await call(W.R.jobs.GET, "manager", { params: { id: a1.id } })).status).toBe(403);
    expect((await call(W.R.jobs.GET, "admin", { params: { id: a1.id } })).text).not.toContain("payload");
  });
});

// ---- secrets -------------------------------------------------------------------------------------------------------
describe("integration tokens never appear in any API response", () => {
  it("not the token and not its sealed form, for any viewer on any GET route", async () => {
    expect(W.sealed.startsWith("enc2:")).toBe(true);
    const gets: [Handler, Record<string, string>?][] = [
      [W.R.people.GET], [W.R.person.GET, { id: W.P.ella }], [W.R.overview.GET], [W.R.projects.GET], [W.R.project.GET, { id: W.projectA }], [W.R.repos.GET],
      [W.R.members.GET], [W.R.invites.GET], [W.R.org.GET], [W.R.auditLog.GET], [W.R.me.GET], [W.R.integrations.GET], [W.R.roleTemplates.GET],
    ];
    for (const who of VIEWERS)
      for (const [h, params] of gets) {
        const r = await call(h, who, { params });
        expect(r.text).not.toContain(GH_TOKEN);
        expect(r.text).not.toContain(W.sealed);
        expect(r.text).not.toContain("enc2:");
      }
  });
});
