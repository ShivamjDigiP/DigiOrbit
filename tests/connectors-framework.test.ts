import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearEnv, cworld, jwt, mockFetch, NOW, type CWorld } from "./connectors-world";

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {} }));

let w: CWorld;
beforeEach(async () => {
  w = await cworld();
});
afterEach(() => {
  w.deps.setConnectorDeps(null);
  clearEnv();
});

const GOOGLE_TOKEN = { access_token: "at-1", refresh_token: "rt-1", expires_in: 3600, id_token: jwt({ sub: "g-1", email: "mike@x.com", hd: "x.com", email_verified: true }) };

describe("privacy: what the connector tables can hold", () => {
  it("no table of this module has a title, body, text, attendee name or e-mail column", () => {
    const tables = (w.db().prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'connector_%'").all() as { name: string }[]).map((t) => t.name);
    expect(tables.sort()).toEqual(["connector_accounts", "connector_activity", "connector_seen"]);
    const cols = tables.flatMap((t) => (w.db().prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => `${t}.${c.name}`));
    const banned = /title|subject|summary|body|text|message|content|description|attendee|email|mail|handle|display_name|(^|\.)name$|location|note/i;
    expect(cols.filter((c) => banned.test(c))).toEqual([]);
  });

  it("settings drop any key that is not a known switch (no 'store titles' flag can be smuggled in)", async () => {
    const { cleanSettings } = w.accounts;
    expect(cleanSettings({ storeTitles: true, activityCounts: true, channelId: "C123ABC", kudosEmoji: ":Tada:", projectIds: ["1", "bad id!", "2"], mirrorTags: "yes" })).toEqual({
      activityCounts: true, channelId: "C123ABC", kudosEmoji: "tada", projectIds: ["1", "2"],
    });
  });
});

describe("registry and gating", () => {
  it("collectSummary lists every connector with what it stores and never stores", async () => {
    const { collectSummary } = await import("@/modules/connectors/registry");
    const s = collectSummary(["slack"]);
    expect(s.map((x) => x.provider).sort()).toEqual(["figma", "google_calendar", "microsoft_calendar", "slack"]);
    expect(s.find((x) => x.provider === "slack")!.connected).toBe(true);
    for (const x of s) {
      expect(x.stores.length).toBeGreaterThan(0);
      expect(x.neverStores.length).toBeGreaterThan(0);
    }
    expect(s.find((x) => x.provider === "google_calendar")!.neverStores.join(" ")).toMatch(/titles/i);
    expect(s.find((x) => x.provider === "slack")!.neverStores.join(" ")).toMatch(/message text/i);
  });

  it("a connector with no env vars is 'not configured' and says so plainly; start answers 409, never throws", async () => {
    clearEnv();
    const list = (await w.route("connectors")).GET;
    const r = await w.hit(list, "ada", { path: "/api/connectors" });
    expect(r.status).toBe(200);
    const ids = r.json.items.map((i: any) => i.id);
    expect(ids).toEqual(["google_calendar", "microsoft_calendar", "slack", "figma"]);
    for (const i of r.json.items) {
      expect(i.health.state).toBe("not_configured");
      expect(i.canConnect).toBe(false);
      expect(i.health.message).toMatch(/not set up/i);
    }
    expect(r.json.items[0].missingEnv).toEqual(["GOOGLE_CAL_CLIENT_ID", "GOOGLE_CAL_CLIENT_SECRET"]);
    const start = (await w.route("connectors/[id]/start")).GET;
    const s = await w.hit(start, "ada", { path: "/api/connectors/google_calendar/start", params: { id: "google_calendar" } });
    expect(s.status).toBe(409);
    expect(s.json.error).toMatch(/not set up/i);
    expect((await w.hit(start, "ada", { params: { id: "nope" } })).status).toBe(404);
  });

  it("who sees what: everyone sees their calendars; Slack and Figma only for admins; env var names only for admins", async () => {
    const list = (await w.route("connectors")).GET;
    const mike = await w.hit(list, "mike");
    expect(mike.json.items.map((i: any) => i.id)).toEqual(["google_calendar", "microsoft_calendar"]);
    expect(mike.json.items[0].missingEnv).toEqual([]);
    expect(mike.json.items[0].health.state).toBe("not_connected");
    const ada = await w.hit(list, "ada");
    expect(ada.json.items.map((i: any) => i.id)).toEqual(["google_calendar", "microsoft_calendar", "slack", "figma"]);
    expect((await w.hit(list, null)).status).toBe(401);
  });
});

describe("connecting and the account lifecycle", () => {
  async function connectMike() {
    const r = await w.connect("mike", "google_calendar", GOOGLE_TOKEN);
    expect(r.callback!.status).toBe(302);
    expect(r.callback!.headers.get("location")).toContain("/connections?connected=google_calendar");
    return w.accounts.listAccounts(w.ws, { connector: "google_calendar" })[0];
  }

  it("the OAuth start uses PKCE, a state, the read-only scope and the redirect URI from the app address", async () => {
    w.use(mockFetch([]));
    const start = (await w.route("connectors/[id]/start")).GET;
    const s = await w.hit(start, "mike", { path: "/api/connectors/google_calendar/start", params: { id: "google_calendar" }, headers: { accept: "application/json" } });
    const u = new URL(s.json.url);
    expect(u.origin + u.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("code_challenge")).toBeTruthy();
    expect(u.searchParams.get("state")).toBeTruthy();
    expect(u.searchParams.get("scope")).toContain("calendar.events.readonly");
    expect(u.searchParams.get("scope")).not.toMatch(/calendar(?!\.events\.readonly)\b(?!\.)/); // not the full read-write calendar scope
    expect(u.searchParams.get("redirect_uri")).toBe("http://localhost/api/connectors/google_calendar/callback");
    expect(u.searchParams.get("client_id")).toBe("gid");
    expect(String(s.headers.get("set-cookie"))).toMatch(/HttpOnly.*SameSite=Lax/);
  });

  it("connect stores the account with sealed tokens; the API never returns a token", async () => {
    const a = await connectMike();
    expect(a.personId).toBe(w.P.mike);
    expect(a.externalDomain).toBe("x.com");
    expect(a.tokensSealed).toBeTruthy();
    expect(w.accounts.accountTokens(a)!.refresh).toBe("rt-1");
    const list = (await w.route("connectors")).GET;
    const r = await w.hit(list, "mike");
    expect(r.text).not.toContain("at-1");
    expect(r.text).not.toContain("rt-1");
    expect(r.text).not.toMatch(/"tokens?(Sealed)?":/);
    const acc = r.json.items[0].accounts[0];
    expect(acc.domain).toBe("x.com");
    expect(Object.keys(acc)).not.toContain("tokensSealed");
    // a first sync was queued
    expect(w.db().prepare("SELECT COUNT(*) AS n FROM jobs WHERE kind = 'connector.sync'").get()).toEqual({ n: 1 });
    // and audited
    expect(w.mods.audit.listAudit(w.ws).map((e: any) => e.action)).toContain("connector.linked");
  });

  it("refuses an account that is not on the org's Google Workspace domain, and personal accounts", async () => {
    w.db().prepare("UPDATE workspaces SET join_domains = 'x.com' WHERE id = ?").run(w.ws);
    const other = await w.connect("mike", "google_calendar", { ...GOOGLE_TOKEN, id_token: jwt({ sub: "g-9", hd: "evil.com" }) });
    expect(other.callback!.headers.get("location")).toContain("error=");
    expect(decodeURIComponent(other.callback!.headers.get("location")!)).toMatch(/error=account$/);
    const personal = await w.connect("mike", "google_calendar", { ...GOOGLE_TOKEN, id_token: jwt({ sub: "g-8", email: "me@gmail.com" }) });
    expect(decodeURIComponent(personal.callback!.headers.get("location")!)).toMatch(/error=account$/);
    expect(w.accounts.listAccounts(w.ws)).toEqual([]);
  });

  it("the callback refuses a wrong state, a missing cookie and a different person finishing it", async () => {
    const start = (await w.route("connectors/[id]/start")).GET;
    const cb = (await w.route("connectors/[id]/callback")).GET;
    w.use(mockFetch([[/\/token$/, () => GOOGLE_TOKEN]]));
    const s = await w.hit(start, "mike", { path: "/x", params: { id: "google_calendar" }, headers: { accept: "application/json" } });
    const cookie = String(s.headers.get("set-cookie")).split(";")[0];
    const state = new URL(s.json.url).searchParams.get("state");
    const bad = await w.hit(cb, "mike", { path: `/x?code=a&state=wrong`, params: { id: "google_calendar" }, headers: { cookie } });
    expect(decodeURIComponent(bad.headers.get("location")!)).toMatch(/error=link$/);
    const none = await w.hit(cb, "mike", { path: `/x?code=a&state=${state}`, params: { id: "google_calendar" } });
    expect(decodeURIComponent(none.headers.get("location")!)).toMatch(/error=link$/);
    const other = await w.hit(cb, "pete", { path: `/x?code=a&state=${state}`, params: { id: "google_calendar" }, headers: { cookie } });
    expect(decodeURIComponent(other.headers.get("location")!)).toMatch(/error=link$/);
    const tampered = await w.hit(cb, "mike", { path: `/x?code=a&state=${state}`, params: { id: "google_calendar" }, headers: { cookie: cookie.replace(/.$/, "A") } });
    expect(tampered.headers.get("location")).toContain("error=");
    expect(w.accounts.listAccounts(w.ws)).toEqual([]);
  });

  it("an org connector (Slack) cannot be started by a non-admin", async () => {
    w.use(mockFetch([]));
    const start = (await w.route("connectors/[id]/start")).GET;
    expect((await w.hit(start, "mike", { params: { id: "slack" } })).status).toBe(403);
    expect((await w.hit(start, "ada", { params: { id: "slack" }, headers: { accept: "application/json" } })).status).toBe(200);
  });

  it("health: healthy after a good sync, needs attention after an error or a stale sync, paused when paused", async () => {
    const a = await connectMike();
    const { accountHealth, recordSync, updateSettings, getAccount } = w.accounts;
    expect(accountHealth(a, NOW).state).toBe("healthy");
    recordSync(a.id, { ok: true, now: NOW });
    expect(accountHealth(getAccount(w.ws, a.id)!, NOW).state).toBe("healthy");
    expect(accountHealth(getAccount(w.ws, a.id)!, NOW + 3 * 86_400_000).state).toBe("needs_attention");
    recordSync(a.id, { ok: false, error: "Google no longer allows DigiOrbit to read this calendar. Reconnect it.", needsReconnect: true, now: NOW });
    const bad = accountHealth(getAccount(w.ws, a.id)!, NOW);
    expect(bad.state).toBe("needs_attention");
    expect(bad.message).toMatch(/Reconnect/);
    const paused = updateSettings(getAccount(w.ws, a.id)!, { status: "paused" });
    expect(accountHealth(paused, NOW).state).toBe("paused");
  });

  it("only the owner (or an admin) can unlink or change an account; another org cannot see it", async () => {
    const a = await connectMike();
    const del = (await w.route("connectors/accounts/[id]")).DELETE;
    expect((await w.hit(del, "pete", { method: "DELETE", params: { id: a.id } })).status).toBe(404);
    expect((await w.hit(del, "bob", { method: "DELETE", params: { id: a.id } })).status).toBe(404);
    const patch = (await w.route("connectors/accounts/[id]")).PATCH;
    const p = await w.hit(patch, "mike", { method: "PATCH", params: { id: a.id }, body: { settings: { mirrorTags: true, storeTitles: true }, status: "paused" } });
    expect(p.status).toBe(200);
    expect(p.json.account.settings).toEqual({ mirrorTags: true });
    expect(p.json.account.health.state).toBe("paused");
    expect((await w.hit(del, "mike", { method: "DELETE", params: { id: a.id } })).status).toBe(200);
    expect(w.accounts.listAccounts(w.ws)).toEqual([]);
  });

  it("unlink revokes at the provider, purges cached events and counts, stops a queued sync, and is audited", async () => {
    const { memorySink } = await import("./connectors-world");
    const m = memorySink();
    w.sinks.setCalendarSink(m.sink as any);
    const a = await connectMike();
    m.sink.upsertEvents({ accountId: a.id }, [{ id: "e1", startMs: NOW, endMs: NOW + 1 }]);
    w.db().prepare("INSERT INTO connector_activity (workspace_id, account_id, connector, ext_user_id, day, kind, count) VALUES (?, ?, 'google_calendar', 'u', ?, 'x', 3)").run(w.ws, a.id, NOW);
    const purged: string[] = [];
    w.sinks.registerPurgeHook("test", (x) => purged.push(x.accountId));
    const fx = mockFetch([[/revoke/, () => ({})]]);
    w.use(fx);
    const del = (await w.route("connectors/accounts/[id]")).DELETE;
    const r = await w.hit(del, "mike", { method: "DELETE", params: { id: a.id } });
    expect(r.json).toMatchObject({ ok: true, revoked: true });
    expect(fx.calls[0].url).toContain("oauth2.googleapis.com/revoke");
    expect(fx.calls[0].body).toContain("rt-1");
    expect(m.rows.get(a.id)).toBeUndefined();
    expect(purged).toEqual([a.id]);
    expect(w.db().prepare("SELECT COUNT(*) AS n FROM connector_activity").get()).toEqual({ n: 0 });
    expect(w.mods.audit.listAudit(w.ws).map((e: any) => e.action)).toContain("connector.unlinked");
    // the sync job queued at connect time now finds nothing and calls nothing
    const calls = fx.calls.length;
    const job = await w.jobs.runOne({ now: () => NOW + 60_000 });
    expect(job!.status).toBe("done");
    expect(job!.result).toMatchObject({ skipped: "missing" });
    expect(fx.calls.length).toBe(calls);
  });

  it("POST sync queues one job (a second click returns the same job); paused and not configured answer clearly", async () => {
    const a = await connectMike();
    w.db().prepare("DELETE FROM jobs").run();
    const sync = (await w.route("connectors/accounts/[id]/sync")).POST;
    const r1 = await w.hit(sync, "mike", { method: "POST", params: { id: a.id } });
    const r2 = await w.hit(sync, "mike", { method: "POST", params: { id: a.id } });
    expect(r1.status).toBe(202);
    expect(r2.json).toEqual({ jobId: r1.json.jobId, deduped: true });
    expect((await w.hit(sync, "pete", { method: "POST", params: { id: a.id } })).status).toBe(404);
    w.accounts.updateSettings(a, { status: "paused" });
    expect((await w.hit(sync, "mike", { method: "POST", params: { id: a.id } })).status).toBe(409);
    clearEnv();
    w.accounts.updateSettings(w.accounts.getAccount(w.ws, a.id)!, { status: "active" });
    const nc = await w.hit(sync, "mike", { method: "POST", params: { id: a.id } });
    expect(nc.status).toBe(409);
    expect(nc.json.error).toMatch(/not set up/i);
  });
});

describe("scheduling", () => {
  it("scheduleConnectorSyncs queues accounts past their interval once, and skips unconfigured connectors", async () => {
    const r = await w.connect("mike", "google_calendar", GOOGLE_TOKEN);
    expect(r.callback!.status).toBe(302);
    const a = w.accounts.listAccounts(w.ws)[0];
    w.db().prepare("DELETE FROM jobs").run();
    expect(w.sync.scheduleConnectorSyncs(NOW + 10 * 60_000)).toEqual([]); // not due yet
    const due = w.sync.scheduleConnectorSyncs(NOW + 2 * 3_600_000);
    expect(due).toHaveLength(1);
    expect(w.sync.scheduleConnectorSyncs(NOW + 2 * 3_600_000)).toEqual([]); // already queued
    w.db().prepare("DELETE FROM jobs").run();
    expect(w.sync.scheduleConnectorSyncs(NOW + 2 * 3_600_000, {} as NodeJS.ProcessEnv)).toEqual([]); // no env: inactive
    expect(a.id).toBeTruthy();
  });
});
