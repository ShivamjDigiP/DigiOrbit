import { describe, expect, it, vi } from "vitest";
import { nc, npr } from "./helpers";

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {} }));
vi.setConfig({ testTimeout: 30_000 });

const NOW = Date.UTC(2026, 9, 26, 12);
const DAY = 86_400_000;

async function setup() {
  vi.resetModules();
  process.env.PLATFORM_DB = ":memory:";
  process.env.KV_BACKEND = "memory";
  delete (globalThis as any).__platformDb;
  const store = await import("../lib/integrations/store");
  store.ensureWorkspace("w1", "W");
  store.ensureWorkspace("w2", "Other");
  const sync = await import("../lib/integrations/sync");
  const { db } = await import("../lib/db");
  const dev = { provider: "clickup" as const, externalId: "1", name: "Dev One", email: "dev@x.com" };
  const gh = { provider: "github" as const, externalId: "dev-gh", login: "dev-gh", name: "Dev One", email: "dev@x.com" };
  const bde = { provider: "clickup" as const, externalId: "2", name: "Bea Dee", email: "bea@x.com" };
  const task = (assignee: typeof dev, id: string, createdAt: number, doneAt?: number, dueAt?: number) => ({ source: "clickup" as const, externalId: id, assignee, project: "P", title: `Task ${id}`, priority: "normal" as const, stage: doneAt ? ("done" as const) : ("doing" as const), status: doneAt ? "done" : "in progress", createdAt, doneAt, dueAt, url: `https://app.clickup.com/t/${id}`, updatedAt: createdAt });
  sync.saveBatch(
    "w1",
    {
      people: [dev, gh, bde],
      notes: [],
      tasks: [task(dev, "t1", NOW - 20 * DAY, NOW - 15 * DAY, NOW - 14 * DAY), task(dev, "t2", NOW - 10 * DAY, NOW - 5 * DAY, NOW - 8 * DAY), task(dev, "t3", NOW - 3 * DAY), task(bde, "b1", NOW - 6 * DAY, NOW - 2 * DAY)],
      commits: [nc({ repo: "o/r", sha: "c1", author: gh, at: NOW - 12 * DAY }), nc({ repo: "o/r", sha: "c2", author: gh, at: NOW - 2 * DAY })],
      prs: [npr({ repo: "o/r", number: 7, author: gh, title: "feat: thing", openedAt: NOW - 6 * DAY, mergedAt: NOW - 4 * DAY })],
    },
    NOW,
  );
  db().prepare("INSERT INTO integrations (id, workspace_id, provider, label, config_json, secret, status, last_sync_at, created_at) VALUES ('i1','w1','github','gh','{}','x','ok',?,?)").run(NOW - 1000, NOW);
  const id = (name: string) => (db().prepare("SELECT id FROM people WHERE workspace_id = 'w1' AND name = ?").get(name) as { id: string }).id;
  const ids = { dev: id("Dev One"), bde: id("Bea Dee") };
  db().prepare("UPDATE people SET role = 'developer' WHERE id = ?").run(ids.dev);
  db().prepare("UPDATE people SET role = 'bde' WHERE id = ?").run(ids.bde);
  const ctx = (personId: string | null, access: string[] = ["employee"], workspaceId = "w1") => ({ userId: "u", workspaceId, personId, access: access as any });
  const period = (days: number) => ({ now: NOW, days, scoreDays: days === 0 ? 3650 : days, from: null, to: null });
  return { db: db(), ids, ctx, period, facts: await import("../modules/signals/facts"), load: await import("../lib/analytics/load"), work: await import("../lib/analytics/personWork"), devMod: await import("../modules/signals/dev"), projects: await import("../lib/platform/projects") };
}

describe("getPersonFacts", () => {
  it("has the same counts as the person page, in the role template's order, with evidence and a sync stamp", async () => {
    const { ids, ctx, period, facts, load, work, devMod, projects } = await setup();
    const p = period(30);
    const f = facts.getPersonFacts(ctx(ids.dev), ids.dev, p);
    const ds = load.loadDataset("w1");
    const w = work.personWork(ds, ids.dev, projects.listProjectDefs("w1"), NOW, 30);
    const dv = devMod.devSignals(ds, ids.dev, NOW, 30, projects.listProjectDefs("w1"));
    const by = Object.fromEntries(f.facts.map((x) => [x.key, x]));
    expect(f.facts.map((x) => x.key)).toEqual(["tasks.finished", "tasks.on_time", "tasks.open", "code.commits", "code.prs_merged", "code.reviews", "wins.logged", "kudos.received"]);
    expect(by["tasks.finished"].value).toBe(w.tasks.finished);
    expect(by["tasks.finished"].value).toBe(2);
    expect(by["tasks.open"].value).toBe(w.tasks.open);
    expect(by["code.commits"].value).toBe(w.code.commits);
    expect(by["code.prs_merged"].value).toBe(w.code.prsMerged);
    expect(by["code.prs_merged"].value).toBe(dv.prsMerged.total);
    expect(by["tasks.on_time"].value).toBe(1); // t1 on time, t2 late
    expect(by["tasks.finished"].evidence.every((e) => e.url.startsWith("https://app.clickup.com/t/"))).toBe(true);
    expect(by["code.commits"].evidence[0].url).toContain("https://github.com/o/r/commit/");
    expect(by["code.prs_merged"].evidence[0].url).toBe("https://github.com/o/r/pull/7");
    expect(by["code.reviews"].value).toBeNull(); // reviews not synced yet: not collected, never 0
    expect(by["wins.logged"].value).toBe(0);
    expect(by["code.commits"].syncedAt).toBe(NOW - 1000);
    expect(f.syncedAt).toBe(NOW - 1000);
    for (const x of f.facts) expect(x.howCounted.length).toBeGreaterThan(10);
    expect(f.roleKey).toBe("developer");
    expect(f.logYourWinsHint).toBe(false);
  });

  it("uses the template's own signal names", async () => {
    const { ids, ctx, period, facts, db } = await setup();
    const { updateRoleTemplate } = await import("../modules/people/templates");
    updateRoleTemplate("w1", "developer", { signals: ["tasks.finished", "code.commits"], signalLabels: { "code.commits": "Commits pushed" } });
    const f = facts.getPersonFacts(ctx(ids.dev), ids.dev, period(30));
    expect(f.facts.map((x) => [x.key, x.label])).toEqual([["tasks.finished", "Tasks finished"], ["code.commits", "Commits pushed"]]);
    void db;
  });

  it("never omits thin-data roles and hints to log wins; wins and kudos count once their tables exist", async () => {
    const { ids, ctx, period, facts, db } = await setup();
    const f = facts.getPersonFacts(ctx(ids.bde), ids.bde, period(30));
    expect(f.roleKey).toBe("bde");
    expect(f.facts.map((x) => x.key)).toEqual(["meetings.client", "wins.logged", "kudos.received", "tasks.finished"]);
    expect(f.facts[0].value).toBeNull();
    expect(f.logYourWinsHint).toBe(true);
    expect(f.thinData).toBe(true);

    const win = (id: string, on: string, urls: string) => db.prepare("INSERT INTO wins (id, workspace_id, person_id, title, evidence_urls_json, occurred_on, created_at) VALUES (?, 'w1', ?, ?, ?, ?, ?)").run(id, ids.bde, id === "a" ? "Closed Acme" : "Too old", urls, on, NOW);
    win("a", new Date(NOW - 3 * DAY).toISOString().slice(0, 10), '["https://x.com/deal"]');
    win("b", "2020-01-01", "[]");
    const kudos = (id: string, vis: string, hidden: string | null) => db.prepare("INSERT INTO kudos (id, workspace_id, from_person_id, to_person_id, message, visibility, hidden_by, hidden_at, created_at) VALUES (?, 'w1', ?, ?, 'Great', ?, ?, ?, ?)").run(id, ids.dev, ids.bde, vis, hidden, hidden ? NOW : null, NOW - DAY);
    kudos("k1", "team", null);
    kudos("k2", "team", "hr"); // hidden: not counted
    kudos("k3", "private", null); // the manager sees it, so it counts
    const g = facts.getPersonFacts(ctx(ids.bde), ids.bde, period(30));
    const by = Object.fromEntries(g.facts.map((x) => [x.key, x]));
    expect(by["wins.logged"].value).toBe(1);
    expect(by["wins.logged"].evidence).toEqual([{ label: "Closed Acme", url: "https://x.com/deal" }]);
    expect(by["kudos.received"].value).toBe(2);
  });

  it("works before the wins and kudos tables exist: those facts are null, not 0", async () => {
    const { ids, ctx, period, facts, db } = await setup();
    db.exec("DROP TABLE wins; DROP TABLE kudos;");
    const f = facts.getPersonFacts(ctx(ids.dev), ids.dev, period(30));
    expect(f.facts.find((x) => x.key === "wins.logged")!.value).toBeNull();
    expect(f.facts.find((x) => x.key === "kudos.received")!.value).toBeNull();
  });

  it("enforces visibility: self yes, peer no (403), HR yes, other org no", async () => {
    const { ids, ctx, period, facts } = await setup();
    expect(facts.getPersonFacts(ctx(ids.dev), ids.dev, period(30)).personId).toBe(ids.dev);
    let err: any;
    try {
      facts.getPersonFacts(ctx(ids.bde), ids.dev, period(30));
    } catch (e) {
      err = e;
    }
    expect(err?.status).toBe(403);
    expect(facts.getPersonFacts(ctx(null, ["employee", "hr"]), ids.dev, period(30)).name).toBe("Dev One");
    expect(() => facts.getPersonFacts(ctx(null, ["employee", "hr"], "w2"), ids.dev, period(30))).toThrow();
  });

  it("carries no scores, rankings or lines of code", async () => {
    const { ids, ctx, period, facts } = await setup();
    const text = JSON.stringify(facts.getPersonFacts(ctx(ids.dev), ids.dev, period(0)));
    expect(text).not.toMatch(/score|rank|leaderboard|streak|additions|deletions|lines of code|"rate"/i);
  });
});
