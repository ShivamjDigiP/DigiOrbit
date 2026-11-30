// /api/calendar/*: who may read and change what, plus the facts and the client/project view the calendar feeds.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CLIENT_ICS, OWN_ICS, SECRET_TITLE } from "./calendar-fixtures";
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

async function connectAcme() {
  const client = W.cal.saveClient(W.wsA, "u_ada", { name: "Acme", domains: ["acme-client.com"] });
  const s = W.link("ics", URLS.client, client.id);
  await W.cal.syncSource(W.wsA, s.id);
  return { client, s };
}

describe("sources", () => {
  it("connecting needs sign-in, validates the address (https only, no private hosts) and queues the first sync", async () => {
    const noCookie = await W.R.sources.POST(new Request("http://localhost/x", { method: "POST", headers: { host: "localhost" }, body: "{}" }));
    expect(noCookie.status).toBe(401);
    for (const url of ["http://calendar.example.com/a.ics", "https://127.0.0.1/a.ics", "https://169.254.169.254/latest", "https://localhost/a.ics", "nonsense"]) {
      const r = await W.call(W.R.sources.POST, "bea", { body: { kind: "ics", url } });
      expect(r.status, url).toBe(400);
    }
    expect((await W.call(W.R.sources.POST, "bea", { body: { kind: "ics" } })).status).toBe(400);
    expect((await W.call(W.R.sources.POST, "bea", { body: { kind: "google" } })).json.error).toMatch(/not set up/);
    const ok = await W.call(W.R.sources.POST, "bea", { body: { kind: "ics", url: URLS.client, label: "Acme calendar" } });
    expect(ok.status).toBe(201);
    expect(ok.json.source).toMatchObject({ kind: "ics", label: "Acme calendar", host: "calendar.example.com", status: "new" });
    expect(ok.text).not.toContain("SECRETTOKEN");
    const job = await W.jobs.runOne({ id: ok.json.job.id });
    expect(job).toMatchObject({ status: "done", result: { ok: true, imported: 3 } });
  });

  it("lists ONLY the caller's own calendars: a manager, HR and an admin do not see a report's address or even that it exists", async () => {
    await connectAcme();
    const mine = await W.call(W.R.sources.GET, "bea");
    expect(mine.json.sources).toHaveLength(1);
    for (const who of ["mike", "hana", "ada", "pete", "bob"] as const) {
      const r = await W.call(W.R.sources.GET, who);
      expect(r.status).toBe(200);
      expect(r.json.sources, who).toEqual([]);
      expect(r.text).not.toContain("calendar.example.com");
    }
  });

  it("unlinking: the owner can, nobody else can, and the meetings go with it", async () => {
    const { s } = await connectAcme();
    expect((await W.call(W.R.source.DELETE, "mike", { params: { id: s.id } })).status).toBe(404);
    expect((await W.call(W.R.source.DELETE, "ada", { params: { id: s.id } })).status).toBe(404);
    expect(W.countMeetings()).toBe(3);
    const r = await W.call(W.R.source.DELETE, "bea", { params: { id: s.id } });
    expect(r).toMatchObject({ status: 200, json: { ok: true, meetingsRemoved: 3 } });
    expect(W.countMeetings()).toBe(0);
  });

  it("sync now: only for your own calendar, and ?wait=1 answers with the outcome", async () => {
    const { s } = await connectAcme();
    expect((await W.call(W.R.sync.POST, "mike", { method: "POST", params: { id: s.id } })).status).toBe(404);
    const r = await W.call(W.R.sync.POST, "bea", { method: "POST", params: { id: s.id }, query: "wait=1" });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ ok: true });
    expect((await W.call(W.R.sync.POST, "bea", { method: "POST", params: { id: s.id } })).status).toBe(202);
  });
});

describe("meetings", () => {
  it("follows the person-page rule: self, reporting chain, HR and admin may read; a peer and another org may not", async () => {
    await connectAcme();
    const get = (who: Parameters<typeof W.call>[1], q = `personId=${W.P.bea}&from=0&to=${NOW}`) => W.call(W.R.meetings.GET, who, { query: q });
    const own = await get("bea");
    expect(own.status).toBe(200);
    expect(own.json.meetings).toHaveLength(3);
    expect((await W.call(W.R.meetings.GET, "bea", { query: "days=0" })).json.meetings).toHaveLength(3); // no personId = own
    for (const who of ["mike", "hana", "ada"] as const) expect((await get(who)).status, who).toBe(200);
    expect((await get("pete")).status).toBe(403);
    expect((await get("bob")).status).toBe(403);
  });

  it("returns durations, counts, client tags and domains, and never a title or a name by default", async () => {
    const { client } = await connectAcme();
    const r = await W.call(W.R.meetings.GET, "mike", { query: `personId=${W.P.bea}&days=0` });
    const m = r.json.meetings.find((x: any) => x.durationMin === 45);
    expect(m).toMatchObject({ clientId: client.id, clientName: "Acme", scope: "external", attendeeCount: 4, attendeeDomains: ["acme-client.com", "digi.com"], title: null });
    expect(r.text).not.toContain(SECRET_TITLE);
    expect(r.text).not.toMatch(/alice|olivia|bob@/i);
    expect(Object.keys(m).sort()).toEqual(["allDay", "attendeeCount", "attendeeDomains", "clientId", "clientName", "durationMin", "endAt", "id", "personId", "scope", "startAt", "title", "via"]);
  });

  it("a period filter keeps to the dates asked for", async () => {
    await connectAcme();
    const r = await W.call(W.R.meetings.GET, "bea", { query: `from=${Date.UTC(2026, 10, 9)}&to=${Date.UTC(2026, 10, 11)}` });
    expect(r.json.meetings).toHaveLength(1);
    expect(r.json.meetings[0].durationMin).toBe(45);
  });
});

describe("clients, tags, settings and health", () => {
  it("only admins and leadership change clients; everyone can list them; domains are validated; names are unique", async () => {
    expect((await W.call(W.R.clients.POST, "bea", { body: { name: "Acme" } })).status).toBe(403);
    expect((await W.call(W.R.clients.POST, "mike", { body: { name: "Acme" } })).status).toBe(403);
    const ok = await W.call(W.R.clients.POST, "ada", { body: { name: "Acme", domains: ["Acme-Client.com"] } });
    expect(ok.status).toBe(201);
    expect(ok.json.client.domains).toEqual(["acme-client.com"]);
    expect((await W.call(W.R.clients.POST, "ada", { body: { name: "acme" } })).status).toBe(400);
    expect((await W.call(W.R.clients.POST, "ada", { body: { name: "Bad", domains: ["not a domain"] } })).status).toBe(400);
    expect((await W.call(W.R.clients.GET, "bea")).json.clients).toHaveLength(1);
    expect((await W.call(W.R.clients.GET, "bob")).json.clients).toHaveLength(0); // another org sees nothing
    const id = ok.json.client.id;
    expect((await W.call(W.R.client.PATCH, "ada", { method: "PATCH", params: { id }, body: { name: "Acme Ltd", domains: ["acme-client.com", "acme.io"] } })).json.client).toMatchObject({ name: "Acme Ltd" });
    expect((await W.call(W.R.client.DELETE, "bob", { method: "DELETE", params: { id } })).status).toBe(404);
    expect((await W.call(W.R.client.DELETE, "ada", { method: "DELETE", params: { id } })).status).toBe(200);
    expect(W.audit.listAudit(W.wsA).map((a) => a.action)).toEqual(expect.arrayContaining(["calendar.client.save", "calendar.client.delete"]));
  });

  it("a person manages only their own tag patterns", async () => {
    const c = (await W.call(W.R.clients.POST, "ada", { body: { name: "Acme" } })).json.client;
    const t = await W.call(W.R.tags.POST, "bea", { body: { clientId: c.id, pattern: "[Acme]" } });
    expect(t.status).toBe(201);
    expect((await W.call(W.R.tags.POST, "bea", { body: { clientId: c.id, pattern: "[acme]" } })).status).toBe(400); // duplicate
    expect((await W.call(W.R.tags.GET, "bea")).json.tags).toHaveLength(1);
    expect((await W.call(W.R.tags.GET, "mike")).json.tags).toHaveLength(0);
    expect((await W.call(W.R.tag.DELETE, "mike", { method: "DELETE", params: { id: t.json.tag.id } })).status).toBe(404);
    expect((await W.call(W.R.tag.DELETE, "bea", { method: "DELETE", params: { id: t.json.tag.id } })).status).toBe(200);
  });

  it("the titles setting is readable by everyone, off by default, and changed only by an admin (audited)", async () => {
    expect((await W.call(W.R.settings.GET, "bea")).json).toMatchObject({ storeTitles: false });
    expect((await W.call(W.R.settings.PATCH, "mike", { method: "PATCH", body: { storeTitles: true } })).status).toBe(403);
    expect((await W.call(W.R.settings.PATCH, "ada", { method: "PATCH", body: { storeTitles: true, internalDomains: ["digi.com"] } })).json).toMatchObject({ storeTitles: true, internalDomains: ["digi.com"] });
    expect(W.audit.listAudit(W.wsA).some((a) => a.action === "calendar.titles.on")).toBe(true);
  });

  it("health shows counts and states for admins only, never addresses or names", async () => {
    await connectAcme();
    expect((await W.call(W.R.health.GET, "bea")).status).toBe(403);
    const r = await W.call(W.R.health.GET, "ada");
    expect(r.json).toMatchObject({ sources: 1, byStatus: { ok: 1 }, withErrors: 0, googleConfigured: false });
    expect(r.text).not.toMatch(/calendar\.example|Bea/);
  });
});

describe("what the calendar feeds", () => {
  it("the BDE's facts carry the client-meeting count and hours with the period; developers carry none; a manager carries the block", async () => {
    await connectAcme();
    const { getPersonFacts } = await import("../modules/signals/facts");
    const period = { now: NOW, days: 30, scoreDays: 30, from: null, to: null };
    const f = getPersonFacts(W.ctxOf("mike"), W.P.bea, period);
    const fact = f.facts.find((x) => x.key === "meetings.client")!;
    expect(fact).toMatchObject({ value: 2, unit: "meetings", syncedAt: NOW });
    expect(fact.howCounted).toMatch(/1\.8 hours/); // 60 + 45 minutes
    expect(fact.exclusions).toEqual([{ label: "All-day calendar entries", count: 1 }]);
    expect(f.meetings).toMatchObject({ meetings: 2, clientMeetings: 2, clientHours: 1.8, externalMeetings: 2, allDayLeftOut: 1, calendars: 1 });
    expect(f.meetings!.clients).toEqual([{ clientId: expect.any(String), name: "Acme", meetings: 2, hours: 1.8 }]);
    expect(f.meetings!.recent.map((r) => r.startAt)).toEqual([Date.UTC(2026, 10, 10, 14), Date.UTC(2026, 10, 6, 4)]);
    expect(JSON.stringify(f)).not.toContain(SECRET_TITLE);
    // a shorter period leaves older meetings out
    const short = getPersonFacts(W.ctxOf("mike"), W.P.bea, { ...period, days: 5, from: Date.UTC(2026, 10, 9), to: NOW });
    expect(short.meetings).toMatchObject({ clientMeetings: 1, clientHours: 0.8 });
    // a developer has no meetings block; a manager has one (null until a calendar is synced)
    expect("meetings" in getPersonFacts(W.ctxOf("pete"), W.P.pete, period)).toBe(false);
    expect(getPersonFacts(W.ctxOf("ada"), W.P.mike, period).meetings).toBeNull();
  });

  it("before anything is synced the fact is 'not collected yet', never 0", async () => {
    const { getPersonFacts } = await import("../modules/signals/facts");
    const f = getPersonFacts(W.ctxOf("bea"), W.P.bea, { now: NOW, days: 30, scoreDays: 30, from: null, to: null });
    expect(f.facts.find((x) => x.key === "meetings.client")).toMatchObject({ value: null, syncedAt: null });
    expect(f.meetings).toBeNull();
  });

  it("a meeting on a client calendar shows on that client's project data, for the people the viewer may see", async () => {
    const { client } = await connectAcme();
    const projectId = "proj_acme";
    W.db.prepare("INSERT INTO projects (id, workspace_id, name, created_at) VALUES (?, ?, 'Acme app', ?)").run(projectId, W.wsA, NOW);
    W.cal.saveClient(W.wsA, "u_ada", { name: "Acme", domains: ["acme-client.com"], projectId }, client.id);
    // Pete's own calendar also holds an Acme meeting, but Pete is not in Mike's chain
    W.served.set("https://calendar.example.com/ical/SECRETTOKEN-pete/basic.ics", CLIENT_ICS);
    const ps = W.cal.createSource({ workspaceId: W.wsA, personId: W.P.pete, userId: "u_pete" }, { kind: "ics", url: "https://calendar.example.com/ical/SECRETTOKEN-pete/basic.ics", clientId: client.id });
    await W.cal.syncSource(W.wsA, ps.id);

    const q = "days=0";
    const asHr = await W.call(W.R.projectMeetings.GET, "hana", { params: { id: projectId }, query: q });
    expect(asHr.json).toMatchObject({ meetings: 4, scope: { clientName: "Acme", projectId } });
    expect(asHr.json.people.map((p: any) => p.name)).toEqual(["Bea Seller", "Pete Dev"]); // A to Z, plain counts
    expect(asHr.json.people[0]).toMatchObject({ meetings: 2, hours: 1.8 });
    const asMike = await W.call(W.R.projectMeetings.GET, "mike", { params: { id: projectId }, query: q });
    expect(asMike.json).toMatchObject({ meetings: 2 });
    expect(asMike.json.people.map((p: any) => p.name)).toEqual(["Bea Seller"]);
    expect(asMike.json.recent.every((m: any) => m.personId === W.P.bea)).toBe(true);
    expect((await W.call(W.R.projectMeetings.GET, "bea", { params: { id: projectId }, query: q })).status).toBe(403); // team screens only
    expect((await W.call(W.R.clientMeetings.GET, "hana", { params: { id: client.id }, query: q })).json.meetings).toBe(4);
    expect((await W.call(W.R.clientMeetings.GET, "bob", { params: { id: client.id }, query: q })).status).toBe(404);
    expect((await W.call(W.R.projectMeetings.GET, "hana", { params: { id: "nope" }, query: q })).status).toBe(404);
  });
});

describe("misc", () => {
  it("a calendar from another org never shows up", async () => {
    await connectAcme();
    expect(W.cal.listMeetings(W.ctxOf("bob"), { personId: W.P.bob }).length).toBe(0);
    expect(() => W.cal.listMeetings(W.ctxOf("bob"), { personId: W.P.bea })).toThrow();
    expect(DAY).toBeGreaterThan(0);
  });
});
