// Client calls outside usual hours: the detector (pure) and the nightly run (database), for BDEs. Evidence is the date and time,
// never a title or a name.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { detectClientCalls, CLIENT_CALL_RULE, meetingRulesApply, type CallMeeting } from "../modules/recognition/detectors-meetings";
import { DEFAULT_HOURS } from "../modules/recognition/detectors";
import { lateCalls } from "./calendar-fixtures";
import { calendarWorld, DAY, NOW, URLS } from "./calendar-world";

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {} }));
vi.setConfig({ testTimeout: 30_000 });

const call = (d: number, h: number, mi = 0, min = 45, client = "c1"): CallMeeting => ({ startAt: Date.UTC(2026, 10, d, h, mi), durationMin: min, clientId: client, clientName: "Acme" });

describe("detectClientCalls (pure)", () => {
  it("turns a specific call outside usual hours into a candidate whose evidence is the date, time and length", () => {
    const r = detectClientCalls("p1", [call(10, 21, 30), call(11, 10)], NOW, 30, DEFAULT_HOURS);
    expect(r.workloadNotes).toEqual([]);
    expect(r.candidates).toHaveLength(1); // the 10:00 call is inside usual hours
    const c = r.candidates[0];
    expect(c.ruleKey).toBe(CLIENT_CALL_RULE);
    expect(c.dedupeKey).toBe(`${CLIENT_CALL_RULE}:c1:${Date.UTC(2026, 10, 10, 21, 30)}`);
    expect(c.occurredAt).toBe(Date.UTC(2026, 10, 10, 21, 30));
    expect(c.evidence.items).toEqual([{ label: "Client call, Tuesday 10 Nov, 21:30 (45 min)", url: "/people/p1", at: c.occurredAt }]);
    expect(c.draftText).toBe("Took a 45-minute call with Acme outside usual hours, Tuesday 10 Nov, 21:30.");
    expect(c.aiFacts).toEqual({ rule: CLIENT_CALL_RULE, when: "Tuesday 10 Nov, 21:30", minutes: 45 });
  });

  it("uses the org's own hours and time zone", () => {
    const tokyo = { ...DEFAULT_HOURS, timeZone: "Asia/Tokyo" }; // 02:00 UTC is 11:00 in Tokyo: a normal working hour
    expect(detectClientCalls("p1", [call(10, 2)], NOW, 30, tokyo).candidates).toEqual([]);
    expect(detectClientCalls("p1", [call(10, 2)], NOW, 30, DEFAULT_HOURS).candidates).toHaveLength(1);
  });

  it("leaves out short check-ins, calls outside the period, and weekends count as outside hours", () => {
    expect(detectClientCalls("p1", [call(10, 21, 0, 10)], NOW, 30, DEFAULT_HOURS).candidates).toEqual([]);
    expect(detectClientCalls("p1", [call(10, 21)], NOW, 5, DEFAULT_HOURS).candidates).toEqual([]);
    expect(detectClientCalls("p1", [call(14, 11)], NOW, 30, DEFAULT_HOURS).candidates).toHaveLength(1); // a Saturday
  });

  it("three or more is a pattern: a private note for the manager, and no highlights", () => {
    const r = detectClientCalls("p1", [call(2, 21), call(3, 22), call(4, 23)], NOW, 30, DEFAULT_HOURS);
    expect(r.candidates).toEqual([]);
    expect(r.workloadNotes).toHaveLength(1);
    expect(r.workloadNotes[0]).toMatchObject({ dedupeKey: "client_calls_pattern:2026-11" });
    expect(r.workloadNotes[0].summary).toMatch(/^3 client calls were held outside usual working hours/);
    expect(r.workloadNotes[0].evidence.facts).toEqual({ callsOutsideHours: 3, periodDays: 30 });
  });

  it("never more than three candidates in one run, newest first", () => {
    const r = detectClientCalls("p1", [call(2, 21), call(3, 21)], NOW, 30, DEFAULT_HOURS);
    expect(r.candidates.map((c) => c.occurredAt)).toEqual([Date.UTC(2026, 10, 3, 21), Date.UTC(2026, 10, 2, 21)]);
  });

  it("applies to BDEs by default and to any role whose template lists the rule", () => {
    expect(meetingRulesApply("bde", new Set())).toBe(true);
    expect(meetingRulesApply("developer", new Set(["off_hours_fix"]))).toBe(false);
    expect(meetingRulesApply("client_success", new Set([CLIENT_CALL_RULE]))).toBe(true);
  });
});

describe("the nightly run", () => {
  let W: Awaited<ReturnType<typeof calendarWorld>>;
  beforeEach(async () => {
    W = await calendarWorld();
  });
  afterAll(() => vi.useRealTimers());

  async function connect(n: number) {
    const client = W.cal.saveClient(W.wsA, "u_ada", { name: "Acme" });
    W.served.set(URLS.late, lateCalls(n));
    const s = W.link("ics", URLS.late, client.id);
    await W.cal.syncSource(W.wsA, s.id);
    return client;
  }
  const rules = () => W.db.prepare("SELECT rule_key, status, evidence_json, draft_text, person_id FROM highlights WHERE workspace_id = ?").all(W.wsA) as any[];

  it("files a pending highlight for the BDE's late call, once, with date and time as evidence", async () => {
    const client = await connect(2);
    const { runDetectors } = await import("../modules/recognition/run");
    const first = await runDetectors(W.wsA, { now: NOW });
    expect(first.created).toBe(2);
    const rows = rules().filter((r) => r.rule_key === CLIENT_CALL_RULE);
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.status === "pending" && r.person_id === W.P.bea)).toBe(true);
    expect(JSON.parse(rows[0].evidence_json).items[0].label).toMatch(/^Client call, \w+ \d+ Nov, 21:30 \(45 min\)$/);
    expect(rows[0].draft_text).toContain("Acme");
    expect(JSON.stringify(rows)).not.toMatch(/Late client call|acme-client\.com/);
    // running again never makes a second highlight for the same call
    const second = await runDetectors(W.wsA, { now: NOW + 60_000 });
    expect(second.created).toBe(0);
    expect(second.alreadyHad).toBeGreaterThanOrEqual(2);
    expect(rules().filter((r) => r.rule_key === CLIENT_CALL_RULE)).toHaveLength(2);
    // relinking the calendar (new source, new ids) still does not duplicate it
    W.db.prepare("DELETE FROM calendar_sources").run();
    const s2 = W.link("ics", URLS.late, client.id);
    await W.cal.syncSource(W.wsA, s2.id);
    expect((await runDetectors(W.wsA, { now: NOW + 120_000 })).created).toBe(0);
    expect(DAY).toBeGreaterThan(0);
  });

  it("three late calls become one private note for the manager and no highlight", async () => {
    await connect(3);
    const { runDetectors, workloadNotesFor } = await import("../modules/recognition/run");
    const r = await runDetectors(W.wsA, { now: NOW });
    expect(r.created).toBe(0);
    expect(r.workloadNotes).toBe(1);
    expect(rules().filter((x) => x.rule_key === CLIENT_CALL_RULE)).toHaveLength(0);
    expect(workloadNotesFor(W.ctxOf("mike")).map((n) => n.summary)[0]).toMatch(/3 client calls/);
    expect(workloadNotesFor(W.ctxOf("bea"))).toEqual([]); // not the person, not a peer
    expect(workloadNotesFor(W.ctxOf("pete"))).toEqual([]);
  });

  it("people without the rule (a developer) get nothing from the calendar", async () => {
    await connect(2);
    const s = W.cal.createSource({ workspaceId: W.wsA, personId: W.P.pete, userId: "u_pete" }, { kind: "ics", url: URLS.late, clientId: W.cal.listClients(W.wsA)[0].id });
    await W.cal.syncSource(W.wsA, s.id);
    const { runDetectors } = await import("../modules/recognition/run");
    await runDetectors(W.wsA, { now: NOW });
    expect(rules().filter((r) => r.person_id === W.P.pete)).toEqual([]);
  });
});
