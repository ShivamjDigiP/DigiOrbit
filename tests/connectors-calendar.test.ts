import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearEnv, cworld, DAY, jwt, memorySink, mockFetch, NOW, type CWorld } from "./connectors-world";

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {} }));

let w: CWorld;
beforeEach(async () => {
  w = await cworld();
});
afterEach(() => {
  w.deps.setConnectorDeps(null);
  w.sinks.setCalendarSink(null);
  clearEnv();
});

const iso = (ms: number) => new Date(ms).toISOString();
const GOOGLE_TOKEN = { access_token: "at-1", refresh_token: "rt-1", expires_in: 3600, id_token: jwt({ sub: "g-1", hd: "x.com" }) };
const SECRETS = ["Secret planning", "bob@client.com", "Bob Client", "carol@other.org", "Salary review", "ella@x.com", "mike@x.com"];

// recorded-style Google answers (they carry titles and display names on purpose: none of it may be kept)
const T1 = NOW - 1 * DAY;
const first = {
  items: [
    { id: "e1", status: "confirmed", summary: "Secret planning", start: { dateTime: iso(T1) }, end: { dateTime: iso(T1 + 3_600_000) }, attendees: [{ email: "mike@x.com", self: true, responseStatus: "accepted" }, { email: "ella@x.com", displayName: "Ella Self" }, { email: "pete@x.com" }] },
    { id: "e2", status: "confirmed", summary: "Client call", start: { dateTime: iso(T1 + 7_200_000) }, end: { dateTime: iso(T1 + 9_000_000) }, attendees: [{ email: "mike@x.com", self: true }, { email: "bob@client.com", displayName: "Bob Client" }] },
    { id: "e3", status: "confirmed", summary: "Offsite", start: { date: "2026-11-27" }, end: { date: "2026-11-28" } },
    { id: "e4", status: "confirmed", summary: "Salary review", start: { dateTime: iso(T1) }, end: { dateTime: iso(T1 + 1800_000) }, attendees: [{ email: "mike@x.com", self: true, responseStatus: "declined" }] },
    { id: "e5", status: "confirmed", start: { dateTime: iso(T1 + 10_000_000) }, end: { dateTime: iso(T1 + 11_000_000) }, attendees: [{ email: "mike@x.com", self: true }, { email: "room-1@resource.calendar.google.com", resource: true }, { email: "carol@other.org" }, { email: "dan@third.io" }] },
  ],
  nextSyncToken: "sync-1",
};

async function connectGoogle(who: "mike" | "pete" = "mike") {
  const r = await w.connect(who, "google_calendar", GOOGLE_TOKEN);
  expect(r.callback!.status).toBe(302);
  return w.accounts.listAccounts(w.ws, { connector: "google_calendar", personId: w.P[who] })[0];
}

const dump = () => JSON.stringify(["connector_accounts", "connector_activity", "connector_seen"].map((t) => w.db().prepare(`SELECT * FROM ${t}`).all()));

describe("Google Calendar", () => {
  it("first sync: metadata-only events, a cursor, nothing identifying kept anywhere", async () => {
    const m = memorySink();
    w.sinks.setCalendarSink(m.sink as any);
    const a = await connectGoogle();
    const fx = mockFetch([[/googleapis\.com\/calendar\/v3/, () => first]]);
    w.use(fx);
    const r = await w.sync.syncAccount(w.ws, a.id);
    expect(r).toMatchObject({ ok: true, counts: { events: 4, removed: 1 } });
    const u = new URL(fx.calls[0].url);
    expect(u.searchParams.get("syncToken")).toBeNull();
    expect(u.searchParams.get("timeMin")).toBeTruthy();
    expect(u.searchParams.get("singleEvents")).toBe("true");
    expect(u.searchParams.get("fields")).not.toContain("summary"); // the title is never even requested
    expect(fx.calls[0].headers.authorization).toBe("Bearer at-1");
    const ev = Object.fromEntries([...m.rows.get(a.id)!.entries()]);
    expect(ev.e1).toEqual({ id: "e1", startMs: T1, endMs: T1 + 3_600_000, allDay: false, internal: true, attendeeCount: 3, attendeeDomains: ["x.com"] });
    expect(ev.e2).toEqual({ id: "e2", startMs: T1 + 7_200_000, endMs: T1 + 9_000_000, allDay: false, internal: false, attendeeCount: 2, attendeeDomains: ["client.com", "x.com"], clientHint: "client.com" });
    expect(ev.e3).toMatchObject({ allDay: true, internal: true, attendeeCount: 1 });
    expect(ev.e4).toBeUndefined(); // declined
    expect(ev.e5).toMatchObject({ internal: false, attendeeCount: 3, attendeeDomains: ["other.org", "third.io", "x.com"] });
    expect(ev.e5.clientHint).toBeUndefined(); // two outside companies: no single client guess
    const all = JSON.stringify([...m.rows.values()].map((x) => [...x.values()])) + dump();
    for (const s of SECRETS) expect(all).not.toContain(s);
    for (const e of Object.values(ev) as object[]) expect(Object.keys(e).sort().filter((k) => !["id", "startMs", "endMs", "allDay", "internal", "attendeeCount", "attendeeDomains", "clientHint"].includes(k))).toEqual([]);
    expect(w.accounts.getAccount(w.ws, a.id)!.cursor).toEqual({ syncToken: "sync-1" });
  });

  it("resumes from the sync token, applies cancellations, and starts over when the token has expired (410)", async () => {
    const m = memorySink();
    w.sinks.setCalendarSink(m.sink as any);
    const a = await connectGoogle();
    w.use(mockFetch([[/calendar\/v3/, () => first]]));
    await w.sync.syncAccount(w.ws, a.id);

    const fx2 = mockFetch([[/calendar\/v3/, () => ({ items: [{ id: "e2", status: "cancelled" }, { id: "e6", status: "confirmed", start: { dateTime: iso(T1 + 20_000_000) }, end: { dateTime: iso(T1 + 21_000_000) } }], nextSyncToken: "sync-2" })]]);
    w.use(fx2);
    const r2 = await w.sync.syncAccount(w.ws, a.id);
    expect(r2.ok).toBe(true);
    const u2 = new URL(fx2.calls[0].url);
    expect(u2.searchParams.get("syncToken")).toBe("sync-1");
    expect(u2.searchParams.get("timeMin")).toBeNull(); // Google forbids combining a sync token with a window
    expect([...m.rows.get(a.id)!.keys()].sort()).toEqual(["e1", "e3", "e5", "e6"]);
    expect(w.accounts.getAccount(w.ws, a.id)!.cursor).toEqual({ syncToken: "sync-2" });

    let n = 0;
    const fx3 = mockFetch([[/calendar\/v3/, (c) => (n++ === 0 && c.url.includes("syncToken") ? new Response("{}", { status: 410 }) : { items: [], nextSyncToken: "sync-3" })]]);
    w.use(fx3);
    const r3 = await w.sync.syncAccount(w.ws, a.id);
    expect(r3.ok).toBe(true);
    expect(r3.notes!.join(" ")).toMatch(/read again from the start/);
    expect(fx3.calls).toHaveLength(3); // the rejected token, the full window, the Data check
    expect(fx3.calls[1].url).toContain("timeMin");
    expect(w.accounts.getAccount(w.ws, a.id)!.cursor).toEqual({ syncToken: "sync-3" });
  });

  it("follows page tokens before it takes the sync token", async () => {
    const m = memorySink();
    w.sinks.setCalendarSink(m.sink as any);
    const a = await connectGoogle();
    const fx = mockFetch([[/calendar\/v3/, (c) => (c.url.includes("pageToken=p2") ? { items: [first.items[1]], nextSyncToken: "s-end" } : { items: [first.items[0]], nextPageToken: "p2" })]]);
    w.use(fx);
    await w.sync.syncAccount(w.ws, a.id);
    expect(fx.calls.slice(0, 2).map((c) => c.url.includes("pageToken=p2"))).toEqual([false, true]); // two pages, then the Data check recount
    expect([...m.rows.get(a.id)!.keys()].sort()).toEqual(["e1", "e2"]);
    expect(w.accounts.getAccount(w.ws, a.id)!.cursor).toEqual({ syncToken: "s-end" });
  });

  it("Data check recounts by a second route and compares with what is stored", async () => {
    const m = memorySink();
    w.sinks.setCalendarSink(m.sink as any);
    const a = await connectGoogle();
    w.use(mockFetch([[/calendar\/v3/, (c) => (c.url.includes("syncToken") ? { items: [], nextSyncToken: "sync-2" } : first)]]));
    const r = await w.sync.syncAccount(w.ws, a.id);
    expect(r.check).toMatchObject({ ok: true, counts: { google: 4, digiorbit: 4 } });
    expect(r.check!.message).toMatch(/Checked: 4 meetings/);
    expect(w.accounts.accountHealth(w.accounts.getAccount(w.ws, a.id)!, NOW).state).toBe("healthy");
    // something goes missing on our side: the next check says so and health needs attention
    m.rows.get(a.id)!.delete("e1");
    const r2 = await w.sync.syncAccount(w.ws, a.id);
    expect(r2.check).toMatchObject({ ok: false, counts: { google: 4, digiorbit: 3 } });
    const h = w.accounts.accountHealth(w.accounts.getAccount(w.ws, a.id)!, NOW);
    expect(h.state).toBe("needs_attention");
    expect(h.message).toMatch(/4 meetings.*DigiOrbit has 3/);
  });

  it("without the calendar store the meetings are counted, not saved, and it says so", async () => {
    const a = await connectGoogle();
    w.use(mockFetch([[/calendar\/v3/, () => first]]));
    const r = await w.sync.syncAccount(w.ws, a.id);
    expect(r.ok).toBe(true);
    expect(r.notes!.join(" ")).toMatch(/calendar store is not connected/);
  });

  it("refreshes an expired access token, stores the new one, and keeps the refresh token", async () => {
    const a = await connectGoogle();
    w.accounts.saveTokens(a.id, { access: "old", refresh: "rt-1", expiresAt: NOW - 1000 });
    const fx = mockFetch([[/\/token$/, () => ({ access_token: "new-at", expires_in: 3600 })], [/calendar\/v3/, () => ({ items: [], nextSyncToken: "s" })]]);
    w.use(fx);
    await w.sync.syncAccount(w.ws, a.id);
    expect(fx.calls[0].body).toContain("grant_type=refresh_token");
    expect(fx.calls[0].body).toContain("refresh_token=rt-1");
    expect(fx.calls[1].headers.authorization).toBe("Bearer new-at");
    const t = w.accounts.accountTokens(w.accounts.getAccount(w.ws, a.id)!)!;
    expect(t).toMatchObject({ access: "new-at", refresh: "rt-1" });
  });

  it("a revoked grant marks the account as needing a reconnect, with a plain message, and stops syncing it", async () => {
    const a = await connectGoogle();
    w.accounts.saveTokens(a.id, { access: "old", refresh: "rt-1", expiresAt: NOW - 1000 });
    w.use(mockFetch([[/\/token$/, () => new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 })]]));
    const r = await w.sync.syncAccount(w.ws, a.id);
    expect(r).toMatchObject({ ok: false, reconnect: true });
    expect(r.error).toMatch(/Reconnect/);
    const row = w.accounts.getAccount(w.ws, a.id)!;
    expect(row.status).toBe("error");
    expect(w.accounts.accountHealth(row, NOW).state).toBe("needs_attention");
    expect((await w.sync.syncAccount(w.ws, a.id)).skipped).toBe("needs_reconnect");
  });

  it("a 401 from Google reads as 'reconnect'; a server error is retried by the job with backoff", async () => {
    const a = await connectGoogle();
    w.use(mockFetch([[/calendar\/v3/, () => new Response("{}", { status: 401 })]]));
    expect(await w.sync.syncAccount(w.ws, a.id)).toMatchObject({ ok: false, reconnect: true });
    // reconnect through the real flow, then a 500
    await connectGoogle();
    w.db().prepare("DELETE FROM jobs").run();
    w.use(mockFetch([[/calendar\/v3/, () => new Response("{}", { status: 500 })]]));
    const j = w.jobs.enqueue(w.ws, "connector.sync", { accountId: a.id }, { now: NOW });
    const done = await w.jobs.runOne({ now: () => NOW });
    expect(done!.id).toBe(j.id);
    expect(done!.status).toBe("queued"); // will retry
    expect(done!.lastError).toMatch(/did not finish/);
  });

  it("mirror tags: the [Client] prefix tags the meeting in memory; the title itself is never stored", async () => {
    const m = memorySink();
    w.sinks.setCalendarSink(m.sink as any);
    const a = await connectGoogle();
    w.accounts.updateSettings(a, { settings: { mirrorTags: true } });
    const fx = mockFetch([[/calendar\/v3/, () => ({ items: [{ id: "m1", status: "confirmed", summary: "[Acme] Sprint review with Bob Client", start: { dateTime: iso(T1) }, end: { dateTime: iso(T1 + 3_600_000) }, attendees: [{ email: "mike@x.com", self: true }] }], nextSyncToken: "s" })]]);
    w.use(fx);
    await w.sync.syncAccount(w.ws, a.id);
    expect(new URL(fx.calls[0].url).searchParams.get("fields")).toContain("summary");
    expect(m.rows.get(a.id)!.get("m1")).toMatchObject({ clientHint: "Acme", internal: true });
    expect(JSON.stringify([...m.rows.values()].map((x) => [...x.values()])) + dump()).not.toMatch(/Sprint review|Bob Client/);
  });

  it("a client-tagged account (D14) tags every meeting to that client", async () => {
    const m = memorySink();
    w.sinks.setCalendarSink(m.sink as any);
    const r = await w.connect("mike", "google_calendar", { ...GOOGLE_TOKEN, id_token: jwt({ sub: "g-client", hd: "client.com" }) }, { start: "?clientTag=Acme" });
    expect(r.callback!.status).toBe(302);
    const a = w.accounts.listAccounts(w.ws).find((x) => x.externalId === "g-client")!;
    expect(a.clientTag).toBe("Acme");
    w.use(mockFetch([[/calendar\/v3/, () => ({ items: [{ id: "c1", status: "confirmed", start: { dateTime: iso(T1) }, end: { dateTime: iso(T1 + 1000) }, attendees: [{ email: "mike@client.com", self: true }, { email: "x@client.com" }] }], nextSyncToken: "s" })]]));
    await w.sync.syncAccount(w.ws, a.id);
    expect(m.rows.get(a.id)!.get("c1")).toMatchObject({ clientHint: "Acme", internal: false });
  });
});

describe("Outlook / Teams calendar (Microsoft Graph)", () => {
  const MS_TOKEN = { access_token: "ms-at", refresh_token: "ms-rt", expires_in: 3600 };
  const GRAPH = "https://graph.microsoft.com";
  const connectMs = async () => {
    const r = await w.connect("mike", "microsoft_calendar", MS_TOKEN, { extraRoutes: [[/graph\.microsoft\.com\/v1\.0\/me/, () => ({ id: "ms-user-1", mail: "mike@x.com" })]] });
    expect(r.callback!.headers.get("location")).toContain("connected=microsoft_calendar");
    return w.accounts.listAccounts(w.ws, { connector: "microsoft_calendar" })[0];
  };
  const ev = (id: string, start: number, extra: object = {}) => ({ id, subject: "Salary review", start: { dateTime: iso(start).replace("Z", "0000"), timeZone: "UTC" }, end: { dateTime: iso(start + 3_600_000).replace("Z", "0000"), timeZone: "UTC" }, isAllDay: false, attendees: [{ type: "required", emailAddress: { name: "Bob Client", address: "bob@client.com" } }], organizer: { emailAddress: { name: "Mike", address: "mike@x.com" } }, ...extra });

  it("the sign-in is restricted to the tenant and asks only for read access", async () => {
    w.use(mockFetch([]));
    const start = (await w.route("connectors/[id]/start")).GET;
    const s = await w.hit(start, "mike", { params: { id: "microsoft_calendar" }, headers: { accept: "application/json" } });
    const u = new URL(s.json.url);
    expect(u.pathname).toBe("/tenant-1/oauth2/v2.0/authorize");
    expect(u.searchParams.get("scope")).toBe("offline_access User.Read Calendars.Read");
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
  });

  it("follows next links to the delta link, stores metadata only, and resumes from the delta link", async () => {
    const m = memorySink();
    w.sinks.setCalendarSink(m.sink as any);
    const a = await connectMs();
    expect(a.externalDomain).toBe("x.com");
    const fx = mockFetch([
      [/calendarView\/delta\?(?!.*skip)/, () => ({ value: [ev("g1", T1)], "@odata.nextLink": `${GRAPH}/v1.0/me/calendarView/delta?skiptoken=abc` })],
      [/skiptoken=abc/, () => ({ value: [ev("g2", T1 + 5_000_000, { attendees: [] }), { id: "gx", "@removed": { reason: "deleted" } }], "@odata.deltaLink": `${GRAPH}/v1.0/me/calendarView/delta?deltatoken=d1` })],
      [/calendarView\?/, () => ({ value: [ev("g1", T1), ev("g2", T1 + 5_000_000, { attendees: [] })] })],
    ]);
    w.use(fx);
    const r = await w.sync.syncAccount(w.ws, a.id);
    expect(r).toMatchObject({ ok: true, counts: { events: 2, removed: 1 } });
    expect(fx.calls[0].headers.prefer).toContain('outlook.timezone="UTC"');
    expect(decodeURIComponent(fx.calls[0].url)).not.toContain("subject");
    const rows = m.rows.get(a.id)!;
    expect(rows.get("g1")).toEqual({ id: "g1", startMs: T1, endMs: T1 + 3_600_000, allDay: false, internal: false, attendeeCount: 2, attendeeDomains: ["client.com", "x.com"], clientHint: "client.com" });
    expect(rows.get("g2")).toMatchObject({ internal: true, attendeeCount: 1, attendeeDomains: ["x.com"] });
    expect(JSON.stringify([...rows.values()]) + dump()).not.toMatch(/Salary review|Bob Client|bob@client|mike@x/);
    expect(r.check).toMatchObject({ ok: true, counts: { microsoft: 2, digiorbit: 2 } });
    expect(w.accounts.getAccount(w.ws, a.id)!.cursor).toEqual({ deltaLink: `${GRAPH}/v1.0/me/calendarView/delta?deltatoken=d1` });

    const fx2 = mockFetch([[/deltatoken=d1/, () => ({ value: [{ id: "g1", "@removed": { reason: "deleted" } }], "@odata.deltaLink": `${GRAPH}/v1.0/me/calendarView/delta?deltatoken=d2` })], [/calendarView\?/, () => ({ value: [ev("g2", T1 + 5_000_000, { attendees: [] })] })]]);
    w.use(fx2);
    await w.sync.syncAccount(w.ws, a.id);
    expect(fx2.calls[0].url).toContain("deltatoken=d1");
    expect([...rows.keys()]).toEqual(["g2"]);
  });

  it("never sends the token to a link that is not on Graph (a tampered cursor is ignored)", async () => {
    const a = await connectMs();
    w.db().prepare("UPDATE connector_accounts SET cursor_json = ? WHERE id = ?").run(JSON.stringify({ deltaLink: "https://evil.example/steal" }), a.id);
    const fx = mockFetch([[/calendarView/, () => ({ value: [], "@odata.deltaLink": `${GRAPH}/v1.0/me/calendarView/delta?deltatoken=ok` })]]);
    w.use(fx);
    await w.sync.syncAccount(w.ws, a.id);
    expect(fx.calls.every((c) => c.url.startsWith(GRAPH))).toBe(true);
  });

  it("a 401 means reconnect", async () => {
    const a = await connectMs();
    w.use(mockFetch([[/calendarView/, () => new Response("{}", { status: 401 })]]));
    expect(await w.sync.syncAccount(w.ws, a.id)).toMatchObject({ ok: false, reconnect: true });
  });
});
