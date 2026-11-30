import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DAY, NOW, world, type Who, type World } from "./kudos-world";

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {} }));
vi.setConfig({ testTimeout: 30_000 });

let W: World;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

beforeEach(async () => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  W = await world();
  // recognition: Ella a confirmed highlight 10 days ago; Pete kudos 5 days ago; Dan an acknowledged win 40 days ago; Mona one 75 days ago
  W.addHighlight({ id: "h_ella_ok", person: "ella", status: "confirmed", text: "Fixed the outage", createdAt: NOW - 12 * DAY, reviewedAt: NOW - 10 * DAY, reviewer: "mike" });
  W.mods.kudos.sendKudos(W.ctx("ella") as any, { toPersonId: W.P.pete, message: "Thanks for the review" }, { now: NOW - 5 * DAY });
  W.addWin({ id: "w_dan", person: "dan", occurredOn: iso(NOW - 40 * DAY), status: "acknowledged" });
  W.addWin({ id: "w_mona", person: "mona", occurredOn: iso(NOW - 75 * DAY), status: "acknowledged" });
  W.addWin({ id: "w_pete_logged", person: "pete", occurredOn: iso(NOW - 2 * DAY), status: "logged" }); // logged is not yet recognition
  W.addWork("dan", { tasksDone: [NOW - 3 * DAY] });
  // reviewing: Mike has one 3-day-old and Mona two that are 15 and 20 days old, all pending; plus a dismissed one and an old confirmed one
  W.addHighlight({ id: "h_mike_new", person: "mike", status: "pending", createdAt: NOW - 3 * DAY, reviewer: "mona" });
  W.addHighlight({ id: "h_old20", person: "ella", status: "pending", createdAt: NOW - 20 * DAY, reviewer: "mike", text: "Reviewed other teams' code" });
  W.addHighlight({ id: "h_old15", person: "pete", status: "pending", createdAt: NOW - 15 * DAY, reviewer: "mona" });
  W.addHighlight({ id: "h_dismissed", person: "dan", status: "dismissed", createdAt: NOW - 30 * DAY, reviewedAt: NOW - 29 * DAY, reviewer: "mona" });
});
afterEach(() => vi.useRealTimers());

const c = (who: Who) => W.ctx(who) as any;

describe("access: coverage is for HR, leadership and admins; stale and reviewers are HR only (D11)", () => {
  for (const path of ["hr/coverage", "hr/stale", "hr/reviewers"]) {
    it(path, async () => {
      const r = await W.route(path);
      const all = path === "hr/coverage";
      for (const who of ["hana", "lea", "ada"] as Who[]) expect([path, who, (await W.call(r.GET, who)).status]).toEqual([path, who, who === "hana" || all ? 200 : 403]);
      for (const who of ["mike", "mona", "ella", "pete", "zoe"] as Who[]) expect([path, who, (await W.call(r.GET, who)).status]).toEqual([path, who, 403]);
    });
  }
  it("another org's admin only ever sees their own org", async () => {
    const cov = await W.call((await W.route("hr/coverage")).GET, "bob");
    expect(cov.status).toBe(200);
    expect(cov.json.people.map((p: any) => p.name)).toEqual(["Bob Otherorg"]);
    expect((await W.call((await W.route("hr/stale")).GET, "bob")).status).toBe(403);
    expect((await W.call((await W.route("hr/reviewers")).GET, "bob")).status).toBe(403);
  });
});

describe("coverage", () => {
  it("lists EVERY active person, A to Z, and never anyone else", () => {
    const cov = W.mods.hr.coverage(c("hana"), NOW);
    const names = cov.people.map((p) => p.name);
    expect(names).toEqual(["Ada Admin", "Dan Elsewhere", "Ella Self", "Hana Hr", "Lea Lead", "Mike Direct", "Mona Skip", "Pete Peer", "Zoe Outside"]);
    expect(names).not.toContain("Ian Inactive");
    expect(names).not.toContain("Bob Otherorg");
    expect(cov.summary.activePeople).toBe(9);
    expect(cov.recognitionAvailable).toBe(true);
  });

  it("last recognition date and source come from confirmed highlights, acknowledged wins and kudos only", () => {
    const by = Object.fromEntries(W.mods.hr.coverage(c("hana"), NOW).people.map((p) => [p.name, p]));
    expect(by["Ella Self"]).toMatchObject({ lastRecognisedAt: NOW - 10 * DAY, lastSource: "highlight", nothingIn: null, reason: null });
    expect(by["Pete Peer"]).toMatchObject({ lastRecognisedAt: NOW - 5 * DAY, lastSource: "kudos", nothingIn: null }); // the logged win does not count, the kudos does
    expect(by["Dan Elsewhere"]).toMatchObject({ lastSource: "win", nothingIn: 30 });
    expect(by["Mona Skip"]).toMatchObject({ lastSource: "win", nothingIn: 60 });
    expect(by["Mike Direct"]).toMatchObject({ lastRecognisedAt: null, lastSource: null, nothingIn: 90 }); // a pending highlight is not recognition
    expect(by["Zoe Outside"]).toMatchObject({ lastRecognisedAt: null, nothingIn: 90 });
    expect(by["Dan Elsewhere"].lastRecognisedAt).toBe(Date.parse(iso(NOW - 40 * DAY)));
  });

  it("explains each gap with a neutral reason", () => {
    const by = Object.fromEntries(W.mods.hr.coverage(c("hana"), NOW).people.map((p) => [p.name, p]));
    expect(by["Mike Direct"].reason).toMatchObject({ code: "review_waiting" });
    expect(by["Zoe Outside"].reason).toMatchObject({ code: "thin_data_role" }); // BDE
    expect(by["Hana Hr"].reason).toMatchObject({ code: "thin_data_role" });
    expect(by["Dan Elsewhere"].reason).toMatchObject({ code: "nothing_confirmed_yet" }); // has work data, nothing confirmed in 30 days
    expect(by["Mona Skip"].reason).toMatchObject({ code: "thin_data_role" });
    // a developer with no linked accounts: "no data"
    W.db().prepare("UPDATE people SET role = 'developer' WHERE id = ?").run(W.P.zoe);
    expect(W.mods.hr.coverage(c("hana"), NOW).people.find((p) => p.name === "Zoe Outside")!.reason).toMatchObject({ code: "no_data" });
    // reasons are plain, neutral words
    for (const p of W.mods.hr.coverage(c("hana"), NOW).people) if (p.reason) expect(p.reason.text).not.toMatch(/\b(low|poor|bad|worst|lazy|underperform)/i);
  });

  it("summary counts people per window; the list never changes order with the data", () => {
    const cov = W.mods.hr.coverage(c("lea"), NOW);
    expect(cov.summary.activePeople).toBe(9);
    expect(cov.summary.nothingIn30).toBe(7); // everyone except Ella and Pete
    expect(cov.summary.nothingIn60).toBe(6); // Dan has something within 60 days
    expect(cov.summary.nothingIn90).toBe(5); // Mona has something within 90 days
    const before = cov.people.map((p) => p.personId);
    W.addHighlight({ id: "h_zoe", person: "zoe", status: "confirmed", createdAt: NOW - DAY, reviewedAt: NOW - DAY, reviewer: "mike" });
    expect(W.mods.hr.coverage(c("lea"), NOW).people.map((p) => p.personId)).toEqual(before);
  });

  it("degrades gracefully when the recognition tables are missing", () => {
    W.db().exec("DROP TABLE highlights; DROP TABLE wins;");
    const cov = W.mods.hr.coverage(c("hana"), NOW);
    expect(cov.people).toHaveLength(9);
    expect(cov.recognitionAvailable).toBe(false);
    expect(W.mods.hr.staleQueue(c("hana"), NOW)).toMatchObject({ items: [], recognitionAvailable: false });
    expect(W.mods.hr.reviewerSpread(c("hana"), NOW)).toMatchObject({ reviewers: [], recognitionAvailable: false });
  });
});

describe("stale queue", () => {
  it("lists pending highlights older than 14 days, oldest first, with the reviewer; nothing else", () => {
    const s = W.mods.hr.staleQueue(c("hana"), NOW);
    expect(s.thresholdDays).toBe(14);
    expect(s.items.map((i) => [i.highlightId, i.personName, i.reviewerName, i.ageDays])).toEqual([
      ["h_old20", "Ella Self", "Mike Direct", 20],
      ["h_old15", "Pete Peer", "Mona Skip", 15],
    ]);
    expect(s.items.map((i) => i.highlightId)).not.toContain("h_dismissed");
    expect(s.items.map((i) => i.highlightId)).not.toContain("h_mike_new");
  });
  it("a highlight that is exactly 14 days old is stale, one that is 13 days old is not", () => {
    W.addHighlight({ id: "h_14", person: "dan", status: "pending", createdAt: NOW - 14 * DAY, reviewer: "mike" });
    W.addHighlight({ id: "h_13", person: "zoe", status: "pending", createdAt: NOW - 13 * DAY, reviewer: "mike" });
    const ids = W.mods.hr.staleQueue(c("hana"), NOW).items.map((i) => i.highlightId);
    expect(ids).toContain("h_14");
    expect(ids).not.toContain("h_13");
  });
});

describe("reviewer spread", () => {
  it("counts pending and decided per reviewer, A to Z, and includes managers with nothing yet", () => {
    const r = W.mods.hr.reviewerSpread(c("hana"), NOW);
    expect(r.reviewers.map((x) => [x.name, x.pending, x.confirmed, x.dismissed, x.decided])).toEqual([
      ["Mike Direct", 1, 1, 0, 1],
      ["Mona Skip", 2, 0, 1, 1],
    ]);
    expect(r.reviewers.map((x) => x.name)).toEqual([...r.reviewers.map((x) => x.name)].sort());
  });
});
