import { beforeEach, describe, expect, it, vi } from "vitest";
import { devSignals } from "../modules/signals/dev";
import { projectReport, type ProjectDef } from "../lib/analytics/projects";
import type { Dataset, PrRec, ReviewRec } from "../lib/analytics/types";
import { JUDGING } from "./judging";

const NOW = Date.UTC(2026, 9, 26, 12);
const DAY = 86_400_000;
const HOUR = 3_600_000;
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
const when = (daysAgo: number) => new Date(NOW - daysAgo * DAY).toISOString();

async function fresh() {
  vi.resetModules();
  process.env.PLATFORM_DB = ":memory:";
  delete (globalThis as any).__platformDb;
  delete process.env.AUTH_SECRET;
  const store = await import("../lib/integrations/store");
  store.ensureWorkspace();
  return { sync: await import("../lib/integrations/sync"), load: await import("../lib/analytics/load"), identity: await import("../lib/integrations/identity"), db: (await import("../lib/db")).db };
}

beforeEach(() => vi.restoreAllMocks());

// ---- adapter ------------------------------------------------------------------------------------------------------
describe("GitHub adapter: reviews", () => {
  const gpr = (n: number, reviews: any) => ({
    number: n, title: `feat: PR ${n}`, body: "", state: "MERGED", createdAt: when(3), updatedAt: when(1), mergedAt: when(1), baseRefName: "develop", headRefName: "feat/x",
    changedFiles: 2, additions: 1, deletions: 1, labels: { nodes: [] }, author: { login: "aria", name: "Aria Shah" }, reviews, commits: { totalCount: 0, nodes: [] },
  });

  it("reads who reviewed each pull request, skips bots and drafts, and says when reviews were cut off", async () => {
    const { githubAdapter } = await import("../lib/integrations/github");
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
      const { query } = JSON.parse(String(init!.body));
      if (String(query).includes("pullRequests")) {
        return json({ data: { repository: { defaultBranchRef: { name: "main" }, pullRequests: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [
          gpr(1, { totalCount: 4, nodes: [
            { id: "R1", state: "CHANGES_REQUESTED", submittedAt: when(2.5), author: { login: "ben", name: "Ben Carter" } },
            { id: "R2", state: "APPROVED", submittedAt: when(2), author: { login: "ben", name: "Ben Carter" } },
            { id: "R3", state: "COMMENTED", submittedAt: when(2), author: { login: "renovate[bot]" } },
            { id: "R4", state: "PENDING", submittedAt: null, author: { login: "cara" } },
          ] }),
          gpr(2, { totalCount: 60, nodes: [{ id: "R5", state: "APPROVED", submittedAt: when(1.5), author: { login: "cara" } }] }),
        ] } } } });
      }
      return json({ data: { repository: { ref: { target: { history: { pageInfo: { hasNextPage: false }, nodes: [] } } } } } });
    });
    const b = await githubAdapter.sync({ repos: ["acme/app"] }, "tok", { since: NOW - 30 * DAY, now: NOW });
    expect(b.reviews!.map((r) => [r.externalId, r.prNumber, r.reviewer.login, r.state])).toEqual([
      ["R1", 1, "ben", "changes_requested"],
      ["R2", 1, "ben", "approved"],
      ["R5", 2, "cara", "approved"],
    ]);
    expect(b.reviews![0].submittedAt).toBe(NOW - 2.5 * DAY);
    expect(b.people.map((p) => p.login).sort()).toEqual(["aria", "ben", "cara"]); // reviewers are people the engine can link
    expect(b.prs.find((p) => p.number === 1)).toMatchObject({ reviewRounds: 1, approvals: 1, reviewed: true });
    expect(b.partial.join(" ")).toMatch(/#2: 60 reviews; only the first 1 were read/);
    expect(b.partial.join(" ")).not.toMatch(/#1:/); // 4 reviews, all read
  });

  it("keeps working when GitHub returns reviews without ids or authors", async () => {
    const { toReviews } = await import("../lib/integrations/github");
    const r = toReviews("acme/app", 9, [{ state: "APPROVED", submittedAt: when(1), author: { login: "ben" } }, { state: "APPROVED", submittedAt: when(1), author: null }]);
    expect(r).toHaveLength(1);
    expect(r[0].externalId).toBe(`acme/app#9:ben:${NOW - DAY}`);
  });
});

// ---- storage ------------------------------------------------------------------------------------------------------
describe("saving reviews", () => {
  it("stores reviews once, links them to people, and marks reviews of one's own pull request", async () => {
    const { sync, load, identity, db } = await fresh();
    const cu = (id: string, name: string) => ({ provider: "clickup" as const, externalId: id, name });
    const gh = (login: string) => ({ provider: "github" as const, externalId: login, login });
    sync.saveBatch("ws_default", { people: [cu("1", "Aria Shah"), cu("2", "Ben Carter")], tasks: [], commits: [], prs: [], notes: [], partial: [] }, NOW);
    const pr = (number: number, author: string) => ({ repo: "acme/app", number, author: gh(author), title: `feat: ${number}`, state: "merged" as const, baseBranch: "develop", headBranch: "feat/x", labels: [], openedAt: NOW - 3 * DAY, mergedAt: NOW - DAY, commitCount: 1, reviewRounds: 0, approvals: 1, reviewed: true, changelogItems: 0, additions: 0, deletions: 0 });
    const rv = (id: string, prNumber: number, login: string) => ({ repo: "acme/app", prNumber, externalId: id, reviewer: gh(login), state: "approved" as const, submittedAt: NOW - 2 * DAY });
    const batch = { people: [], tasks: [], commits: [], prs: [pr(1, "aria"), pr(2, "ben"), pr(3, "stranger")], reviews: [rv("R1", 1, "ben"), rv("R2", 2, "ben"), rv("R3", 3, "ben")], notes: [], partial: [] };
    const counts = sync.saveBatch("ws_default", batch, NOW);
    sync.saveBatch("ws_default", batch, NOW + 1000); // idempotent
    expect(counts.reviews).toBe(3);
    expect((db().prepare("SELECT count(*) c FROM pr_reviews").get() as any).c).toBe(3);

    const people = db().prepare("SELECT id, name FROM people").all() as { id: string; name: string }[];
    const idOf = (name: string) => people.find((p) => p.name === name)!.id;
    const ident = (login: string) => (db().prepare("SELECT id FROM identities WHERE provider = 'github' AND external_id = ?").get(login) as any).id;
    identity.linkIdentity("ws_default", ident("aria"), idOf("Aria Shah"));
    identity.linkIdentity("ws_default", ident("ben"), idOf("Ben Carter"));

    const ds = load.loadDataset("ws_default");
    const byPr = Object.fromEntries(ds.reviews!.map((r) => [r.prNumber, r]));
    expect(ds.reviews).toHaveLength(3);
    expect(byPr[1]).toMatchObject({ personId: idOf("Ben Carter"), ownPr: false, prAuthorId: idOf("Aria Shah"), prOpenedAt: NOW - 3 * DAY, prTitle: "feat: 1", state: "approved" });
    expect(byPr[2].ownPr).toBe(true);
    expect(byPr[3]).toMatchObject({ ownPr: false, prAuthorId: "github:stranger" }); // an unmatched author still counts as someone helped
    expect(devSignals(ds, idOf("Ben Carter"), NOW, 30).reviewsGiven).toMatchObject({ reviews: 2, authorsHelped: 2 });
  });

  it("drops reviews of repositories that are no longer connected", async () => {
    const { sync, db } = await fresh();
    const gh = { provider: "github" as const, externalId: "ben", login: "ben" };
    sync.saveBatch("ws_default", { people: [], tasks: [], commits: [], prs: [], reviews: [{ repo: "org/gone", prNumber: 1, externalId: "R", reviewer: gh, state: "approved", submittedAt: NOW }], notes: [], partial: [] }, NOW);
    db().prepare("INSERT INTO integrations (id, workspace_id, provider, label, config_json, secret, status, created_at) VALUES ('i1', 'ws_default', 'github', 'GH', '{}', 'x', 'ok', 0)").run();
    sync.pruneUncoveredRepos("ws_default", "i1", ["org/kept"]);
    expect((db().prepare("SELECT count(*) c FROM pr_reviews").get() as any).c).toBe(0);
  });
});

// ---- the facts ----------------------------------------------------------------------------------------------------
const pr = (o: Partial<PrRec> & Pick<PrRec, "number">): PrRec => ({
  personId: "a", repo: "acme/app", title: `PR ${o.number}`, state: "merged", openedAt: NOW - 5 * DAY, mergedAt: NOW - 2 * DAY, kind: "feature", scope: "small",
  commitCount: 1, reviewRounds: 0, approvals: 1, reviewed: true, promotion: false, ...o,
});
const review = (o: Partial<ReviewRec> & Pick<ReviewRec, "prNumber">): ReviewRec => ({
  personId: "a", repo: "acme/api", state: "approved", submittedAt: NOW - DAY, ownPr: false, prAuthorId: "b", prOpenedAt: NOW - DAY - 4 * HOUR, prTitle: `Their PR ${o.prNumber}`, ...o,
});

describe("devSignals", () => {
  const ds: Dataset = {
    people: [{ id: "a", name: "Aria", level: "mid", startDate: NOW - 200 * DAY }, { id: "b", name: "Ben", level: "mid", startDate: NOW - 200 * DAY }],
    tasks: [],
    commits: [
      { personId: "a", repo: "acme/app", sha: "c1", at: NOW - 3 * DAY, message: "feat: thing", kind: "feature", trivial: false, vague: false, prNumber: 1 },
      { personId: "a", repo: "acme/app", sha: "c2", at: NOW - 3 * DAY, message: "Revert \"feat: thing\"", kind: "revert", trivial: false, vague: false },
      { personId: "a", repo: "acme/app", sha: "c3", at: NOW - 3 * DAY, message: "hotfix: config", kind: "fix", trivial: false, vague: false },
    ],
    prs: [
      pr({ number: 1, kind: "feature", scope: "large", taskRef: "abc123def", openedAt: NOW - 3 * DAY, mergedAt: NOW - 2 * DAY }),
      pr({ number: 2, kind: "fix", scope: "medium", reviewRounds: 2, title: "hotfix: crash", openedAt: NOW - 4 * DAY, mergedAt: NOW - 2 * DAY }),
      pr({ number: 3, kind: "chore", scope: "bulk", reviewed: false, approvals: 0 }),
      pr({ number: 4, kind: "revert", title: "Revert login" }),
      pr({ number: 5, kind: "merge", promotion: true, title: "develop -> main", headBranch: "develop" }),
      pr({ number: 6, state: "open", mergedAt: undefined }),
      pr({ number: 7, mergedAt: NOW - 60 * DAY, openedAt: NOW - 61 * DAY }), // outside the period
      pr({ number: 8, personId: "b", repo: "acme/api" }),
    ],
    reviews: [
      review({ prNumber: 10, state: "changes_requested", submittedAt: NOW - 2 * DAY, prOpenedAt: NOW - 2 * DAY - 2 * HOUR }),
      review({ prNumber: 10, state: "approved", submittedAt: NOW - DAY, prOpenedAt: NOW - 2 * DAY - 2 * HOUR }),
      review({ prNumber: 11, prAuthorId: "c", submittedAt: NOW - DAY, prOpenedAt: NOW - DAY - 6 * HOUR }),
      review({ prNumber: 12, repo: "acme/app", state: "commented", prAuthorId: "b", submittedAt: NOW - DAY, prOpenedAt: NOW - DAY - 10 * HOUR }),
      review({ prNumber: 4, repo: "acme/app", ownPr: true, prAuthorId: "a" }), // their own PR: not a review given
      review({ prNumber: 13, submittedAt: NOW - 90 * DAY, prOpenedAt: NOW - 91 * DAY }), // outside the period
      review({ prNumber: 14, personId: "b" }), // someone else's review
    ],
  };
  const projects: ProjectDef[] = [
    { id: "p1", name: "App", repos: [{ repo: "acme/app", layer: "frontend", part: null }], taskLists: [] },
    { id: "p2", name: "Api", repos: [{ repo: "acme/api", layer: "backend", part: null }], taskLists: [] },
  ];
  const s = devSignals(ds, "a", NOW, 30, projects);

  it("splits merged pull requests by what they were and how far they reached", () => {
    expect(s.prsMerged.total).toBe(4); // 1-4: not the open one, not the promotion, not the old one, not Ben's
    expect(s.prsMerged.byKind).toEqual({ feature: 1, fix: 1, refactor: 0, test: 0, docs: 0, chore: 1, other: 1 });
    expect(s.prsMerged.bySize).toEqual({ small: 1, medium: 1, large: 1, bulk: 1 });
    expect(s.prsMerged.evidence.map((e) => e.url)).toContain("https://github.com/acme/app/pull/1");
  });

  it("counts reviews given on other people's pull requests, who was helped, and where", () => {
    expect(s.reviewsGiven).toMatchObject({ reviews: 4, prsReviewed: 3, approvals: 2, changesRequested: 1, comments: 1, authorsHelped: 2, repositories: 2, crossTeamReviews: 3 });
    expect(s.reviewsGiven!.evidence.find((e) => e.number === 12)!.crossTeam).toBe(false); // acme/app is their own project
    expect(s.reviewsGiven!.evidence.find((e) => e.number === 11)).toMatchObject({ crossTeam: true, url: "https://github.com/acme/api/pull/11", title: "Their PR 11" });
  });

  it("measures how quickly they first review a pull request", () => {
    // first reviews: #10 after 2h, #11 after 6h, #12 after 10h
    expect(s.responsiveness).toEqual({ medianHoursToFirstReview: 6, prsMeasured: 3 });
  });

  it("describes how their own pull requests went", () => {
    expect(s.ownPrs).toMatchObject({ merged: 4, firstPass: 2, mergedWithoutReview: 1, linkedToTask: 1 });
    expect(s.ownPrs.medianHoursToMerge).toBe(60); // 24, 48, 72, 72 hours
  });

  it("counts release merges, reverts and hotfixes", () => {
    expect(s.releases).toMatchObject({ promotionMerges: 1, reverts: 2, hotfixes: 2 });
    expect(s.releases.evidence.map((e) => e.url)).toEqual(expect.arrayContaining(["https://github.com/acme/app/pull/5", "https://github.com/acme/app/commit/c2", "https://github.com/acme/app/commit/c3"]));
  });

  it("is facts only: no score, rank or comparison, and no lines of code", () => {
    const keys = JSON.stringify(s).match(/"[A-Za-z]+":/g)!.join(" ");
    expect(keys).not.toMatch(JUDGING);
    expect(keys).not.toMatch(/share|percent|additions|deletions|lines/i);
  });

  it("says when cross-team cannot be told, and works with no projects set up", () => {
    const loner = devSignals({ ...ds, commits: [], prs: [] }, "a", NOW, 30);
    expect(loner.reviewsGiven!.crossTeamReviews).toBeNull();
    expect(loner.reviewsGiven!.evidence.every((e) => e.crossTeam === null)).toBe(true);
    const noProjects = devSignals(ds, "a", NOW, 30);
    expect(noProjects.reviewsGiven!.crossTeamReviews).toBe(3); // falls back to repositories: acme/api is not theirs
    expect(devSignals(ds, "nobody", NOW, 30).hasGitHubData).toBe(false);
  });
});

describe("project report", () => {
  it("never gives a person a share of the project's commits", () => {
    const r = projectReport({ people: [{ id: "a", name: "Aria", level: "mid", startDate: 0 }], tasks: [], commits: [{ personId: "a", repo: "acme/app", sha: "x", at: NOW - DAY, message: "feat: x", kind: "feature", trivial: false, vague: false }], prs: [] }, { id: "p", name: "P", repos: [{ repo: "acme/app", layer: "frontend", part: null }], taskLists: [] }, NOW, 30);
    expect(r.people[0]).not.toHaveProperty("shareOfCommits");
  });
});

// ---- reviews not read yet -------------------------------------------------------------------------------------------
describe("review facts before reviews are synced", () => {
  const base: Dataset = {
    people: [{ id: "a", name: "Aria", level: "mid", startDate: 0 }],
    tasks: [],
    commits: [{ personId: "a", repo: "acme/app", sha: "c1", at: NOW - DAY, message: "feat: x", kind: "feature", trivial: false, vague: false }],
    prs: [],
    reviews: [],
  };

  it("are unknown (null), never 0, until reviews have been read", () => {
    const s = devSignals({ ...base, reviewsSince: null }, "a", NOW, 30);
    expect(s.hasGitHubData).toBe(true);
    expect(s.reviewsGiven).toBeNull();
    expect(s.responsiveness).toBeNull();
    expect(s.reviewsReadFrom).toBeNull();
  });

  it("say when reviews were read from only part of the period", () => {
    const s = devSignals({ ...base, reviewsSince: NOW - 10 * DAY }, "a", NOW, 30);
    expect(s.reviewsGiven).toMatchObject({ reviews: 0 });
    expect(s.reviewsReadFrom).toBe(NOW - 10 * DAY);
    expect(devSignals({ ...base, reviewsSince: NOW - 100 * DAY }, "a", NOW, 30).reviewsReadFrom).toBe(NOW - 30 * DAY);
  });

  it("the chat tool says reviews are not synced instead of giving numbers", async () => {
    const { devSignalsForChat } = await import("../lib/analytics/cxoTools");
    const c = devSignalsForChat(devSignals({ ...base, reviewsSince: null }, "a", NOW, 30));
    expect(c.reviewsGiven).toBeNull();
    expect(c.reviewsNote).toMatch(/not synced yet/);
  });

  it("a GitHub integration synced before reviews existed reads the first-sync window once, then is marked", async () => {
    const { sync, load, db } = await fresh();
    const store = await import("../lib/integrations/store");
    const id = store.saveIntegration({ workspaceId: "ws_default", provider: "github", label: "GH", config: { repos: ["acme/app"] }, secret: "ghp_xxxxxxxx" });
    db().prepare("UPDATE integrations SET last_sync_at = ? WHERE id = ?").run(NOW - DAY, id);
    expect(load.loadDataset("ws_default").reviewsSince).toBeNull();
    const spy = vi.spyOn(sync.ADAPTERS.github, "sync").mockResolvedValue({ people: [], tasks: [], commits: [], prs: [], reviews: [], notes: [], partial: [] });
    await sync.syncIntegration("ws_default", id, { now: NOW });
    const firstSince = NOW - sync.FIRST_SYNC_DAYS * DAY;
    expect(spy.mock.calls[0][2].since).toBe(firstSince);
    expect(load.loadDataset("ws_default").reviewsSince).toBe(firstSince);
    await sync.syncIntegration("ws_default", id, { now: NOW + DAY });
    expect(spy.mock.calls[1][2].since).toBe(NOW - 2 * DAY); // back to incremental: last sync minus the overlap
    expect(load.loadDataset("ws_default").reviewsSince).toBe(firstSince);
    spy.mockRestore();
  });
});

describe("GitHub adapter: what counts as reviewed", () => {
  it("a pull request reviewed only by a bot or by its own author is merged without review", async () => {
    const { githubAdapter } = await import("../lib/integrations/github");
    const gpr = (n: number, nodes: any[]) => ({
      number: n, title: `feat: PR ${n}`, body: "", state: "MERGED", createdAt: when(3), updatedAt: when(1), mergedAt: when(1), baseRefName: "develop", headRefName: "feat/x",
      changedFiles: 2, additions: 1, deletions: 1, labels: { nodes: [] }, author: { login: "aria" }, reviews: { totalCount: nodes.length, nodes }, commits: { totalCount: 0, nodes: [] },
    });
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
      const { query } = JSON.parse(String(init!.body));
      if (String(query).includes("pullRequests"))
        return json({ data: { repository: { defaultBranchRef: { name: "main" }, pullRequests: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [
          gpr(1, [{ id: "B", state: "CHANGES_REQUESTED", submittedAt: when(2), author: { login: "coderabbitai[bot]" } }]),
          gpr(2, [{ id: "S", state: "COMMENTED", submittedAt: when(2), author: { login: "aria" } }]),
          gpr(3, [{ id: "H", state: "APPROVED", submittedAt: when(2), author: { login: "ben" } }]),
        ] } } } });
      return json({ data: { repository: { ref: { target: { history: { pageInfo: { hasNextPage: false }, nodes: [] } } } } } });
    });
    const b = await githubAdapter.sync({ repos: ["acme/app"] }, "tok", { since: NOW - 30 * DAY, now: NOW });
    const byNum = Object.fromEntries(b.prs.map((p) => [p.number, p]));
    expect(byNum[1]).toMatchObject({ reviewed: false, reviewRounds: 0 });
    expect(byNum[2]).toMatchObject({ reviewed: false });
    expect(byNum[3]).toMatchObject({ reviewed: true, approvals: 1 });
  });
});
