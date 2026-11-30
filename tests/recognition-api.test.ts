// Recognition end to end: calls the real /api/recognition route handlers as every kind of viewer.
// Org A chart: Mona (skip-level) <- Mike (direct manager) <- Ella (self), Pete (peer). Tia is Pete's team lead. Hana is HR, Lea leadership, Ada admin.
// Org B (Bob) must never see or touch org A. The rule under test: an unconfirmed highlight is invisible through every API
// except to its reviewer and the HR audit; a dismissed one only to HR; nothing is ever published without a human.
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {} }));
vi.setConfig({ testTimeout: 30_000 });

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 25, 12); // Wednesday
const SUNDAYS = [Date.UTC(2026, 10, 22, 21, 40), Date.UTC(2026, 10, 15, 21, 40), Date.UTC(2026, 10, 8, 21, 40)];

type RouteCtx = { params: Promise<Record<string, string>> };
type Handler = (req: Request, ctx?: RouteCtx) => Promise<Response> | Response;
type Viewer = "self" | "manager" | "skip" | "peer" | "tl" | "hr" | "leadership" | "admin" | "otherOrg";
const VIEWERS: Viewer[] = ["self", "manager", "skip", "peer", "tl", "hr", "leadership", "admin", "otherOrg"];
const NAMES = { mona: "Mona Skip", mike: "Mike Direct", ella: "Ella Self", pete: "Pete Peer", tia: "Tia Lead", hana: "Hana Hr", lea: "Lea Lead", ada: "Ada Admin" } as const;
type Key = keyof typeof NAMES | "bob";

let W: Awaited<ReturnType<typeof world>>;

async function world() {
  vi.resetModules();
  process.env.PLATFORM_DB = ":memory:";
  process.env.KV_BACKEND = "memory";
  process.env.DIGIORBIT_WORKER = "off";
  process.env.AI_PROVIDER = "none";
  delete process.env.AUTH_SECRET;
  delete process.env.DATA_KEY;
  delete (globalThis as any).__platformDb;
  delete (globalThis as any).__jobHandlers;
  const store = await import("../lib/integrations/store");
  const { saveBatch } = await import("../lib/integrations/sync");
  const { db } = await import("../lib/db");
  const { setManager } = await import("../modules/people/org");
  const auth = await import("../lib/platform/auth");

  const wsA = store.ensureWorkspace("ws_a", "Org A");
  const wsB = store.ensureWorkspace("ws_b", "Org B");

  const gh = (repo: string, i: number, n: string) => ({ provider: "github" as const, externalId: `gh-${repo}-${i}`, name: n, login: `gh-${repo}-${i}` });
  const fixPr = (repo: string, i: number, n: string, number: number, at: number) => ({
    repo, number, author: gh(repo, i, n), title: `fix: crash on login ${number}`, state: "merged" as const, baseBranch: "develop", headBranch: `fix/${number}`, labels: [], openedAt: at - 3_600_000, mergedAt: at, commitCount: 1,
    reviewRounds: 0, approvals: 0, reviewed: false, changelogItems: 0, additions: 1, deletions: 0,
  });
  const batch = (names: string[], repo: string, extra: ReturnType<typeof fixPr>[] = []) => ({
    people: names.map((n, i) => ({ provider: "clickup" as const, externalId: `${repo}-cu-${i}`, name: n })),
    tasks: names.map((n, i) => ({
      source: "clickup" as const, externalId: `${repo}-t-${i}`, assignee: { provider: "clickup" as const, externalId: `${repo}-cu-${i}`, name: n }, project: `${repo} list`, title: `Task of ${n}`,
      priority: "normal" as const, stage: "done" as const, status: "complete", createdAt: NOW - 20 * DAY, doneAt: NOW - 10 * DAY, updatedAt: NOW - 10 * DAY,
    })),
    commits: names.map((n, i) => ({ repo, sha: `${repo}-sha-${i}`, author: gh(repo, i, n), at: NOW - 5 * DAY, message: `feat: work by ${n}`, additions: 1, deletions: 0 })),
    prs: [
      ...names.map((n, i) => ({
        repo, number: i + 1, author: gh(repo, i, n), title: `feat: PR by ${n}`, state: "merged" as const, baseBranch: "develop", headBranch: `feat/${i}`, labels: [], openedAt: NOW - 6 * DAY, mergedAt: NOW - 4 * DAY, commitCount: 1,
        reviewRounds: 0, approvals: 0, reviewed: false, changelogItems: 0, additions: 1, deletions: 0,
      })),
      ...extra,
    ],
    notes: [],
  });
  const names = Object.values(NAMES) as string[];
  const ellaIdx = names.indexOf(NAMES.ella);
  const peteIdx = names.indexOf(NAMES.pete);
  const extra = [fixPr("acme/app", ellaIdx, NAMES.ella, 101, SUNDAYS[0]), ...SUNDAYS.map((s, k) => fixPr("acme/app", peteIdx, NAMES.pete, 201 + k, s))];
  saveBatch(wsA, batch(names, "acme/app", extra), NOW);
  saveBatch(wsB, batch(["Bob Otherorg"], "beta/secret"), NOW);

  const id = (ws: string, name: string) => (db().prepare("SELECT id FROM people WHERE workspace_id = ? AND name = ?").get(ws, name) as { id: string }).id;
  const P = Object.fromEntries(Object.entries(NAMES).map(([k, n]) => [k, id(wsA, n)])) as Record<Key, string>;
  P.bob = id(wsB, "Bob Otherorg");
  setManager(wsA, P.mike, P.mona);
  setManager(wsA, P.ella, P.mike);
  setManager(wsA, P.pete, P.mike);
  // Pete has a team lead: Tia reviews his highlights instead of Mike
  db().prepare("INSERT INTO reporting_lines (id, workspace_id, person_id, manager_person_id, kind, valid_from) VALUES ('rl_lead', ?, ?, ?, 'lead', ?)").run(wsA, P.pete, P.tia, NOW - DAY);

  const login = (ws: string, userId: string, email: string, name: string, access: string, personId: string | null) => {
    db().prepare("INSERT INTO users (id, email, name, created_at) VALUES (?, ?, ?, ?)").run(userId, email, name, NOW);
    db().prepare("INSERT INTO memberships (user_id, workspace_id, role, created_at, person_id, access) VALUES (?, ?, 'developer', ?, ?, ?)").run(userId, ws, NOW, personId, access);
    return `px_session=${auth.createSession(userId, ws).token}`;
  };
  const cookie: Record<Viewer, string> = {
    self: login(wsA, "u_ella", "ella@a.com", "Ella", "employee", P.ella),
    manager: login(wsA, "u_mike", "mike@a.com", "Mike", "employee,manager", P.mike),
    skip: login(wsA, "u_mona", "mona@a.com", "Mona", "employee,manager", P.mona),
    peer: login(wsA, "u_pete", "pete@a.com", "Pete", "employee", P.pete),
    tl: login(wsA, "u_tia", "tia@a.com", "Tia", "employee,manager", P.tia),
    hr: login(wsA, "u_hana", "hana@a.com", "Hana", "employee,hr", P.hana),
    leadership: login(wsA, "u_lea", "lea@a.com", "Lea", "employee,leadership", P.lea),
    admin: login(wsA, "u_ada", "ada@a.com", "Ada", "employee,org_admin", P.ada),
    otherOrg: login(wsB, "u_bob", "bob@b.com", "Bob", "employee,org_admin", P.bob),
  };
  const route = async (p: string) => (await import(/* @vite-ignore */ `../app/api/recognition/${p}/route`)) as Record<string, Handler>;
  const R = { queue: await route("queue"), highlight: await route("highlights/[id]"), person: await route("person/[id]"), wins: await route("wins"), win: await route("wins/[id]"), run: await route("run"), notes: await route("workload-notes") };
  const rec = await import("../modules/recognition");
  const ai = await import("../modules/ai");
  const draft = await import("../modules/recognition/draft");
  const detectors = await import("../modules/recognition/detectors");
  const runMod = await import("../modules/recognition/run");
  const hl = await import("../modules/recognition/highlights");
  const jobs = await import("../modules/jobs");
  const audit = await import("../modules/audit");
  return { wsA, wsB, P, cookie, R, db, auth, rec, ai, draft, detectors, runMod, hl, jobs, audit };
}

async function call(h: Handler, who: Viewer, opts: { method?: string; body?: unknown; params?: Record<string, string>; query?: string } = {}) {
  const req = new Request(`http://localhost/api/recognition/x${opts.query ? `?${opts.query}` : ""}`, {
    method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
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
const ids = { ella: [] as string[], pete: [] as string[] };

beforeAll(async () => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  W = await world();
});

describe("detector run", () => {
  it("only managers, HR, leadership and admins can run it", async () => {
    expect((await call(W.R.run.POST, "self", { body: {} })).status).toBe(403);
    expect((await call(W.R.run.POST, "peer", { body: {} })).status).toBe(403);
    expect((await call(W.R.run.POST, "otherOrg", { body: { personId: W.P.ella } })).status).toBe(403); // org B has no access to org A's people
  });

  it("files off-hours fixes as pending highlights for the reviewer, and re-running never duplicates", async () => {
    const first = await call(W.R.run.POST, "manager", { body: {} });
    expect(first.status).toBe(200);
    expect(first.json.summary.created).toBe(1); // Ella's single Sunday fix; Pete's three are a pattern, not highlights
    expect(first.json.summary.workloadNotes).toBe(1);
    const again = await call(W.R.run.POST, "manager", { body: {} });
    expect(again.json.summary.created).toBe(0);
    expect(again.json.summary.alreadyHad).toBe(1);
    expect(again.json.summary.workloadNotes).toBe(0);
    expect((W.db().prepare("SELECT COUNT(*) AS n FROM highlights").get() as { n: number }).n).toBe(1);
    expect((W.db().prepare("SELECT COUNT(*) AS n FROM workload_notes").get() as { n: number }).n).toBe(1);
    const h = W.db().prepare("SELECT * FROM highlights").get() as any;
    expect(h.status).toBe("pending");
    expect(h.person_id).toBe(W.P.ella);
    expect(h.reviewer_person_id).toBe(W.P.mike);
    expect(h.final_text).toBeNull();
    ids.ella.push(h.id);
  });

  it("a manager's run only covers their own chain", async () => {
    const r = await call(W.R.run.POST, "tl", { body: {} }); // Tia and Pete (whom she leads), nobody else
    expect(r.status).toBe(200);
    expect(r.json.summary.people).toBe(2);
    expect(r.json.summary.created).toBe(0);
    expect((await call(W.R.run.POST, "tl", { body: { personId: W.P.ella } })).status).toBe(403);
  });

  it("the repeated pattern is a private note: only the direct manager reads it", async () => {
    const mike = await call(W.R.notes.GET, "manager");
    expect(mike.status).toBe(200);
    expect(mike.json.notes).toHaveLength(1);
    expect(mike.json.notes[0].person.id).toBe(W.P.pete);
    expect(mike.json.notes[0].evidence.items.length).toBeGreaterThan(0);
    for (const who of ["skip", "tl", "hr", "leadership", "admin"] as Viewer[]) expect((await call(W.R.notes.GET, who)).json?.notes ?? []).toEqual([]);
    for (const who of ["self", "peer"] as Viewer[]) expect((await call(W.R.notes.GET, who)).status).toBe(403);
    expect((await call(W.R.notes.GET, "otherOrg")).json.notes).toEqual([]); // another org's admin reads only their own org
    // and the pattern never became a highlight or anything on Pete's page
    expect((await call(W.R.person.GET, "peer", { params: { id: W.P.pete } })).json.highlights).toEqual([]);
  });
});

describe("pending highlight: invisible to everyone but its reviewer and the HR audit", () => {
  it("queue: only the reviewer sees it", async () => {
    const mike = await call(W.R.queue.GET, "manager");
    expect(mike.json.items).toHaveLength(1);
    expect(mike.json.items[0]).toMatchObject({ status: "pending", ruleKey: "off_hours_fix", person: { id: W.P.ella } });
    expect(mike.json.items[0].draftText).toContain("Sunday 22 Nov, 21:40");
    expect(mike.json.items[0].evidence.items[0].url).toBe("https://github.com/acme/app/pull/101");
    for (const who of VIEWERS.filter((v) => v !== "manager")) expect((await call(W.R.queue.GET, who)).json.items).toEqual([]);
  });

  it("person page: nobody sees it, including the person, their chain, HR, leadership and admins", async () => {
    for (const who of ["self", "manager", "skip", "hr", "leadership", "admin"] as Viewer[]) {
      const r = await call(W.R.person.GET, who, { params: { id: W.P.ella } });
      expect(r.status, who).toBe(200);
      expect(r.json.highlights, who).toEqual([]);
      expect(r.text, who).not.toContain("Sunday 22 Nov");
    }
  });

  it("HR's audit view can read it, nobody else's code path can", async () => {
    const hrCtx = ctxOf("hr");
    expect(W.hl.hrAudit(hrCtx).map((x: any) => x.id)).toEqual(ids.ella);
    for (const who of ["manager", "skip", "self", "leadership", "admin"] as Viewer[]) expect(() => W.hl.hrAudit(ctxOf(who))).toThrow(/HR/);
    expect(() => W.hl.staleHighlights(ctxOf("manager"))).toThrow(/HR/);
  });

  it("only the reviewer may decide; others cannot even tell it exists", async () => {
    const body = { action: "confirm" };
    const p = { id: ids.ella[0] };
    expect((await call(W.R.highlight.POST, "self", { body, params: p })).status).toBe(404);
    expect((await call(W.R.highlight.POST, "skip", { body, params: p })).status).toBe(404); // a skip-level is not the reviewer yet
    expect((await call(W.R.highlight.POST, "leadership", { body, params: p })).status).toBe(404);
    expect((await call(W.R.highlight.POST, "admin", { body, params: p })).status).toBe(404);
    expect((await call(W.R.highlight.POST, "otherOrg", { body, params: p })).status).toBe(404);
    expect((await call(W.R.highlight.POST, "hr", { body, params: p })).status).toBe(403); // HR sees the audit but does not decide
    expect((W.db().prepare("SELECT status FROM highlights WHERE id = ?").get(p.id) as any).status).toBe("pending");
  });

  it("bad review requests are refused", async () => {
    const p = { id: ids.ella[0] };
    expect((await call(W.R.highlight.POST, "manager", { body: { action: "dismiss", reason: "" }, params: p })).status).toBe(400);
    expect((await call(W.R.highlight.POST, "manager", { body: { action: "edit", text: "Ella is the top performer" }, params: p })).status).toBe(400);
    expect((await call(W.R.highlight.POST, "manager", { body: { action: "nope" }, params: p })).status).toBe(400);
    expect((await call(W.R.highlight.POST, "manager", { body: { action: "confirm" }, params: { id: "missing" } })).status).toBe(404);
  });
});

describe("snooze, edit and confirm", () => {
  it("snoozed stays private (reviewer and HR only) and pauses the clock", async () => {
    const p = { id: ids.ella[0] };
    const r = await call(W.R.highlight.POST, "manager", { body: { action: "snooze", days: 3 }, params: p });
    expect(r.status).toBe(200);
    expect(r.json.highlight.status).toBe("snoozed");
    expect((await call(W.R.queue.GET, "manager")).json.items[0].status).toBe("snoozed");
    expect((await call(W.R.person.GET, "self", { params: { id: W.P.ella } })).json.highlights).toEqual([]);
    expect((await call(W.R.queue.GET, "self")).json.items).toEqual([]);
    expect(W.hl.hrAudit(ctxOf("hr")).map((x: any) => x.status)).toEqual(["snoozed"]);
  });

  it("edit without confirm saves the wording but keeps it pending", async () => {
    const p = { id: ids.ella[0] };
    const r = await call(W.R.highlight.POST, "manager", { body: { action: "edit", text: "Fixed the login crash on a Sunday night.", confirm: false }, params: p });
    expect(r.status).toBe(200);
    expect(r.json.highlight.finalText).toBe("Fixed the login crash on a Sunday night.");
    expect(["pending", "snoozed"]).toContain(r.json.highlight.status);
    expect((await call(W.R.person.GET, "self", { params: { id: W.P.ella } })).json.highlights).toEqual([]);
  });

  it("edit and confirm publishes the edited text to the person, their chain, HR, leadership and admins; not peers or other orgs", async () => {
    const p = { id: ids.ella[0] };
    const r = await call(W.R.highlight.POST, "manager", { body: { action: "edit", text: "Fixed the login crash on Sunday night, after hours." }, params: p });
    expect(r.status).toBe(200);
    expect(r.json.highlight.status).toBe("confirmed");
    for (const who of ["self", "manager", "skip", "hr", "leadership", "admin"] as Viewer[]) {
      const page = await call(W.R.person.GET, who, { params: { id: W.P.ella } });
      expect(page.status, who).toBe(200);
      expect(page.json.highlights, who).toHaveLength(1);
      expect(page.json.highlights[0].text).toBe("Fixed the login crash on Sunday night, after hours.");
      expect(page.json.highlights[0].confirmedBy.id).toBe(W.P.mike);
      expect(page.json.highlights[0].evidence.items[0].url).toContain("/pull/101");
      expect(Object.keys(page.json.highlights[0])).not.toContain("draftText"); // reviewer-only details never reach the page
      expect(page.text).not.toContain("dismiss");
    }
    for (const who of ["peer", "otherOrg"] as Viewer[]) expect((await call(W.R.person.GET, who, { params: { id: W.P.ella } })).status).toBe(403);
    expect((await call(W.R.queue.GET, "manager")).json.items).toEqual([]); // decided: gone from the queue
    expect((await call(W.R.highlight.POST, "manager", { body: { action: "confirm" }, params: p })).status).toBe(400); // already decided
  });
});

describe("dismissed highlights: HR audit only", () => {
  it("dismiss needs a reason, then nothing outside HR can read it", async () => {
    // a second, separate candidate for Ella
    const cand = { ruleKey: "off_hours_fix" as const, dedupeKey: "off_hours_fix:test-2", occurredAt: NOW - 2 * DAY, evidence: { items: [{ label: "acme/app#555", url: "https://github.com/acme/app/pull/555", at: NOW - 2 * DAY }], facts: {} }, draftText: "Shipped a fix outside usual hours: SECRET-DISMISSED-TEXT.", aiFacts: {} };
    const made = W.hl.createHighlight(W.wsA, W.P.ella, cand, { now: NOW });
    expect(made.created).toBe(true);
    const r = await call(W.R.highlight.POST, "manager", { body: { action: "dismiss", reason: "Normal on-call duty, not worth highlighting" }, params: { id: made.id } });
    expect(r.status).toBe(200);
    expect(r.json.highlight.status).toBe("dismissed");
    for (const who of VIEWERS) {
      const q = await call(W.R.queue.GET, who);
      expect(q.text, who).not.toContain("SECRET-DISMISSED-TEXT");
      const page = await call(W.R.person.GET, who, { params: { id: W.P.ella } });
      expect(page.text, who).not.toContain("SECRET-DISMISSED-TEXT");
      expect(page.text, who).not.toContain("Normal on-call duty");
    }
    const audit = W.hl.hrAudit(ctxOf("hr"), { status: "dismissed" });
    expect(audit).toHaveLength(1);
    expect(audit[0].dismissReason).toBe("Normal on-call duty, not worth highlighting");
    expect(W.hl.dismissReasonCounts(ctxOf("hr"))).toEqual([{ ruleKey: "off_hours_fix", reason: "Normal on-call duty, not worth highlighting", count: 1 }]);
    expect((await call(W.R.highlight.POST, "manager", { body: { action: "confirm" }, params: { id: made.id } })).status).toBe(404); // decided, and no longer visible to the manager
    // the same event is never re-suggested
    expect(W.hl.createHighlight(W.wsA, W.P.ella, cand, { now: NOW }).created).toBe(false);
  });
});

describe("team lead reviews first; escalation after 7 and 14 days", () => {
  it("a person with a team lead sends highlights to the lead, not the manager", async () => {
    const cand = { ruleKey: "cross_team_review" as const, dedupeKey: "cross:pete", occurredAt: NOW - DAY, evidence: { items: [], facts: {} }, draftText: "Reviewed 2 pull requests in acme/other.", aiFacts: {} };
    const made = W.hl.createHighlight(W.wsA, W.P.pete, cand, { now: NOW });
    ids.pete.push(made.id);
    expect((await call(W.R.queue.GET, "tl")).json.items.map((x: any) => x.id)).toEqual([made.id]);
    expect((await call(W.R.queue.GET, "manager")).json.items).toEqual([]);
    expect((await call(W.R.highlight.POST, "manager", { body: { action: "confirm" }, params: { id: made.id } })).status).toBe(404);
  });

  it("goes to the next manager up after 7 days, into HR's stale list after 14, and is never auto-published", async () => {
    const id = ids.pete[0];
    expect(W.hl.runEscalations(W.wsA, NOW + 6 * DAY)).toEqual({ escalated: 0, stale: 0 });
    expect(W.hl.runEscalations(W.wsA, NOW + 7 * DAY)).toEqual({ escalated: 1, stale: 0 });
    const row = W.db().prepare("SELECT reviewer_person_id, original_reviewer_person_id, escalated_at FROM highlights WHERE id = ?").get(id) as any;
    expect(row.original_reviewer_person_id).toBe(W.P.tia);
    expect(row.reviewer_person_id).toBe(W.P.mike); // a team lead's highlight goes to the person's direct manager
    expect(row.escalated_at).toBe(NOW + 7 * DAY);
    expect(W.hl.runEscalations(W.wsA, NOW + 7 * DAY)).toEqual({ escalated: 0, stale: 0 }); // idempotent
    expect(W.hl.staleHighlights(ctxOf("hr"), NOW + 10 * DAY)).toEqual([]);
    expect(W.hl.runEscalations(W.wsA, NOW + 14 * DAY)).toEqual({ escalated: 0, stale: 1 });
    expect(W.hl.staleHighlights(ctxOf("hr"), NOW + 14 * DAY).map((x: any) => x.id)).toEqual([id]);
    expect((W.db().prepare("SELECT status FROM highlights WHERE id = ?").get(id) as any).status).toBe("pending"); // never auto-published
    expect((await call(W.R.person.GET, "peer", { params: { id: W.P.pete } })).json.highlights).toEqual([]);
  });

  it("an escalated highlight reaches the next manager's queue", async () => {
    // Ella's chain: Mike -> Mona
    const cand = { ruleKey: "review_load" as const, dedupeKey: "load:ella", occurredAt: NOW, evidence: { items: [], facts: {} }, draftText: "Reviewed 12 pull requests, above their own usual.", aiFacts: {} };
    const made = W.hl.createHighlight(W.wsA, W.P.ella, cand, { now: NOW });
    expect((await call(W.R.queue.GET, "skip")).json.items).toEqual([]);
    W.hl.runEscalations(W.wsA, NOW + 8 * DAY);
    const skip = await call(W.R.queue.GET, "skip");
    expect(skip.json.items.map((x: any) => x.id)).toEqual([made.id]);
    expect((await call(W.R.queue.GET, "manager")).json.items.map((x: any) => x.id)).toContain(made.id); // the first reviewer keeps access
    expect((await call(W.R.highlight.POST, "skip", { body: { action: "confirm" }, params: { id: made.id } })).status).toBe(200);
    expect((await call(W.R.person.GET, "self", { params: { id: W.P.ella } })).json.highlights).toHaveLength(2);
  });
});

describe("wins", () => {
  const win = (o: Record<string, unknown> = {}) => ({ title: "Shipped the new login flow", description: "Cut support questions.", occurredOn: "2026-11-20", category: "delivery", ...o });
  let winId = "";

  it("rejects a win without evidence, on the server", async () => {
    for (const body of [win(), win({ evidenceUrls: [] }), win({ evidenceUrls: ["not a url"] }), win({ evidenceUrls: ["javascript:alert(1)"] }), win({ evidenceRefs: [{ kind: "pr", repo: "acme/app", number: 4 }] }), win({ evidenceRefs: [{ kind: "task", source: "clickup", externalId: "nope" }] })]) {
      const r = await call(W.R.wins.POST, "self", { body });
      expect(r.status, JSON.stringify(body)).toBe(400);
    }
    expect((W.db().prepare("SELECT COUNT(*) AS n FROM wins").get() as any).n).toBe(0);
  });

  it("a person can only log a win for themselves, and needs a linked login", async () => {
    const r = await call(W.R.wins.POST, "self", { body: win({ evidenceUrls: ["https://example.com/launch"] }) });
    expect(r.status).toBe(201);
    expect(r.json.win).toMatchObject({ personId: W.P.ella, status: "logged", feedOptIn: false, evidenceUrls: ["https://example.com/launch"] });
    winId = r.json.win.id;
  });

  it("accepts a reference to the person's own pull request or task", async () => {
    const ellaPr = (W.db().prepare("SELECT number FROM pull_requests p JOIN identities i ON i.id = p.identity_id WHERE i.person_id = ? ORDER BY number LIMIT 1").get(W.P.ella) as any).number;
    const r = await call(W.R.wins.POST, "self", { body: win({ title: "Own PR as evidence", evidenceRefs: [{ kind: "pr", repo: "acme/app", number: ellaPr }] }) });
    expect(r.status).toBe(201);
    const t = await call(W.R.wins.POST, "self", { body: win({ title: "Own task as evidence", evidenceRefs: [{ kind: "task", source: "clickup", externalId: "acme/app-t-2" }] }) });
    expect(t.status).toBe(201);
    // someone else's task is not evidence of yours
    expect((await call(W.R.wins.POST, "self", { body: win({ evidenceRefs: [{ kind: "task", source: "clickup", externalId: "acme/app-t-3" }] }) })).status).toBe(400);
  });

  it("visible straight away to the person and their chain, not to peers or other orgs", async () => {
    for (const who of ["self", "manager", "skip", "hr", "leadership", "admin"] as Viewer[]) {
      const r = await call(W.R.wins.GET, who, { query: `personId=${W.P.ella}` });
      expect(r.status, who).toBe(200);
      expect(r.json.wins.length, who).toBe(3);
      expect((await call(W.R.person.GET, who, { params: { id: W.P.ella } })).json.wins.length, who).toBe(3);
    }
    for (const who of ["peer", "otherOrg", "tl"] as Viewer[]) {
      expect((await call(W.R.wins.GET, who, { query: `personId=${W.P.ella}` })).status, who).toBe(403);
      expect((await call(W.R.person.GET, who, { params: { id: W.P.ella } })).status, who).toBe(403);
    }
  });

  it("the manager sees it waiting, acknowledges it or asks a question; nobody else may", async () => {
    expect((await call(W.R.wins.GET, "manager", { query: "toAcknowledge=1" })).json.wins.length).toBe(3);
    expect((await call(W.R.wins.GET, "peer", { query: "toAcknowledge=1" })).json.wins).toEqual([]);
    const p = { id: winId };
    for (const who of ["self", "peer", "hr", "leadership", "admin", "otherOrg"] as Viewer[]) {
      const r = await call(W.R.win.POST, who, { body: { action: "acknowledge" }, params: p });
      expect([403, 404], who).toContain(r.status);
    }
    expect((await call(W.R.win.POST, "manager", { body: { action: "question", text: "" }, params: p })).status).toBe(400);
    const q = await call(W.R.win.POST, "manager", { body: { action: "question", text: "Which release was this in?" }, params: p });
    expect(q.json.win).toMatchObject({ status: "question", question: "Which release was this in?", questionBy: { id: W.P.mike } });
    const a = await call(W.R.win.POST, "skip", { body: { action: "acknowledge" }, params: p });
    expect(a.json.win).toMatchObject({ status: "acknowledged", acknowledgedBy: { id: W.P.mona } });
  });

  it("reaches the feed only when acknowledged AND the person opted in", async () => {
    expect(W.rec.feedWins(W.wsA)).toEqual([]);
    expect((await call(W.R.win.POST, "manager", { body: { action: "feed", feedOptIn: true }, params: { id: winId } })).status).toBe(403); // only the person chooses
    expect((await call(W.R.win.POST, "self", { body: { action: "feed", feedOptIn: true }, params: { id: winId } })).json.win.feedOptIn).toBe(true);
    expect(W.rec.feedWins(W.wsA).map((w: any) => w.id)).toEqual([winId]);
    await call(W.R.win.POST, "self", { body: { action: "feed", feedOptIn: false }, params: { id: winId } });
    expect(W.rec.feedWins(W.wsA)).toEqual([]);
  });
});

describe("audit and the AI layer", () => {
  it("every decision is in the audit log", () => {
    const actions = W.audit.listAudit(W.wsA, { limit: 500 }).map((a: any) => a.action);
    for (const a of ["recognition.run", "highlight.snooze", "highlight.edit", "highlight.confirm", "highlight.dismiss", "highlight.escalate", "highlight.stale", "win.create", "win.acknowledge", "win.question", "win.feed"]) expect(actions, a).toContain(a);
  });

  const cand = { ruleKey: "off_hours_fix" as const, dedupeKey: "k", occurredAt: NOW, evidence: { items: [{ label: "acme/app#101: fix: crash", url: "u", at: NOW }], facts: {} }, draftText: "RULE TEXT", aiFacts: { rule: "off_hours_fix", when: "Sunday 22 Nov, 21:40" } };
  const provider = (text: string) => ({ id: "dev" as const, model: "fake", available: async () => true, cost: () => 0, generate: async () => ({ text, inTokens: 10, outTokens: 10, model: "fake" }) });

  it("AI text is used only when grounded in the facts; an invented number falls back to the rule text", async () => {
    W.ai.setProviderOverride(provider("Fixed the login crash late on Sunday 22 Nov, 21:40."));
    const ok = await W.draft.polishDraft(W.wsA, cand);
    expect(ok.text).toContain("Fixed the login crash");
    expect(ok.runId).not.toBeNull();
    W.ai.setProviderOverride(provider("Fixed 47 crashes late on Sunday."));
    const bad = await W.draft.polishDraft(W.wsA, cand);
    expect(bad).toEqual({ text: "RULE TEXT", runId: null });
    W.ai.setProviderOverride({ ...provider("x"), generate: async () => { throw new Error("boom"); } });
    expect((await W.draft.polishDraft(W.wsA, cand)).text).toBe("RULE TEXT"); // never throws
    W.ai.setProviderOverride(undefined);
  });

  it("the nightly job runs the detectors and is queued once a day per org", async () => {
    const queued = W.runMod.scheduleRecognition(NOW);
    expect(queued).toHaveLength(2); // both orgs
    expect(W.runMod.scheduleRecognition(NOW)).toEqual([]);
    const job = await W.jobs.runOne({ now: () => NOW });
    expect(job?.status).toBe("done");
    expect(job?.result).toMatchObject({ created: 0 }); // everything already filed
  });
});
