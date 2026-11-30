import { describe, expect, it } from "vitest";
import { parseIcs } from "../modules/calendar/ics";
import { CLIENT_ICS, RECURRING_ICS, rule, ics } from "./calendar-fixtures";

const U = (y: number, m: number, d: number, h = 0, mi = 0) => Date.UTC(y, m - 1, d, h, mi);
const WIN = { from: U(2026, 11, 1), to: U(2026, 11, 28) };
const starts = (text: string, win = WIN) => parseIcs(text, win).events.map((e) => e.start);

describe("ICS parser: single events", () => {
  it("reads times, duration, attendees and (in memory only) the title; skips cancelled; handles all-day and time zones", () => {
    const r = parseIcs(CLIENT_ICS, { from: U(2026, 11, 1), to: U(2026, 12, 1) });
    expect(r.cancelled).toBe(1);
    expect(r.events.map((e) => e.uid)).toEqual(["evt-2@acme", "evt-1@acme", "evt-4@acme"]);
    const [late, main, allDay] = r.events;
    // 23:00 New York on 5 Nov is EST (DST ended 1 Nov): 04:00 UTC the next day
    expect(late.start).toBe(U(2026, 11, 6, 4));
    expect(late.end - late.start).toBe(3_600_000);
    expect(late.title).toBe("Late call with the US team, foldedtitle continues");
    expect(main.start).toBe(U(2026, 11, 10, 14));
    expect(main.end - main.start).toBe(45 * 60_000);
    expect(main.attendees.sort()).toEqual(["alice@acme-client.com", "bea@digi.com", "bob@acme-client.com", "olivia.organiser@acme-client.com"]);
    expect(main.organizer).toBe("olivia.organiser@acme-client.com");
    expect(allDay.allDay).toBe(true);
    expect(allDay.start).toBe(U(2026, 11, 13));
  });

  it("ignores properties inside an alarm, reads DURATION, and honours a Windows zone name", () => {
    const text = ics(`BEGIN:VEVENT
UID:a
DTSTART;TZID=Eastern Standard Time:20261109T090000
DURATION:PT1H30M
SUMMARY:Windows zone
BEGIN:VALARM
TRIGGER:-PT5M
DESCRIPTION:not the body
END:VALARM
END:VEVENT
`);
    const [e] = parseIcs(text, WIN).events;
    expect(e.start).toBe(U(2026, 11, 9, 14)); // 09:00 EST = 14:00 UTC
    expect(e.end - e.start).toBe(90 * 60_000);
  });

  it("keeps only events that start inside the window", () => {
    expect(starts(CLIENT_ICS, { from: U(2026, 11, 7), to: U(2026, 11, 11) })).toEqual([U(2026, 11, 10, 14)]);
  });

  it("copes with junk: no events, broken dates, no UID", () => {
    expect(parseIcs("not a calendar", WIN).events).toEqual([]);
    expect(parseIcs(ics("BEGIN:VEVENT\nUID:x\nDTSTART:garbage\nEND:VEVENT\nBEGIN:VEVENT\nDTSTART:20261110T100000Z\nEND:VEVENT\n"), WIN).events).toEqual([]);
  });
});

describe("ICS parser: recurrence", () => {
  it("expands a weekly series across the DST change, applies EXDATE, a moved instance and a cancelled instance", () => {
    const r = parseIcs(RECURRING_ICS, { from: U(2026, 10, 1), to: U(2026, 11, 28) });
    expect(r.events.map((e) => e.start)).toEqual([
      U(2026, 10, 12, 9), // BST: 10:00 London = 09:00 UTC
      U(2026, 10, 26, 10), // GMT from 25 Oct: 10:00 London = 10:00 UTC (the 19 Oct instance is excluded)
      U(2026, 11, 2, 10),
      U(2026, 11, 10, 14), // the moved instance
      U(2026, 11, 23, 10), // 9 Nov replaced by the move, 16 Nov cancelled
    ]);
    expect(r.cancelled).toBe(1);
  });

  it("counts COUNT from the start of the series, not from the window", () => {
    expect(starts(rule("FREQ=DAILY;COUNT=3", "20261030T090000Z"))).toEqual([U(2026, 11, 1, 9)]);
  });

  it("stops at UNTIL", () => {
    expect(starts(rule("FREQ=WEEKLY;UNTIL=20261110T000000Z"))).toEqual([U(2026, 11, 2, 9), U(2026, 11, 9, 9)]);
  });

  it("handles every other week on two weekdays", () => {
    expect(starts(rule("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE"))).toEqual([U(2026, 11, 2, 9), U(2026, 11, 4, 9), U(2026, 11, 16, 9), U(2026, 11, 18, 9)]);
  });

  it("handles the first Monday of the month and the last day of the month", () => {
    const win = { from: U(2026, 10, 1), to: U(2026, 12, 1) };
    expect(starts(rule("FREQ=MONTHLY;BYDAY=1MO", "20260907T090000Z"), win)).toEqual([U(2026, 10, 5, 9), U(2026, 11, 2, 9)]);
    expect(starts(rule("FREQ=MONTHLY;BYMONTHDAY=-1", "20260930T090000Z"), win)).toEqual([U(2026, 10, 31, 9), U(2026, 11, 30, 9)]);
  });

  it("handles a yearly series and RDATE", () => {
    expect(starts(rule("FREQ=YEARLY", "20251115T090000Z"))).toEqual([U(2026, 11, 15, 9)]);
    expect(starts(rule("FREQ=DAILY;COUNT=1", "20261102T090000Z", "RDATE:20261120T090000Z\n"))).toEqual([U(2026, 11, 2, 9), U(2026, 11, 20, 9)]);
  });

  it("is capped, so a runaway rule cannot flood a sync", () => {
    const r = parseIcs(rule("FREQ=DAILY", "20200101T090000Z"), { from: U(2020, 1, 1), to: U(2026, 11, 28), maxOccurrencesPerEvent: 50 });
    expect(r.events.length).toBeLessThanOrEqual(50);
  });
});
