// Calendar sync end to end against recorded fixtures (no network): what is stored, what never is, tagging, cursor, unlinking, scheduling.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ALL_SECRETS, CLIENT_ICS, OWN_ICS, SECRET_EMAIL, SECRET_TITLE } from "./calendar-fixtures";
import { calendarWorld, DAY, NOW, URLS } from "./calendar-world";

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {} }));
vi.setConfig({ testTimeout: 30_000 });

let W: Awaited<ReturnType<typeof calendarWorld>>;
beforeEach(async () => {
  W = await calendarWorld();
  W.served.set(URLS.client, CLIENT_ICS);
  W.served.set(URLS.own, OWN_ICS);
});
afterAll(() => vi.useRealTimers());

const meetingRows = () => W.db.prepare("SELECT * FROM meetings ORDER BY start_at").all() as Record<string, any>[];
const acme = () => W.cal.saveClient(W.wsA, "u_ada", { name: "Acme", domains: ["acme-client.com"] });

describe("privacy by schema", () => {
  it("no calendar table has a column for a name, e-mail, organiser, body, description or location; titles exist only as an opt-in column", () => {
    const tables = ["calendar_settings", "calendar_clients", "calendar_tags", "calendar_sources", "meetings"];
    const cols = (t: string) => (W.db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name);
    const bad = /e_?mail|organi[sz]er|attendee_(name|email|list)|attendees|body|description|summary|location|participant|invitee/i;
    for (const t of tables) expect(cols(t).filter((c) => bad.test(c)), t).toEqual([]);
    expect(cols("meetings")).toEqual(["id", "workspace_id", "person_id", "source_id", "ext_hash", "start_at", "end_at", "duration_min", "all_day", "scope", "attendee_count", "attendee_domains_json", "client_id", "via", "title", "created_at"]);
    // the only text a person writes is a label for their own calendar and the client names of the org; neither is a meeting title
    expect(tables.filter((t) => cols(t).includes("title"))).toEqual(["meetings"]);
  });

  it("a full sync stores times, counts and domains, and none of the titles, names, e-mails or descriptions anywhere in the database", async () => {
    acme();
    const s = W.link("ics", URLS.client, null, "Acme calendar");
    const out = await W.cal.syncSource(W.wsA, s.id);
    expect(out).toMatchObject({ ok: true, imported: 3 }); // the cancelled one is skipped
    const rows = meetingRows();
    expect(rows.every((r) => r.title === null)).toBe(true);
    const dump = W.dumpDb();
    for (const secret of ALL_SECRETS) expect(dump, secret).not.toContain(secret);
    expect(dump).not.toContain("SECRETTOKEN"); // the address is sealed, never plain
    expect(dump).not.toContain("Alarm text");
    expect(dump).not.toContain("Late call with the US team");
  });

  it("stores the fields it needs: times, duration, counts, attendee domains, client tag, internal or external", async () => {
    const client = acme();
    const s = W.link("ics", URLS.client, client.id);
    await W.cal.syncSource(W.wsA, s.id);
    const [late, main, allDay] = meetingRows();
    expect(late).toMatchObject({ start_at: Date.UTC(2026, 10, 6, 4), duration_min: 60, scope: "external", client_id: client.id, via: "source", attendee_count: 1, all_day: 0 });
    expect(main).toMatchObject({ start_at: Date.UTC(2026, 10, 10, 14), duration_min: 45, attendee_count: 4, scope: "external", client_id: client.id });
    expect(JSON.parse(main.attendee_domains_json)).toEqual(["acme-client.com", "digi.com"]);
    expect(allDay).toMatchObject({ all_day: 1, duration_min: 0 });
  });

  it("the address is sealed in the database and never returned by the API", async () => {
    const s = W.link("ics", URLS.client);
    const row = W.db.prepare("SELECT url_enc FROM calendar_sources WHERE id = ?").get(s.id) as { url_enc: string };
    expect(row.url_enc).not.toContain("calendar.example.com");
    expect(JSON.stringify(W.cal.listOwnSources({ workspaceId: W.wsA, personId: W.P.bea }))).not.toContain("SECRETTOKEN");
    expect(s.host).toBe("calendar.example.com");
  });
});

describe("opt-in titles", () => {
  it("titles are kept only after the org turns the setting on, and are deleted when it is turned off again", async () => {
    const s = W.link("ics", URLS.client);
    expect(W.cal.getSettings(W.wsA).storeTitles).toBe(false);
    await W.cal.syncSource(W.wsA, s.id);
    expect(meetingRows().every((r) => r.title === null)).toBe(true);
    W.cal.updateSettings(W.wsA, "u_ada", { storeTitles: true });
    await W.cal.syncSource(W.wsA, s.id, { full: true });
    expect(meetingRows().map((r) => r.title)).toContain(SECRET_TITLE);
    expect(W.cal.listMeetings(W.ctxOf("bea"), { from: 0, to: NOW }).map((m) => m.title)).toContain(SECRET_TITLE);
    expect(W.dumpDb()).not.toContain(SECRET_EMAIL); // even then, never e-mails or names
    W.cal.updateSettings(W.wsA, "u_ada", { storeTitles: false });
    expect(meetingRows().every((r) => r.title === null)).toBe(true);
    expect(W.audit.listAudit(W.wsA).map((a) => a.action)).toEqual(expect.arrayContaining(["calendar.titles.on", "calendar.titles.off"]));
  });
});

describe("tagging a meeting to a client", () => {
  it("by the tag in the person's own calendar, by attendee domain, and not at all when nothing matches", async () => {
    const a = acme();
    const g = W.cal.saveClient(W.wsA, "u_ada", { name: "Globex", domains: ["@Globex.io"] });
    expect(g.domains).toEqual(["globex.io"]);
    W.cal.addTag(W.wsA, W.P.bea, { clientId: a.id, pattern: "[Acme]" });
    const s = W.link("ics", URLS.own);
    await W.cal.syncSource(W.wsA, s.id);
    const by = Object.fromEntries(meetingRows().map((r) => [r.start_at, r]));
    const at = (d: number, h: number) => by[Date.UTC(2026, 10, d, h)];
    expect(at(9, 9)).toMatchObject({ client_id: null, scope: "internal", via: "none", attendee_count: 2 });
    expect(at(10, 15)).toMatchObject({ client_id: a.id, via: "tag", scope: "internal" }); // an "[Acme]" meeting held with colleagues only
    expect(at(11, 10)).toMatchObject({ client_id: g.id, via: "domain", scope: "external" });
    expect(at(11, 12)).toMatchObject({ client_id: null, attendee_count: 0, scope: "internal" });
  });

  it("a mirror calendar keeps ONLY the events that match one of the person's tags", async () => {
    const a = acme();
    W.cal.addTag(W.wsA, W.P.bea, { clientId: a.id, pattern: "[acme]" }); // case does not matter
    const s = W.link("mirror", URLS.own);
    const out = await W.cal.syncSource(W.wsA, s.id);
    expect(out).toMatchObject({ ok: true, imported: 1, skipped: 3 });
    expect(meetingRows()).toHaveLength(1);
    expect(meetingRows()[0]).toMatchObject({ client_id: a.id, via: "tag" });
    expect(W.dumpDb()).not.toContain("Sprint review"); // the title was matched in memory and dropped
  });

  it("matches a tag on the organiser too, and a tag cannot point at someone else's client", async () => {
    const a = acme();
    W.cal.addTag(W.wsA, W.P.bea, { clientId: a.id, pattern: "bea@digi.com" });
    const s = W.link("ics", URLS.own);
    await W.cal.syncSource(W.wsA, s.id);
    expect(meetingRows().find((r) => r.start_at === Date.UTC(2026, 10, 10, 15))).toMatchObject({ client_id: a.id });
    expect(() => W.cal.addTag(W.wsA, W.P.bea, { clientId: "nope", pattern: "[X]" })).toThrow(/not found/);
    expect(() => W.cal.addTag(W.wsA, W.P.bea, { clientId: a.id, pattern: "x" })).toThrow(/2 to 60/);
  });
});

describe("cursor, resume and changes", () => {
  it("the first sync reads 90 days back, the next resumes from the cursor with a small overlap, and a full sync re-reads the history", async () => {
    const s = W.link("ics", URLS.client);
    const first = await W.cal.syncSource(W.wsA, s.id);
    expect(first.window).toEqual({ from: NOW - 90 * DAY, to: NOW });
    expect((W.cal.getSourceRow(W.wsA, s.id) as any).cursor).toBe(String(NOW));
    const later = NOW + 3 * DAY;
    const second = await W.cal.syncSource(W.wsA, s.id, { now: later });
    expect(second.window).toEqual({ from: NOW - 2 * DAY, to: later });
    expect(meetingRows()).toHaveLength(3); // nothing doubled
    const full = await W.cal.syncSource(W.wsA, s.id, { now: later, full: true });
    expect(full.window!.from).toBe(later - 365 * DAY);
    expect(meetingRows()).toHaveLength(3);
  });

  it("a meeting cancelled or deleted in the calendar is removed on the next sync that covers it", async () => {
    const s = W.link("ics", URLS.client);
    await W.cal.syncSource(W.wsA, s.id);
    W.served.set(URLS.client, CLIENT_ICS.replace("UID:evt-1@acme", "UID:evt-1@acme\r\nSTATUS:CANCELLED"));
    const out = await W.cal.syncSource(W.wsA, s.id, { full: true });
    expect(out.removed).toBe(1);
    expect(meetingRows()).toHaveLength(2);
  });

  it("an unreachable or bad calendar is reported plainly, keeps the old data, and never echoes the address", async () => {
    const s = W.link("ics", URLS.client);
    await W.cal.syncSource(W.wsA, s.id);
    W.served.delete(URLS.client);
    const out = await W.cal.syncSource(W.wsA, s.id, { now: NOW + DAY });
    expect(out.ok).toBe(false);
    expect(W.cal.getSourceRow(W.wsA, s.id)).toMatchObject({ status: "error" });
    expect(meetingRows()).toHaveLength(3);
    W.cal.setCalendarFetch(async () => {
      throw new Error("ECONNRESET https://calendar.example.com/ical/SECRETTOKEN-client/basic.ics");
    });
    await W.cal.syncSource(W.wsA, s.id);
    expect((W.cal.getSourceRow(W.wsA, s.id) as any).last_error).not.toMatch(/SECRETTOKEN|ECONNRESET/);
    W.cal.setCalendarFetch(async () => CLIENT_ICS);
    await W.cal.syncSource(W.wsA, s.id);
    expect(W.cal.getSourceRow(W.wsA, s.id)).toMatchObject({ status: "ok", last_error: null });
  });

  it("a Google calendar reports 'not configured' and collects nothing while the app is not registered", async () => {
    expect(() => W.cal.createSource({ workspaceId: W.wsA, personId: W.P.bea, userId: "u_bea" }, { kind: "google" })).toThrow(/not set up/);
    process.env.GOOGLE_CAL_CLIENT_ID = "id";
    process.env.GOOGLE_CAL_CLIENT_SECRET = "secret";
    const s = W.cal.createSource({ workspaceId: W.wsA, personId: W.P.bea, userId: "u_bea" }, { kind: "google" });
    delete process.env.GOOGLE_CAL_CLIENT_SECRET;
    expect(await W.cal.syncSource(W.wsA, s.id)).toMatchObject({ ok: false, notConfigured: true });
    expect(W.cal.getSourceRow(W.wsA, s.id)).toMatchObject({ status: "not_configured" });
    expect(meetingRows()).toHaveLength(0);
    // once the connector registers a provider, its events go through the same privacy filter
    process.env.GOOGLE_CAL_CLIENT_ID = "id";
    process.env.GOOGLE_CAL_CLIENT_SECRET = "secret";
    W.cal.registerCalendarProvider("google", { configured: () => true, fetchEvents: async () => [{ uid: "g1", start: NOW - DAY, end: NOW - DAY + 1_800_000, allDay: false, title: "Secret google title", organizer: "x@acme-client.com", attendees: ["x@acme-client.com", "bea@digi.com"] }] });
    expect(await W.cal.syncSource(W.wsA, s.id)).toMatchObject({ ok: true, imported: 1 });
    expect(W.dumpDb()).not.toContain("Secret google title");
    expect(meetingRows()[0]).toMatchObject({ scope: "external", attendee_count: 2, duration_min: 30 });
  });
});

describe("unlinking", () => {
  it("deletes the source and every meeting it produced at once, and is audited", async () => {
    const s = W.link("ics", URLS.client);
    await W.cal.syncSource(W.wsA, s.id);
    const other = W.link("ics", URLS.own);
    await W.cal.syncSource(W.wsA, other.id);
    const before = W.countMeetings();
    expect(before).toBeGreaterThan(3);
    expect(W.cal.deleteSource({ workspaceId: W.wsA, personId: W.P.bea, userId: "u_bea" }, s.id)).toEqual({ deleted: true, meetingsRemoved: 3 });
    expect(W.countMeetings()).toBe(before - 3);
    expect(W.countMeetings(`source_id = '${s.id}'`)).toBe(0);
    expect(W.cal.getSourceRow(W.wsA, s.id)).toBeNull();
    expect(W.audit.listAudit(W.wsA).find((a) => a.action === "calendar.source.unlink")?.detail).toMatchObject({ meetingsRemoved: 3 });
  });

  it("collection stops within one sync: a queued sync of an unlinked source writes nothing, and so does one that was downloading at the time", async () => {
    const s = W.link("ics", URLS.client);
    const job = W.cal.enqueueCalendarSync(W.wsA, s.id);
    W.cal.deleteSource({ workspaceId: W.wsA, personId: W.P.bea, userId: "u_bea" }, s.id);
    const done = await W.jobs.runOne({ id: job.id });
    expect(done).toMatchObject({ status: "done", result: { ok: false, unlinked: true } });
    expect(W.countMeetings()).toBe(0);

    const s2 = W.link("ics", URLS.client);
    W.cal.setCalendarFetch(async () => {
      W.cal.deleteSource({ workspaceId: W.wsA, personId: W.P.bea, userId: "u_bea" }, s2.id); // unlinked while the calendar was downloading
      return CLIENT_ICS;
    });
    expect(await W.cal.syncSource(W.wsA, s2.id)).toMatchObject({ ok: false, unlinked: true });
    expect(W.countMeetings()).toBe(0);
  });

  it("only the owner can unlink: someone else's source reads as not found", async () => {
    const s = W.link("ics", URLS.client);
    await W.cal.syncSource(W.wsA, s.id);
    expect(W.cal.deleteSource({ workspaceId: W.wsA, personId: W.P.mike, userId: "u_mike" }, s.id)).toEqual({ deleted: false, meetingsRemoved: 0 });
    expect(W.cal.deleteSource({ workspaceId: W.wsB, personId: W.P.bea, userId: "u_bea" }, s.id).deleted).toBe(false);
    expect(W.countMeetings()).toBe(3);
  });

  it("deleting a client keeps the meetings but drops the tag", async () => {
    const c = acme();
    const s = W.link("ics", URLS.client, c.id);
    await W.cal.syncSource(W.wsA, s.id);
    expect(W.cal.deleteClient(W.wsA, "u_ada", c.id)).toBe(true);
    expect(W.countMeetings("client_id IS NOT NULL")).toBe(0);
    expect(W.countMeetings()).toBe(3);
  });
});

describe("the sync job and its schedule", () => {
  it("scheduleCalendarSyncs queues each due source once, skips ones with a recent job, and can be switched off", async () => {
    const a = W.link("ics", URLS.client);
    const b = W.link("ics", URLS.own);
    const first = W.cal.scheduleCalendarSyncs(NOW);
    expect(first).toHaveLength(2);
    expect(W.cal.scheduleCalendarSyncs(NOW)).toEqual([]); // already queued
    while (await W.jobs.runOne()) {
      /* run what is due */
    }
    expect(W.cal.getSourceRow(W.wsA, a.id)).toMatchObject({ status: "ok", last_sync_at: NOW });
    expect(W.cal.getSourceRow(W.wsA, b.id)).toMatchObject({ status: "ok" });
    expect(W.countMeetings()).toBe(3 + 4);
    expect(W.cal.scheduleCalendarSyncs(NOW + HOURS(1))).toEqual([]); // synced less than 3 hours ago
    expect(W.cal.scheduleCalendarSyncs(NOW + HOURS(4))).toHaveLength(2);
    process.env.CALENDAR_SYNC_EVERY_HOURS = "0";
    expect(W.cal.scheduleCalendarSyncs(NOW + HOURS(30))).toEqual([]);
  });

  it("a failing source is retried by the job queue and not queued again every few minutes", async () => {
    W.link("ics", URLS.late); // nothing is served for it: the fetch fails
    expect(W.cal.scheduleCalendarSyncs(NOW)).toHaveLength(1);
    const r = await W.jobs.runOne({ now: () => NOW });
    expect(r).toMatchObject({ status: "queued", lastError: expect.stringMatching(/no longer works/) });
    expect(W.cal.scheduleCalendarSyncs(NOW + 60_000)).toEqual([]);
  });

  it("the jobs worker schedules calendar syncs on its tick", async () => {
    W.link("ics", URLS.client);
    const worker = await import("../modules/jobs/worker");
    await worker.tick({ busy: false, lastSchedule: 0 }, { scheduleEveryMs: 1, maxJobs: 50 });
    expect(W.countMeetings()).toBe(3);
  });
});

const HOURS = (n: number) => n * 3_600_000;
