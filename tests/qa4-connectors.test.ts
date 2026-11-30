import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { clearEnv, cworld, DAY, jwt, mockFetch, NOW, slackSigned, type CWorld } from "./connectors-world";

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {} }));

// QA of Stage 4 (connectors). Tests marked it.fails document a CONFIRMED defect: they pass while it exists and turn red the day it
// is fixed (then change it.fails to it). Everything else is a hardening check that holds today.

let w: CWorld;
beforeEach(async () => {
  w = await cworld();
});
afterEach(() => {
  delete process.env.DATA_KEY;
  w.deps.setConnectorDeps(null);
  w.sinks.setCalendarSink(null);
  clearEnv();
});

const iso = (ms: number) => new Date(ms).toISOString();
const GOOGLE_TOKEN = { access_token: "at-SECRET-1", refresh_token: "rt-SECRET-1", expires_in: 3600, id_token: jwt({ sub: "g-1", hd: "x.com" }) };
const SLACK_TOKEN = { ok: true, access_token: "xoxb-SECRET-1", token_type: "bot", team: { id: "T1", name: "Acme" }, bot_user_id: "UBOT" };
const EMAILS: Record<string, string> = { UMIKE: "mike@x.com", UELLA: "ella@x.com" };
const T1 = NOW - DAY;
const googleEvents = {
  items: [
    { id: "e1", status: "confirmed", summary: "Secret planning", start: { dateTime: iso(T1) }, end: { dateTime: iso(T1 + 3_600_000) }, attendees: [{ email: "mike@x.com", self: true }, { email: "bob@client.com", displayName: "Bob Client" }] },
  ],
  nextSyncToken: "sync-1",
};

function slackFx() {
  return mockFetch([
    [/slack\.com\/api\/users\.info/, (c) => {
      const u = new URLSearchParams(c.body).get("user")!;
      return EMAILS[u] ? { ok: true, user: { id: u, profile: { email: EMAILS[u] } } } : { ok: false, error: "user_not_found" };
    }],
    [/slack\.com\/api\/auth\.test/, () => ({ ok: true, team_id: "T1" })],
    [/slack\.com\/api\/chat\./, () => ({ ok: true })],
    [/slack\.com\/api\/auth\.revoke/, () => ({ ok: true })],
  ]);
}
async function installSlack(settings: object = {}) {
  const r = await w.connect("ada", "slack", SLACK_TOKEN);
  expect(r.callback!.status).toBe(302);
  const a = w.accounts.listAccounts(w.ws, { connector: "slack" })[0];
  w.use(slackFx());
  if (Object.keys(settings).length) w.accounts.updateSettings(a, { settings });
  return w.accounts.getAccount(w.ws, a.id)!;
}
async function command(text: string, user = "UMIKE", ts = Math.floor(NOW / 1000)) {
  const body = new URLSearchParams({ team_id: "T1", user_id: user, command: "/kudos", text }).toString();
  const h = (await w.route("connectors/slack/commands")).POST;
  return w.hit(h, null, { method: "POST", body, headers: { "content-type": "application/x-www-form-urlencoded", ...slackSigned(body, ts) } });
}
const kudosCount = () => Number((w.db().prepare("SELECT COUNT(*) AS n FROM kudos").get() as { n: number }).n);

describe("QA4 Google Calendar reaches the meetings tables", () => {
  // CONFIRMED BLOCKER (integration gap). Nothing in the app calls setCalendarSink() or registerCalendarProvider(): the connectors
  // module hands events to a sink that is never registered ("The calendar store is not connected yet, so meetings were counted but
  // not saved"), and a calendar_sources row of kind "google" has no provider. A connected Google or Outlook calendar therefore
  // collects nothing that the person page, the client views or the recognition detectors can see, while health says "Healthy".
  it("a connected Google calendar produces meetings for the person (no test double for the sink)", async () => {
    await import("@/modules/calendar");
    await import("@/modules/jobs/worker");
    const r = await w.connect("mike", "google_calendar", GOOGLE_TOKEN);
    expect(r.callback!.status).toBe(302);
    const a = w.accounts.listAccounts(w.ws, { connector: "google_calendar", personId: w.P.mike })[0];
    w.use(mockFetch([[/googleapis\.com\/calendar\/v3/, () => googleEvents]]));
    const out = await w.sync.syncAccount(w.ws, a.id);
    expect(out.ok).toBe(true);
    const n = Number((w.db().prepare("SELECT COUNT(*) AS n FROM meetings WHERE person_id = ?").get(w.P.mike) as { n: number }).n);
    expect(n).toBe(1);
  });

  it("unlinking a Google account is reflected where meetings are read (a sink is registered by the app itself)", async () => {
    await import("@/modules/calendar");
    await import("@/modules/jobs/worker");
    expect(w.sinks.calendarSink()).not.toBeNull();
  });
});

describe("QA4 tokens and secrets never leave the server", () => {
  it("no token appears in any API answer, the audit log, the jobs table or an error after connect, sync, patch and unlink", async () => {
    await import("@/modules/jobs/worker");
    process.env.DATA_KEY = Buffer.alloc(32, 9).toString("base64"); // as in production; without a key tokens are stored in the clear (dev only)
    const seen: string[] = [];
    const r = await w.connect("mike", "google_calendar", GOOGLE_TOKEN);
    seen.push(r.callback!.text, r.callback!.headers.get("location") ?? "");
    const a = w.accounts.listAccounts(w.ws, { connector: "google_calendar", personId: w.P.mike })[0];
    w.use(mockFetch([[/googleapis\.com\/calendar\/v3/, () => googleEvents], [/oauth2\.googleapis\.com\/revoke/, () => ({})]]));
    await w.sync.syncAccount(w.ws, a.id);
    const list = (await w.route("connectors")).GET;
    seen.push((await w.hit(list, "mike")).text, (await w.hit(list, "ada")).text);
    const patch = (await w.route("connectors/accounts/[id]")).PATCH;
    seen.push((await w.hit(patch, "mike", { method: "PATCH", params: { id: a.id }, body: { label: "x", settings: { mirrorTags: true } } })).text);
    const all = JSON.stringify(["audit_log", "jobs", "connector_accounts"].flatMap((t) => { try { return [w.db().prepare(`SELECT * FROM ${t}`).all()]; } catch { return []; } }).map((rows) => (rows as Record<string, unknown>[]).map((row) => { const rest = { ...(row as Record<string, unknown>) }; delete rest.tokens_sealed; return rest; })));
    for (const s of ["at-SECRET-1", "rt-SECRET-1", "gsecret"]) {
      expect(seen.join("\n"), s).not.toContain(s);
      expect(all, s).not.toContain(s);
    }
    const sealed = (w.db().prepare("SELECT tokens_sealed FROM connector_accounts WHERE id = ?").get(a.id) as { tokens_sealed: string }).tokens_sealed;
    expect(sealed).not.toContain("at-SECRET-1"); // sealed, not plain
  });

  it("another person, even a manager, cannot change or unlink someone else's calendar account (404); an admin can, and it is audited", async () => {
    await w.connect("ella", "google_calendar", { ...GOOGLE_TOKEN, id_token: jwt({ sub: "g-ella", hd: "x.com" }) });
    const a = w.accounts.listAccounts(w.ws, { connector: "google_calendar", personId: w.P.ella })[0];
    const patch = (await w.route("connectors/accounts/[id]")).PATCH;
    const del = (await w.route("connectors/accounts/[id]")).DELETE;
    expect((await w.hit(patch, "mike", { method: "PATCH", params: { id: a.id }, body: { label: "mine now" } })).status).toBe(404); // her manager
    expect((await w.hit(del, "pete", { method: "DELETE", params: { id: a.id } })).status).toBe(404);
    const list = (await w.route("connectors")).GET;
    const mine = (await w.hit(list, "mike")).json.items.flatMap((i: any) => i.accounts);
    expect(mine.map((x: any) => x.id)).not.toContain(a.id);
    w.use(mockFetch([[/oauth2\.googleapis\.com\/revoke/, () => ({})]]));
    expect((await w.hit(del, "ada", { method: "DELETE", params: { id: a.id } })).status).toBe(200);
    expect(w.mods.audit.listAudit(w.ws).map((e: any) => e.action)).toContain("connector.unlinked");
  });
});

describe("QA4 OAuth state, CSRF and redirects", () => {
  it("a state cookie minted for one connector or one person cannot finish another connection, and a forged cookie is refused", async () => {
    const start = (await w.route("connectors/[id]/start")).GET;
    const cb = (await w.route("connectors/[id]/callback")).GET;
    const s = await w.hit(start, "ada", { path: "/api/connectors/slack/start", params: { id: "slack" }, headers: { accept: "application/json" } });
    const cookie = String(s.headers.get("set-cookie")).split(";")[0];
    const state = new URL(s.json.url).searchParams.get("state");
    w.use(mockFetch([[/./, () => GOOGLE_TOKEN]]));
    const wrongConnector = await w.hit(cb, "ada", { path: `/api/connectors/google_calendar/callback?code=c&state=${state}`, params: { id: "google_calendar" }, headers: { cookie } });
    expect(wrongConnector.headers.get("location")).toContain("error=");
    expect(wrongConnector.headers.get("location")).not.toContain("connected=");
    const otherPerson = await w.hit(cb, "mike", { path: `/api/connectors/slack/callback?code=c&state=${state}`, params: { id: "slack" }, headers: { cookie } });
    expect(otherPerson.headers.get("location")).toContain("error=");
    const forged = await w.hit(cb, "ada", { path: `/api/connectors/slack/callback?code=c&state=abc`, params: { id: "slack" }, headers: { cookie: `px_conn_oauth=${Buffer.from("{}").toString("base64url")}.AAAA` } });
    expect(forged.headers.get("location")).toContain("error=");
    expect(w.accounts.listAccounts(w.ws)).toEqual([]);
  });

  it("the return address comes from APP_URL (never from the request) when it is set, and always points at our own two pages", async () => {
    process.env.APP_URL = "https://digiorbit.example.com";
    try {
      const cb = (await w.route("connectors/[id]/callback")).GET;
      const r = await w.hit(cb, "mike", { path: "/api/connectors/google_calendar/callback?error=access_denied", params: { id: "google_calendar" }, headers: { "x-forwarded-host": "evil.example.org" } });
      expect(r.status).toBe(302);
      expect(r.headers.get("location")).toMatch(/^https:\/\/digiorbit\.example\.com\/connections\?error=/);
    } finally {
      delete process.env.APP_URL;
    }
  });

  it("an unknown or prototype-looking connector id is a 404, never a crash", async () => {
    const start = (await w.route("connectors/[id]/start")).GET;
    for (const id of ["nope", "__proto__", "constructor", "toString"]) expect((await w.hit(start, "mike", { path: `/api/connectors/${id}/start`, params: { id } })).status, id).toBe(404);
  });
});

describe("QA4 not-configured connectors never answer 500", () => {
  it("with no keys on the server every route answers a plain 4xx/3xx, and health says not configured", async () => {
    clearEnv();
    const ids = ["google_calendar", "microsoft_calendar", "slack", "figma"];
    const start = (await w.route("connectors/[id]/start")).GET;
    const cb = (await w.route("connectors/[id]/callback")).GET;
    for (const id of ids) {
      for (const who of ["mike", "ada"] as const) {
        const s = await w.hit(start, who, { path: `/api/connectors/${id}/start`, params: { id } });
        expect(s.status, `start ${id} ${who}`).toBeLessThan(500);
        const c = await w.hit(cb, who, { path: `/api/connectors/${id}/callback?code=x&state=y`, params: { id } });
        expect(c.status, `callback ${id} ${who}`).toBeLessThan(500);
      }
    }
    const list = (await w.route("connectors")).GET;
    const items = (await w.hit(list, "ada")).json.items as { configured: boolean; health: { state: string } }[];
    expect(items.every((i) => !i.configured && i.health.state === "not_configured")).toBe(true);
    for (const p of ["commands", "events"]) {
      const body = "{}";
      const h = (await w.route(`connectors/slack/${p}`)).POST;
      expect((await w.hit(h, null, { method: "POST", body, headers: slackSigned(body) })).status).toBe(503);
    }
  });

  it("a queued sync for an account whose keys were removed is skipped quietly, not retried forever", async () => {
    await w.connect("mike", "google_calendar", GOOGLE_TOKEN);
    const a = w.accounts.listAccounts(w.ws, { connector: "google_calendar" })[0];
    clearEnv();
    const r = await w.sync.syncAccount(w.ws, a.id);
    expect(r).toMatchObject({ ok: true, skipped: "not_configured" });
  });
});

describe("QA4 public Slack routes", () => {
  it("only the exact two paths skip the session; look-alikes, trailing paths and other methods' paths do not", async () => {
    const { proxy } = await import("../proxy");
    const open = (p: string) => proxy(new NextRequest(`http://localhost${p}`, { method: "POST" })).headers.get("x-middleware-next") === "1";
    expect(open("/api/connectors/slack/commands")).toBe(true);
    expect(open("/api/connectors/slack/events")).toBe(true);
    for (const p of ["/api/connectors/slack/events/x", "/api/connectors/slack/commandsx", "/api/connectors/slack/start", "/api/connectors/slack/callback", "/api/connectors/slack", "/api/connectors/accounts/x/sync", "/api/calendar/sources", "/api/calendar/meetings", "/api/connectors/slack/events/../start"]) expect(open(p), p).toBe(false);
  });

  it("a signature is bound to the exact body: changing one byte, the timestamp or the secret is refused, and the body is never parsed before it is verified", async () => {
    await installSlack();
    const body = JSON.stringify({ type: "url_verification", challenge: "c1" });
    const h = (await w.route("connectors/slack/events")).POST;
    const ok = await w.hit(h, null, { method: "POST", body, headers: slackSigned(body) });
    expect(ok.json).toEqual({ challenge: "c1" });
    const sig = slackSigned(body);
    expect((await w.hit(h, null, { method: "POST", body: body.replace("c1", "c2"), headers: sig })).status).toBe(401);
    expect((await w.hit(h, null, { method: "POST", body, headers: { ...sig, "x-slack-request-timestamp": String(Number(sig["x-slack-request-timestamp"]) + 1) } })).status).toBe(401);
    expect((await w.hit(h, null, { method: "POST", body, headers: slackSigned(body, undefined, "other-secret" as never) })).status).toBe(401);
    expect((await w.hit(h, null, { method: "POST", body: "{not json", headers: slackSigned("{not json") })).status).toBe(400);
    expect((await w.hit(h, null, { method: "POST", body: "{not json", headers: { "x-slack-request-timestamp": "1", "x-slack-signature": "v0=x" } })).status).toBe(401);
  });

  it("/kudos from Slack cannot get around the server-side limits (2 to one person, 5 a week) however many signed requests arrive", async () => {
    await installSlack();
    for (let i = 0; i < 6; i++) await command(`<@UELLA> thanks number ${i}`);
    expect(kudosCount()).toBe(2); // per-person limit holds
  });

  // CONFIRMED (minor). A signed slash command can be replayed for 5 minutes (Slack's window) and each replay sends another kudos,
  // because nothing remembers the command (trigger_id). Needs a captured request, and the limits still apply, so this only
  // wastes the sender's allowance; deduplicating on trigger_id (as the event path does with event_id) would close it.
  it("a replayed identical signed /kudos request sends one kudos, not two", async () => {
    await installSlack();
    const body = new URLSearchParams({ team_id: "T1", user_id: "UMIKE", command: "/kudos", text: "<@UELLA> thanks", trigger_id: "13345224609.738474920.8088930838d88f008e0" }).toString();
    const h = (await w.route("connectors/slack/commands")).POST;
    const headers = { "content-type": "application/x-www-form-urlencoded", ...slackSigned(body) };
    await w.hit(h, null, { method: "POST", body, headers });
    await w.hit(h, null, { method: "POST", body, headers });
    expect(kudosCount()).toBe(1);
  });
});

describe("QA4 Slack activity counts", () => {
  const msg = (id: string) => ({ type: "event_callback", team_id: "T1", event_id: id, event: { type: "message", user: "UMIKE", text: "roadmap talk", channel: "C-private", ts: "1764500000.0001", event_ts: String(NOW / 1000) } });
  async function send(p: object) {
    const body = JSON.stringify(p);
    return w.hit((await w.route("connectors/slack/events")).POST, null, { method: "POST", body, headers: { "content-type": "application/json", ...slackSigned(body) } });
  }
  const counts = () => Number((w.db().prepare("SELECT COUNT(*) AS n FROM connector_activity").get() as { n: number }).n);

  // CONFIRMED (major, privacy). Turning "count Slack messages" OFF only stops new counts. Titles work the other way round (turning
  // them off deletes what was kept), and the screen's own wording for titles promises it; for counts the per-person daily numbers
  // already collected stay in connector_activity until the account is unlinked.
  it("switching activity counts off deletes the per-person counts already kept", async () => {
    const a = await installSlack({ activityCounts: true });
    await send(msg("M1"));
    expect(counts()).toBe(1);
    w.accounts.updateSettings(a, { settings: { activityCounts: false } });
    expect(counts()).toBe(0);
  });

  it("unlinking Slack deletes the counts and the remembered events, and a later message event does nothing", async () => {
    const a = await installSlack({ activityCounts: true });
    await send(msg("M1"));
    expect(counts()).toBe(1);
    const del = (await w.route("connectors/accounts/[id]")).DELETE;
    expect((await w.hit(del, "ada", { method: "DELETE", params: { id: a.id } })).status).toBe(200);
    expect(counts()).toBe(0);
    await send(msg("M2"));
    expect(counts()).toBe(0);
  });
});
