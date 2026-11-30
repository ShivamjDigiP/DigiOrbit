// QA1: adversarial tests for the Stage 2 and 3 backend. Each "BUG:" test fails today and proves a real problem;
// the "guard:" tests pass and pin behaviour that must not regress.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DAY, NOW, world, type World } from "./kudos-world";

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {} }));
vi.setConfig({ testTimeout: 30_000 });

let W: World;
const c = (w: Parameters<World["ctx"]>[0]) => W.ctx(w) as any;

beforeEach(async () => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  process.env.AI_PROVIDER = "none";
  W = await world();
});
afterEach(() => vi.useRealTimers());

describe("BUG: unconfirmed highlights reach people who are not reviewer or HR audit (D11)", () => {
  it("leadership and admins (not HR) can read pending highlight text through /api/hr/stale", async () => {
    W.addHighlight({ id: "h_secret", person: "ella", status: "pending", createdAt: NOW - 20 * DAY, reviewer: "mike", text: "Quietly rescued the payments launch" });
    const r = await W.route("hr/stale");
    for (const who of ["lea", "ada"] as const) {
      const res = await W.call(r.GET, who);
      expect([who, res.text.includes("Quietly rescued the payments launch")]).toEqual([who, false]);
    }
  });
  it("leadership sees per-reviewer dismissed counts (dismissed is HR audit only)", async () => {
    W.addHighlight({ id: "h_d", person: "ella", status: "dismissed", createdAt: NOW - 20 * DAY, reviewedAt: NOW - 19 * DAY, reviewer: "mike" });
    const res = await W.call((await W.route("hr/reviewers")).GET, "lea");
    expect(res.status).toBe(403);
    expect(res.text).not.toContain("dismissed");
  });
});

describe("BUG: HR stale queue forgets highlights whose snooze has ended", () => {
  it("a highlight open for 20 days that was snoozed for a day is still stale", async () => {
    W.addHighlight({ id: "h_snz", person: "ella", status: "pending", createdAt: NOW - 20 * DAY, reviewer: "mike" });
    const { reviewHighlight } = await import("@/modules/recognition/highlights");
    reviewHighlight(c("mike"), "h_snz", { action: "snooze", days: 1 }, NOW - 18 * DAY);
    // /api/hr/stale only looks at status 'pending', and nothing ever flips an expired snooze back to pending
    expect(W.mods.hr.staleQueue(c("hana"), NOW).items.map((i) => i.highlightId)).toContain("h_snz");
  });
});

describe("BUG: stored digests keep showing a kudos a moderator hid", () => {
  it("manager Monday digest still carries the hidden message", async () => {
    const { digestsFor } = await import("@/modules/digests");
    const k = W.mods.kudos.sendKudos(c("dan"), { toPersonId: W.P.ella, message: "Hidden-later-praise" }, { now: NOW - 3 * DAY });
    const before = digestsFor(W.ws, W.P.mike, NOW);
    expect(JSON.stringify(before.manager)).toContain("Hidden-later-praise"); // control: it is there
    W.mods.kudos.hideKudos(c("hana"), k.kudos.id, "not appropriate", NOW + 1000);
    const after = digestsFor(W.ws, W.P.mike, NOW + 60_000);
    expect(JSON.stringify(after.manager)).not.toContain("Hidden-later-praise");
  });
  it("employee digest still carries the hidden message for up to an hour", async () => {
    const { digestsFor } = await import("@/modules/digests");
    const k = W.mods.kudos.sendKudos(c("dan"), { toPersonId: W.P.ella, message: "Hidden-later-praise" }, { now: NOW - 60_000 });
    expect(JSON.stringify(digestsFor(W.ws, W.P.ella, NOW).employee)).toContain("Hidden-later-praise");
    W.mods.kudos.hideKudos(c("hana"), k.kudos.id, "not appropriate", NOW + 1000);
    expect(JSON.stringify(digestsFor(W.ws, W.P.ella, NOW + 120_000).employee)).not.toContain("Hidden-later-praise");
  });
});

describe("BUG: private kudos leak through the facts evidence", () => {
  it("HR sees the first 80 characters of a private kudos (when it has a link) in /facts", async () => {
    W.mods.kudos.sendKudos(c("ella"), { toPersonId: W.P.pete, message: "Private words of thanks", visibility: "private", evidenceUrls: ["https://example.com/pr/1"] }, { now: NOW - DAY });
    const { getPersonFacts } = await import("@/modules/signals/facts");
    const { ALL_DAYS } = await import("@/lib/analytics/types");
    const f = getPersonFacts(c("hana"), W.P.pete, { now: NOW, days: 0, scoreDays: ALL_DAYS, from: null, to: NOW } as any);
    expect(JSON.stringify(f)).not.toContain("Private words of thanks");
  });
});

describe("BUG: privacy export hands back moderation internals", () => {
  it("download-my-data includes who hid a kudos and the moderator's reason", async () => {
    const k = W.mods.kudos.sendKudos(c("ella"), { toPersonId: W.P.pete, message: "Thanks" }, { now: NOW - DAY });
    W.mods.kudos.hideKudos(c("hana"), k.kudos.id, "INTERNAL moderator note", NOW);
    const { exportMyData } = await import("@/modules/privacy");
    for (const who of ["pete", "ella"] as const) {
      const out = JSON.stringify(exportMyData(c(who), NOW));
      expect([who, out.includes("INTERNAL moderator note")]).toEqual([who, false]);
    }
  });
});

describe("BUG: kudos feed paging drops rows that share a timestamp", () => {
  it("three kudos with the same created_at, page size 2: all three are reachable", async () => {
    for (const who of ["ella", "pete", "dan"] as const) W.mods.kudos.sendKudos(c(who), { toPersonId: W.P.zoe, message: `from ${who}` }, { now: NOW - DAY });
    const seen: string[] = [];
    let before: number | undefined;
    for (let i = 0; i < 5; i++) {
      const page = W.mods.kudos.listFeed(c("hana"), { limit: 2, before });
      seen.push(...page.items.map((x) => x.id));
      if (page.nextBefore === null) break;
      before = page.nextBefore;
    }
    expect(new Set(seen).size).toBe(3);
  });
});

describe("BUG: blind nominations are revealed through recognition coverage", () => {
  async function nominated() {
    const hana = c("hana");
    const cy = W.mods.cycles.createCycle(hana, { kind: "spotlight", title: "Nov" }, NOW - 2 * DAY);
    W.mods.cycles.nominate(c("mona"), cy.id, { nomineePersonId: W.P.pete, citation: "Great quarter" }, NOW - DAY);
    return cy;
  }
  it("HR coverage does not list the nomination (cycle still open)", async () => {
    await nominated();
    const row = W.mods.hr.coverage(c("hana"), NOW).people.find((p) => p.personId === W.P.pete)!;
    expect(row.lastSource).not.toBe("nomination");
  });
  it("the nominee's manager does not learn of it from the Monday digest", async () => {
    await nominated();
    const { buildManagerMonday } = await import("@/modules/digests");
    const d = buildManagerMonday(W.ws, W.P.mike, NOW)!;
    expect(d.notRecognisedIn30Days).toContain("Pete Peer");
  });
});

describe("BUG: grounding lets invented numbers through", () => {
  it("number words that are not in the facts", async () => {
    const { checkGrounding } = await import("@/modules/ai/grounding");
    const facts = { tasksFinished: 3 };
    for (const text of ["She finished a dozen tasks.", "That is twice as many tasks as usual.", "Hundreds of tasks were closed.", "He closed a couple of dozen tasks."]) expect([text, checkGrounding(text, facts).ok]).toEqual([text, false]);
  });
  it("non-ASCII digits", async () => {
    const { checkGrounding } = await import("@/modules/ai/grounding");
    expect(checkGrounding("Finished ٩٩ tasks.", { tasksFinished: 3 }).ok).toBe(false);
  });
  it("a number that only appears inside a title or id in the facts counts as a stat", async () => {
    const { checkGrounding } = await import("@/modules/ai/grounding");
    const facts = { pullRequestsReviewed: 3, work: ["acme/app#482: fix login"] };
    expect(checkGrounding("Reviewed 482 pull requests.", facts).ok).toBe(false);
  });
  it("a date-looking prefix hides the number after it", async () => {
    const { checkGrounding } = await import("@/modules/ai/grounding");
    expect(checkGrounding("Merged 3 pull requests, then Sep 40 more.", { merged: 3 }).ok).toBe(false);
  });
});

describe("guard: cross-org and permission bypass attempts", () => {
  it("another org cannot touch org A rows through any recognition, kudos or hr route", async () => {
    W.addHighlight({ id: "h_x", person: "ella", status: "confirmed", reviewedAt: NOW, reviewer: "mike" });
    W.addHighlight({ id: "h_p", person: "ella", status: "pending", reviewer: "mike" });
    W.addWin({ id: "w_x", person: "ella", occurredOn: "2026-11-01" });
    const k = W.mods.kudos.sendKudos(c("ella"), { toPersonId: W.P.pete, message: "Thanks" }, { now: NOW });
    const cy = W.mods.cycles.createCycle(c("hana"), { kind: "spotlight", title: "t" }, NOW);
    const hl = await W.route("recognition/highlights/[id]");
    expect((await W.call(hl.POST, "bob", { method: "POST", body: { action: "confirm" }, params: { id: "h_p" } })).status).toBe(404);
    const wn = await W.route("recognition/wins/[id]");
    expect((await W.call(wn.POST, "bob", { method: "POST", body: { action: "acknowledge" }, params: { id: "w_x" } })).status).toBe(404);
    const hide = await W.route("kudos/[id]/hide");
    expect((await W.call(hide.POST, "bob", { method: "POST", body: { reason: "nope nope" }, params: { id: k.kudos.id } })).status).toBe(404);
    const det = await W.route("kudos/cycles/[id]");
    expect((await W.call(det.GET, "bob", { params: { id: cy.id } })).status).toBe(404);
    const ap = await W.route("hr/appraisal/[personId]");
    expect((await W.call(ap.GET, "bob", { params: { personId: W.P.ella } })).status).toBe(403);
    const person = await W.route("recognition/person/[id]");
    expect((await W.call(person.GET, "bob", { params: { id: W.P.ella } })).status).toBe(403);
  });
  it("peers, outside managers and employees cannot read another person's recognition, facts or appraisal", async () => {
    W.addHighlight({ id: "h_c", person: "ella", status: "confirmed", reviewedAt: NOW, reviewer: "mike" });
    const person = await W.route("recognition/person/[id]");
    const ap = await W.route("hr/appraisal/[personId]");
    for (const who of ["pete", "dan", "zoe"] as const) {
      expect([who, (await W.call(person.GET, who, { params: { id: W.P.ella } })).status]).toEqual([who, 403]);
      expect([who, (await W.call(ap.GET, who, { params: { personId: W.P.ella } })).status]).toEqual([who, 403]);
    }
    const wins = await W.route("recognition/wins");
    expect((await W.call(wins.GET, "pete", { query: `personId=${W.P.ella}` })).status).toBe(403);
    expect((await W.call(wins.GET, "pete", { query: "personId=" })).status).toBeLessThan(500);
  });
  it("an unconfirmed or dismissed highlight never appears in the person endpoint, appraisal or the queue of a bystander", async () => {
    W.addHighlight({ id: "h_pend", person: "ella", status: "pending", text: "PENDING-TEXT", reviewer: "mike" });
    W.addHighlight({ id: "h_dis", person: "ella", status: "dismissed", text: "DISMISSED-TEXT", reviewer: "mike" });
    const person = await W.route("recognition/person/[id]");
    const ap = await W.route("hr/appraisal/[personId]");
    for (const who of ["ella", "mike", "mona", "hana", "lea", "ada"] as const) {
      for (const res of [await W.call(person.GET, who, { params: { id: W.P.ella } }), await W.call(ap.GET, who, { params: { personId: W.P.ella } })]) {
        expect([who, res.text.includes("PENDING-TEXT"), res.text.includes("DISMISSED-TEXT")]).toEqual([who, false, false]);
      }
    }
    const q = await W.route("recognition/queue");
    expect((await W.call(q.GET, "mona")).text).not.toContain("PENDING-TEXT");
    expect((await W.call(q.GET, "pete")).text).not.toContain("PENDING-TEXT");
  });
});

describe("guard: kudos limits", () => {
  it("hiding never refunds the sender's allowance; self-kudos and limits hold", async () => {
    const send = (to: "pete" | "dan" | "zoe" | "mike" | "mona" | "hana", n = 1) => W.mods.kudos.sendKudos(c("ella"), { toPersonId: W.P[to], message: `m${n}` }, { now: NOW });
    const first = send("pete", 1);
    send("pete", 2);
    expect(() => send("pete", 3)).toThrow(/same person/);
    W.mods.kudos.hideKudos(c("hana"), first.kudos.id, "reason", NOW);
    expect(() => send("pete", 4)).toThrow(/same person/);
    send("dan"); send("zoe"); send("mike");
    expect(() => send("mona")).toThrow(/this week/);
    expect(() => W.mods.kudos.sendKudos(c("ella"), { toPersonId: W.P.ella, message: "me" }, { now: NOW })).toThrow(/yourself/);
  });
  it("private kudos is invisible to HR, peers and the sender's manager, and a hidden one is gone from feeds", async () => {
    const k = W.mods.kudos.sendKudos(c("ella"), { toPersonId: W.P.pete, message: "PRIVATE-MSG", visibility: "private" }, { now: NOW });
    for (const who of ["hana", "lea", "ada", "dan", "zoe"] as const) expect(JSON.stringify(W.mods.kudos.listFeed(c(who), {}))).not.toContain("PRIVATE-MSG");
    expect(JSON.stringify(W.mods.kudos.listFeed(c("mike"), {}))).toContain("PRIVATE-MSG");
    const org = W.mods.kudos.sendKudos(c("dan"), { toPersonId: W.P.pete, message: "ORG-MSG" }, { now: NOW });
    W.mods.kudos.hideKudos(c("hana"), org.kudos.id, "reason", NOW);
    for (const who of ["pete", "mike", "zoe", "lea"] as const) expect(JSON.stringify(W.mods.kudos.listFeed(c(who), {}))).not.toContain("ORG-MSG");
    expect(k.kudos.visibility).toBe("private");
  });
});

describe("guard: wins need evidence and nominations stay blind", () => {
  it("a win with no evidence, someone else's task or a future date is refused", async () => {
    const { logWin } = await import("@/modules/recognition/wins");
    expect(() => logWin(c("ella"), { title: "Did a thing", occurredOn: "2026-11-01" } as any, NOW)).toThrow(/evidence/i);
    expect(() => logWin(c("ella"), { title: "Did a thing", occurredOn: "2026-11-01", evidenceUrls: ["javascript:alert(1)"] } as any, NOW)).toThrow();
    expect(() => logWin(c("ella"), { title: "Did a thing", occurredOn: "2026-11-01", evidenceRefs: [{ kind: "task", source: "clickup", externalId: "nope" }] } as any, NOW)).toThrow();
    expect(() => logWin(c("ella"), { title: "Did a thing", occurredOn: "2027-12-01", evidenceUrls: ["https://example.com/a"] } as any, NOW)).toThrow(/future/);
  });
  it("closed cycle: the panel sees no names, the nominee's page shows nothing, and a non-selected nominee keeps their entry once decided", async () => {
    const hana = c("hana");
    const cy = W.mods.cycles.createCycle(hana, { kind: "orbit", title: "Q4", panelPersonIds: [W.P.lea] }, NOW - 5 * DAY);
    const n = W.mods.cycles.nominate(c("mona"), cy.id, { nomineePersonId: W.P.pete, citation: "Solid year" }, NOW - 4 * DAY);
    W.mods.cycles.closeCycle(hana, cy.id, NOW - 3 * DAY);
    for (const who of ["lea", "hana"] as const) {
      const d = W.mods.cycles.cycleDetail(c(who), cy.id, NOW);
      expect(JSON.stringify(d.nominations)).not.toContain("Pete");
      expect(JSON.stringify(d.nominations)).not.toContain("Mona");
    }
    expect(W.mods.cycles.nominatedBy(c("pete"), W.P.pete)).toEqual([]);
    W.mods.cycles.shortlist(hana, cy.id, { nominationIds: [n.id], finalize: true }, NOW - 2 * DAY);
    W.mods.cycles.decide(hana, cy.id, [{ nominationId: n.id, outcome: "not_selected" }], NOW - DAY);
    const entries = W.mods.cycles.nominatedBy(c("pete"), W.P.pete);
    expect(entries.map((e) => e.nominatedByName)).toEqual(["Mona Skip"]);
  });
});

describe("guard: migrations", () => {
  it("ids are unique, ranges are respected and nothing shipped was renumbered", async () => {
    const { MIGRATIONS } = await import("@/lib/db/migrations");
    const ids = MIGRATIONS.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    const { AI_MIGRATIONS } = await import("@/modules/ai/migrations");
    const { RECOGNITION_MIGRATIONS } = await import("@/modules/recognition/migrations");
    const { KUDOS_MIGRATIONS } = await import("@/modules/kudos/migrations");
    expect(AI_MIGRATIONS.every((m) => m.id >= 700 && m.id <= 799)).toBe(true);
    expect(RECOGNITION_MIGRATIONS.every((m) => m.id >= 500 && m.id <= 599)).toBe(true);
    expect(KUDOS_MIGRATIONS.every((m) => m.id >= 600 && m.id <= 699)).toBe(true);
  });
});

describe("guard: bad input never becomes a 500", () => {
  it("odd bodies and query strings", async () => {
    const send = await W.route("kudos");
    const feed = await W.route("kudos/feed");
    const ap = await W.route("hr/appraisal/[personId]");
    const cyc = await W.route("kudos/cycles");
    const wins = await W.route("recognition/wins");
    const run = await W.route("recognition/run");
    const odd = [null, "x", 5, [], {}, { toPersonId: 5, message: {} }, { toPersonId: W.P.pete, message: "hi", visibility: ["org"], valueTag: 7 }, { toPersonId: W.P.pete, message: "hi", evidenceUrls: "x" }];
    for (const body of odd) expect((await W.call(send.POST, "ella", { method: "POST", body })).status, JSON.stringify(body)).toBeLessThan(500);
    for (const q of ["before=abc&limit=-3", "scope=%00", "limit=1e400"]) expect((await W.call(feed.GET, "ella", { query: q })).status).toBeLessThan(500);
    for (const q of ["from=garbage&to=2026-99-99", "from=1e999", "format=csv&from=-5"]) expect((await W.call(ap.GET, "hana", { params: { personId: W.P.ella }, query: q })).status).toBeLessThan(500);
    for (const body of [{ kind: "orbit", title: "x", closesAt: {} }, { kind: "orbit", title: "x", maxPerNominator: [] }, { kind: "orbit", title: "x", panelPersonIds: "no" }, { kind: ["orbit"], title: "x" }]) expect((await W.call(cyc.POST, "hana", { method: "POST", body })).status).toBeLessThan(500);
    expect((await W.call(wins.POST, "ella", { method: "POST", body: { title: "t", occurredOn: "2026-11-01", evidenceRefs: [null] } })).status).toBeLessThan(500);
    expect((await W.call(run.POST, "mike", { method: "POST", body: { days: -1 } })).status).toBeLessThan(500);
  });
});
