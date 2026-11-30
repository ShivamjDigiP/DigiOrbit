import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DAY, world, type Who, type World } from "./kudos-world";

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {} }));
vi.setConfig({ testTimeout: 30_000 });

// Week of Mon 30 Nov 2026. "Your week" is built on Friday 4 Dec at 16:00 UTC; the manager digest on Monday 7 Dec at 10:00 UTC.
const MON = Date.UTC(2026, 10, 30);
const FRI = Date.UTC(2026, 11, 4, 16);
const NEXT_MON = Date.UTC(2026, 11, 7, 10);

let W: World;
let digests: typeof import("@/modules/digests");

beforeEach(async () => {
  vi.useFakeTimers({ now: FRI, toFake: ["Date"] });
  W = await world();
  digests = await import("@/modules/digests");
  // Ella's week: 3 tasks done, 2 PRs merged, kudos from Pete, a confirmed highlight, a win
  W.addWork("ella", { tasksDone: [MON + 2 * DAY, MON + 2 * DAY + 3600_000, MON + 3 * DAY], prsMerged: [MON + 1 * DAY, MON + 3 * DAY], });
  W.addWork("ella", { tasksDone: [MON - 3 * DAY] }); // last week: not counted
  W.addHighlight({ id: "h1", person: "ella", status: "confirmed", text: "Reviewed code in another team's repo", createdAt: MON + DAY, reviewedAt: MON + 2 * DAY, reviewer: "mike" });
  W.addHighlight({ id: "h_hidden", person: "ella", status: "pending", text: "NOT YET CONFIRMED", createdAt: MON + DAY, reviewer: "mike" });
  W.addWin({ id: "w1", person: "ella", title: "Ran the client workshop", occurredOn: "2026-12-02", status: "logged" });
  W.mods.kudos.sendKudos(W.ctx("pete") as any, { toPersonId: W.P.ella, message: "Thanks for the careful review" }, { now: MON + 2 * DAY });
  W.mods.kudos.sendKudos(W.ctx("pete") as any, { toPersonId: W.P.ella, message: "A private word of thanks", visibility: "private" }, { now: MON + 3 * DAY });
});
afterEach(() => vi.useRealTimers());

// every number in the text must be one of the facts (the first line is the date range)
const numbersIn = (text: string) => (text.split("\n").slice(1).join("\n").match(/\d+/g) ?? []).map(Number);

describe("employee 'Your week'", () => {
  it("is built from facts: counts, recognised items, kudos messages", () => {
    const d = digests.buildEmployeeWeek(W.ws, W.P.ella, FRI)!;
    expect(d.kind).toBe("employee_week");
    expect(d.facts).toEqual({ tasksDone: 3, prsMerged: 2, kudosReceived: 2, highlightsConfirmed: 1, winsLogged: 1 });
    expect(d.periodStart).toBe(MON);
    expect(d.highlights).toEqual(["Reviewed code in another team's repo"]);
    expect(d.kudos.map((k) => k.message).sort()).toEqual(["A private word of thanks", "Thanks for the careful review"]); // the person always sees their own
    expect(d.wins).toEqual(["Ran the client workshop"]);
    expect(d.logWinPrompt).toBe(false);
    expect(d.text).toContain("3 tasks finished");
    expect(d.text).toContain("2 pull requests merged");
    expect(d.text).not.toContain("NOT YET CONFIRMED"); // an unconfirmed highlight is invisible
    expect(d.text).not.toMatch(/\b(score|rank|rating|streak|top)\b/i);
  });

  it("never invents a number: every number in the text comes from the facts", () => {
    for (const who of ["ella", "pete", "dan", "zoe", "mike"] as Who[]) {
      const d = digests.buildEmployeeWeek(W.ws, W.P[who], FRI)!;
      const allowed = new Set(Object.values(d.facts));
      for (const n of numbersIn(d.text)) expect([who, allowed.has(n)]).toEqual([who, true]);
    }
  });

  it("a thin-data role or an empty week gets a 'log a win' prompt, never a blank", () => {
    const zoe = digests.buildEmployeeWeek(W.ws, W.P.zoe, FRI)!; // BDE
    expect(zoe.logWinPrompt).toBe(true);
    expect(zoe.sections.map((s) => s.title)).toContain("Log a win");
    expect(digests.buildEmployeeWeek(W.ws, W.P.dan, FRI)!.logWinPrompt).toBe(true); // developer with nothing yet
  });

  it("only counts what belongs to the person; another org's person does not exist", () => {
    expect(digests.buildEmployeeWeek(W.ws, W.P.pete, FRI)!.facts).toMatchObject({ tasksDone: 0, kudosReceived: 0 });
    expect(digests.buildEmployeeWeek(W.ws, W.P.bob, FRI)).toBeNull();
  });
});

describe("manager Monday digest", () => {
  it("covers last week for the manager's people: review queue, recognised this month, messages only", () => {
    W.addHighlight({ id: "h_old", person: "pete", status: "pending", createdAt: NEXT_MON - 8 * DAY, reviewer: "mike" });
    const d = digests.buildManagerMonday(W.ws, W.P.mike, NEXT_MON)!;
    expect(d.kind).toBe("manager_monday");
    expect(d.periodStart).toBe(MON);
    expect(d.periodEnd).toBe(MON + 7 * DAY);
    expect(d.facts).toEqual({ people: 2, recognisedThisMonth: 1, reviewsWaiting: 2, reviewsWaitingOver7Days: 1 });
    expect(d.notRecognisedIn30Days).toEqual(["Pete Peer"]);
    expect(d.text).toContain("1 of 2 people");
    // messages only: what was said to Ella, both kudos (a private one to a report is the manager's to read), and no count of kudos anywhere
    expect(d.kudosMessages.map((k) => k.message).sort()).toEqual(["A private word of thanks", "Thanks for the careful review"]);
    expect(d.highlights).toEqual([{ personName: "Ella Self", text: "Reviewed code in another team's repo" }]);
    expect(Object.keys(d.facts).join()).not.toMatch(/kudos/i);
    expect(d.text).not.toMatch(/\d+ kudos/i);
    for (const n of numbersIn(d.text)) expect(Object.values(d.facts)).toContain(n);
  });

  it("people with no reports get none; HR and leadership are not managers of everyone", () => {
    expect(digests.buildManagerMonday(W.ws, W.P.ella, NEXT_MON)).toBeNull();
    expect(digests.buildManagerMonday(W.ws, W.P.hana, NEXT_MON)).toBeNull();
    expect(digests.buildManagerMonday(W.ws, W.P.lea, NEXT_MON)).toBeNull();
  });

  it("a skip-level manager's digest covers their whole chain", () => {
    const d = digests.buildManagerMonday(W.ws, W.P.mona, NEXT_MON)!;
    expect(d.facts.people).toBe(4); // Mike, Dan, Ella, Pete
    expect(d.kudosMessages.map((k) => k.toName)).toEqual(["Ella Self"]); // the private kudos is for Ella's own manager (Mike) only, not for Mona
  });

  it("a hidden kudos is never in a digest", () => {
    const id = (W.db().prepare("SELECT id FROM kudos WHERE message LIKE 'Thanks%'").get() as { id: string }).id;
    W.mods.kudos.hideKudos(W.ctx("hana") as any, id, "Not appropriate", FRI);
    expect(digests.buildManagerMonday(W.ws, W.P.mike, NEXT_MON)!.kudosMessages.map((k) => k.message)).toEqual(["A private word of thanks"]);
    expect(digests.buildEmployeeWeek(W.ws, W.P.ella, FRI)!.kudos.map((k) => k.message)).toEqual(["A private word of thanks"]);
  });
});

describe("the digest job and the in-app view", () => {
  it("stores one digest per person and kind, replaced (not duplicated) when built again, for the right org only", () => {
    const first = digests.runDigestBuild(W.ws, undefined, FRI);
    expect(first).toEqual({ employee: 9, manager: 2 }); // nine active people with a login; two have reports (Ian is inactive)
    digests.runDigestBuild(W.ws, undefined, FRI + 1000);
    expect(W.db().prepare("SELECT COUNT(*) AS n FROM digests WHERE workspace_id = ?").get(W.ws)).toEqual({ n: 11 });
    expect(W.db().prepare("SELECT COUNT(*) AS n FROM digests WHERE workspace_id = ?").get(W.wsB)).toEqual({ n: 0 });
  });

  it("runs as a job handler and is queued once per week when due", async () => {
    const jobs = await import("@/modules/jobs");
    digests.registerDigestJobs();
    expect(digests.dueKinds(Date.UTC(2026, 11, 2, 10))).toEqual(["manager_monday"]); // Wednesday
    expect(digests.dueKinds(Date.UTC(2026, 11, 7, 5))).toEqual([]); // Monday, too early
    expect(digests.dueKinds(Date.UTC(2026, 11, 7, 6))).toEqual(["manager_monday"]);
    expect(digests.dueKinds(Date.UTC(2026, 11, 4, 16))).toEqual(["employee_week", "manager_monday"]); // Friday afternoon

    const wed = Date.UTC(2026, 11, 2, 10);
    expect(digests.scheduleDigestJobs(wed)).toBe(2); // one per org
    expect(digests.scheduleDigestJobs(wed)).toBe(0); // already queued
    const ran = [await jobs.runOne({ now: () => wed }), await jobs.runOne({ now: () => wed })];
    expect(ran.map((j) => j?.status)).toEqual(["done", "done"]);
    expect(ran.every((j) => j!.kind === "digests.build")).toBe(true);
    expect((ran.find((j) => j!.workspaceId === W.ws)!.result as any).manager).toBe(2);
    expect(digests.scheduleDigestJobs(wed)).toBe(0); // built: not queued again this week
    expect(W.db().prepare("SELECT COUNT(*) AS n FROM digests WHERE kind = 'manager_monday' AND workspace_id = ?").get(W.ws)).toEqual({ n: 2 });
  });

  it("GET /api/kudos/digest returns the caller's own digests only, stored for the in-app view", async () => {
    const r = await W.route("kudos/digest");
    const ella = await W.call(r.GET, "ella");
    expect(ella.status).toBe(200);
    expect(ella.json.delivery).toBe("in-app");
    expect(ella.json.employee.digest).toMatchObject({ kind: "employee_week", personName: "Ella Self", facts: { tasksDone: 3, kudosReceived: 2 } });
    expect(ella.json.manager).toBeNull();
    const mike = await W.call(r.GET, "mike");
    expect(mike.json.employee.digest.personName).toBe("Mike Direct");
    expect(mike.json.manager.digest).toMatchObject({ kind: "manager_monday", facts: { people: 2 } });
    expect(ella.text).not.toContain("Pete Peer's"); // nobody else's digest leaks
    expect(W.db().prepare("SELECT COUNT(*) AS n FROM digests WHERE person_id = ? AND kind = 'employee_week'").get(W.P.ella)).toEqual({ n: 1 });
    await W.call(r.GET, "ella"); // a second view the same hour does not build another
    expect(W.db().prepare("SELECT COUNT(*) AS n FROM digests WHERE person_id = ?").get(W.P.ella)).toEqual({ n: 1 });
    // mark as read, only your own
    const id = ella.json.employee.id as string;
    expect((await W.call(r.POST, "pete", { method: "POST", body: { id } })).status).toBe(404);
    expect((await W.call(r.POST, "ella", { method: "POST", body: { id } })).status).toBe(200);
    expect((await W.call(r.GET, "ella")).json.employee.readAt).not.toBeNull();
  });
});
