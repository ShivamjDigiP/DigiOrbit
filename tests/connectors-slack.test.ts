import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { ENV, clearEnv, cworld, DAY, mockFetch, NOW, slackSigned, type CWorld } from "./connectors-world";

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {} }));

let w: CWorld;
beforeEach(async () => {
  current = null;
  w = await cworld();
});
afterEach(() => {
  w.deps.setConnectorDeps(null);
  clearEnv();
});

const SLACK_TOKEN = { ok: true, access_token: "xoxb-1", token_type: "bot", team: { id: "T1", name: "Acme" }, bot_user_id: "UBOT" };
const EMAILS: Record<string, string> = { UMIKE: "mike@x.com", UELLA: "ella@x.com", UPETE: "pete@x.com", USTRANGER: "stranger@else.com", UDAN: "dan@x.com" };

type Posted = { method: string; params: URLSearchParams }[];
function slackFx(posted: Posted = []) {
  return mockFetch([
    [/slack\.com\/api\/users\.info/, (c) => {
      const u = new URLSearchParams(c.body).get("user")!;
      return EMAILS[u] ? { ok: true, user: { id: u, profile: { email: EMAILS[u], real_name: "Name Kept Nowhere" } } } : { ok: false, error: "user_not_found" };
    }],
    [/slack\.com\/api\/auth\.test/, () => ({ ok: true, team_id: "T1" })],
    [/slack\.com\/api\/(chat\.postMessage|chat\.postEphemeral)/, (c) => {
      posted.push({ method: c.url.split("/").pop()!, params: new URLSearchParams(c.body) });
      return { ok: true };
    }],
    [/slack\.com\/api\/auth\.revoke/, () => ({ ok: true })],
  ]);
}

let current: ReturnType<typeof slackFx> | null = null;
const useSlack = (posted: Posted = []) => (current = slackFx(posted), w.use(current), current);

async function installSlack(settings: object = {}) {
  const keep = current;
  const r = await w.connect("ada", "slack", SLACK_TOKEN);
  expect(r.callback!.headers.get("location")).toContain("/admin/connectors?connected=slack");
  const a = w.accounts.listAccounts(w.ws, { connector: "slack" })[0];
  if (keep) w.use(keep);
  if (Object.keys(settings).length) w.accounts.updateSettings(a, { settings });
  return w.accounts.getAccount(w.ws, a.id)!;
}

async function command(text: string, user = "UMIKE", over: { headers?: Record<string, string>; team?: string; ts?: number } = {}) {
  const body = new URLSearchParams({ team_id: over.team ?? "T1", user_id: user, command: "/kudos", text }).toString();
  const h = (await w.route("connectors/slack/commands")).POST;
  return w.hit(h, null, { method: "POST", body, headers: { "content-type": "application/x-www-form-urlencoded", ...(over.headers ?? slackSigned(body, over.ts)) } });
}
async function event(payload: object, over: { headers?: Record<string, string> } = {}) {
  const body = JSON.stringify(payload);
  const h = (await w.route("connectors/slack/events")).POST;
  return w.hit(h, null, { method: "POST", body, headers: { "content-type": "application/json", ...(over.headers ?? slackSigned(body)) } });
}
const kudosRows = () => w.db().prepare("SELECT from_person_id, to_person_id, message, source, visibility FROM kudos ORDER BY created_at, id").all() as any[];
const reaction = (id: string, user = "UMIKE", to = "UELLA", emoji = "raised_hands", ts = "1.1") => ({
  type: "event_callback", team_id: "T1", event_id: id, event: { type: "reaction_added", user, reaction: emoji, item_user: to, item: { type: "message", channel: "C1", ts } },
});

describe("signature verification", () => {
  it("accepts a correct signature and refuses missing, stale, future, tampered or wrong-secret requests", async () => {
    const { verifySlackSignature } = await import("@/modules/connectors/adapters/slack");
    const body = "a=b";
    const s = slackSigned(body);
    const h = { signature: s["x-slack-signature"], timestamp: s["x-slack-request-timestamp"] };
    expect(verifySlackSignature(ENV.SLACK_SIGNING_SECRET, h, body, NOW)).toEqual({ ok: true });
    expect(verifySlackSignature(ENV.SLACK_SIGNING_SECRET, h, body + "x", NOW)).toMatchObject({ ok: false, reason: "bad_signature" });
    expect(verifySlackSignature("other-secret", h, body, NOW)).toMatchObject({ ok: false, reason: "bad_signature" });
    expect(verifySlackSignature(ENV.SLACK_SIGNING_SECRET, { signature: null, timestamp: h.timestamp }, body, NOW)).toMatchObject({ reason: "missing" });
    expect(verifySlackSignature(ENV.SLACK_SIGNING_SECRET, h, body, NOW + 301_000)).toMatchObject({ reason: "stale" }); // replay window: 5 minutes
    expect(verifySlackSignature(ENV.SLACK_SIGNING_SECRET, h, body, NOW + 299_000)).toEqual({ ok: true });
    expect(verifySlackSignature(ENV.SLACK_SIGNING_SECRET, h, body, NOW - 301_000)).toMatchObject({ reason: "stale" });
    expect(verifySlackSignature(undefined, h, body, NOW)).toMatchObject({ reason: "not_configured" });
    expect(verifySlackSignature(ENV.SLACK_SIGNING_SECRET, { signature: "v0=short", timestamp: h.timestamp }, body, NOW)).toMatchObject({ ok: false });
  });

  it("the routes answer 401 for an unsigned, a replayed and a wrongly signed request, 503 when Slack is not configured", async () => {
    useSlack();
    await installSlack();
    expect((await command("<@UELLA> thanks", "UMIKE", { headers: {} })).status).toBe(401);
    expect((await command("<@UELLA> thanks", "UMIKE", { ts: Math.floor(NOW / 1000) - 3600 })).status).toBe(401);
    expect((await command("<@UELLA> thanks", "UMIKE", { headers: { "x-slack-request-timestamp": String(Math.floor(NOW / 1000)), "x-slack-signature": "v0=00" } })).status).toBe(401);
    expect((await event({ type: "url_verification", challenge: "c" }, { headers: {} })).status).toBe(401);
    expect(kudosRows()).toEqual([]);
    delete process.env.SLACK_SIGNING_SECRET;
    const r = await command("<@UELLA> thanks");
    expect(r.status).toBe(503);
    expect(r.json.error).toMatch(/not set up/i);
  });

  it("the two Slack paths are public in the proxy (no session), and nothing else under /api/connectors is", async () => {
    const { proxy } = await import("../proxy");
    const status = (p: string) => proxy(new NextRequest(`http://localhost${p}`, { method: "POST" })).headers.get("x-middleware-next");
    expect(status("/api/connectors/slack/commands")).toBe("1");
    expect(status("/api/connectors/slack/events")).toBe("1");
    expect(status("/api/connectors")).toBeNull();
    expect(status("/api/connectors/slack/start")).toBeNull();
    expect(status("/api/connectors/accounts/x")).toBeNull();
  });
});

describe("/kudos", () => {
  it("sends kudos as the person who typed it, to the person mentioned, matched by e-mail", async () => {
    useSlack();
    await installSlack();
    const r = await command("<@UELLA|ella> for unblocking the release");
    expect(r.status).toBe(200);
    expect(r.json.response_type).toBe("ephemeral");
    expect(r.json.text).toMatch(/Kudos sent to Ella Self\. You have 4 left this week/);
    expect(kudosRows()).toEqual([{ from_person_id: w.P.mike, to_person_id: w.P.ella, message: "unblocking the release", source: "slack", visibility: "org" }]);
  });

  it("enforces the server-side limits: 2 to the same person, 5 a week, no self-kudos", async () => {
    useSlack();
    await installSlack();
    await command("<@UELLA> one");
    await command("<@UELLA> two");
    const third = await command("<@UELLA> three");
    expect(third.json.text).toMatch(/at most 2 kudos to the same person/);
    expect(kudosRows()).toHaveLength(2);
    await command("<@UPETE> a");
    await command("<@UDAN> b");
    await command("<@UPETE> c");
    expect(kudosRows()).toHaveLength(5);
    const sixth = await command("<@UDAN> d");
    expect(sixth.json.text).toMatch(/used your 5 kudos/);
    expect(kudosRows()).toHaveLength(5);
    expect((await command("<@UMIKE> me")).json.text).toMatch(/yourself/);
  });

  it("answers helpfully (and sends nothing) for bad usage, unknown e-mails, an unconnected workspace and a person with no login", async () => {
    useSlack();
    await installSlack();
    expect((await command("ella thanks")).json.text).toMatch(/Use it like this/);
    expect((await command("<@UELLA>")).json.text).toMatch(/Use it like this/);
    expect((await command("<@UELLA> thanks", "USTRANGER")).json.text).toMatch(/does not match anyone/);
    expect((await command("<@USTRANGER> thanks")).json.text).toMatch(/does not match anyone/);
    expect((await command("<@UELLA> thanks", "UMIKE", { team: "T_OTHER" })).json.text).toMatch(/not connected/);
    w.db().prepare("DELETE FROM memberships WHERE person_id = ?").run(w.P.pete);
    EMAILS.UPETE = "pete@x.com";
    expect((await command("<@UELLA> thanks", "UPETE")).json.text).toMatch(/no DigiOrbit login|do not have a DigiOrbit login/);
    expect(kudosRows()).toEqual([]);
  });

  it("an inactive person cannot receive kudos, and another org's person is never matched", async () => {
    useSlack();
    await installSlack();
    EMAILS.UIAN = "ian@x.com";
    EMAILS.UBOB = "bob@x.com";
    expect((await command("<@UIAN> thanks")).json.text).toMatch(/does not match anyone/);
    expect((await command("<@UBOB> thanks")).json.text).toMatch(/does not match anyone/);
    expect(kudosRows()).toEqual([]);
  });
});

describe("emoji-reaction kudos and events", () => {
  it("answers the url_verification challenge", async () => {
    const r = await event({ type: "url_verification", challenge: "abc123" });
    expect(r.json).toEqual({ challenge: "abc123" });
  });

  it("a kudos reaction sends kudos once, even when Slack retries the event", async () => {
    useSlack();
    await installSlack();
    expect((await event(reaction("Ev1"))).status).toBe(200);
    expect(kudosRows()).toHaveLength(1);
    expect(kudosRows()[0]).toMatchObject({ from_person_id: w.P.mike, to_person_id: w.P.ella, source: "slack" });
    expect(kudosRows()[0].message).toMatch(/Recognised in Slack with a :raised_hands: reaction/);
    await event(reaction("Ev1")); // a retry of the same event
    await event(reaction("Ev2")); // the same person reacting to the same message again
    expect(kudosRows()).toHaveLength(1);
  });

  it("ignores other emoji, reacting to your own message, non-message items and unknown workspaces", async () => {
    useSlack();
    await installSlack();
    await event(reaction("E1", "UMIKE", "UELLA", "thumbsup"));
    await event(reaction("E2", "UMIKE", "UMIKE"));
    await event({ ...reaction("E3"), team_id: "T_OTHER" });
    const odd = reaction("E4");
    (odd.event.item as any).type = "file";
    await event(odd);
    expect(kudosRows()).toEqual([]);
  });

  it("the emoji is the admin's choice, and a reaction over the weekly limit is refused by the kudos module and tells only the reactor", async () => {
    const posted: Posted = [];
    useSlack(posted);
    await installSlack({ kudosEmoji: ":tada:" });
    await event(reaction("E1", "UMIKE", "UELLA", "raised_hands"));
    expect(kudosRows()).toEqual([]);
    await event(reaction("E2", "UMIKE", "UELLA", "tada", "1"));
    await event(reaction("E3", "UMIKE", "UELLA", "tada", "2"));
    await event(reaction("E4", "UMIKE", "UELLA", "tada", "3"));
    expect(kudosRows()).toHaveLength(2);
    expect(posted).toHaveLength(1);
    expect(posted[0].method).toBe("chat.postEphemeral");
    expect(posted[0].params.get("user")).toBe("UMIKE");
    expect(posted[0].params.get("text")).toMatch(/at most 2 kudos/);
  });

  it("message activity counts are OFF by default; when on they store a count per person per day and nothing else", async () => {
    useSlack();
    const a = await installSlack();
    const msg = (id: string) => ({ type: "event_callback", team_id: "T1", event_id: id, event: { type: "message", user: "UMIKE", text: "super secret roadmap talk", channel: "C-private", ts: "1764500000.0001", event_ts: String(NOW / 1000) } });
    await event(msg("M1"));
    expect(w.db().prepare("SELECT COUNT(*) AS n FROM connector_activity").get()).toEqual({ n: 0 });
    w.accounts.updateSettings(a, { settings: { activityCounts: true } });
    await event(msg("M2"));
    await event(msg("M3"));
    await event(msg("M3")); // retry
    const rows = w.db().prepare("SELECT * FROM connector_activity").all() as any[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "slack_messages", count: 2, person_id: w.P.mike, ext_user_id: "UMIKE", day: NOW - (NOW % DAY) });
    expect(JSON.stringify(w.db().prepare("SELECT * FROM connector_accounts").all()) + JSON.stringify(rows) + JSON.stringify(w.db().prepare("SELECT * FROM connector_seen").all())).not.toMatch(/secret roadmap|C-private|1764500000/);
  });

  it("app_uninstalled unlinks and purges", async () => {
    useSlack();
    await installSlack({ activityCounts: true });
    await event({ type: "event_callback", team_id: "T1", event_id: "U1", event: { type: "app_uninstalled" } });
    expect(w.accounts.listAccounts(w.ws)).toEqual([]);
    expect(w.mods.audit.listAudit(w.ws).map((e: any) => e.action)).toContain("connector.unlinked");
  });
});

describe("posting to Slack", () => {
  const highlights = (ids: [string, string][]) => ids.forEach(([id, status]) => w.addHighlight({ id, person: "ella", status, text: `Fixed the release ${id}`, reviewedAt: NOW - 1000, createdAt: NOW - DAY }));

  it("posts confirmed highlights once, only when switched on and a channel is chosen, never pending ones", async () => {
    const posted: Posted = [];
    useSlack(posted);
    const a = await installSlack();
    highlights([["h1", "confirmed"], ["h2", "pending"], ["h3", "dismissed"]]);
    w.db().prepare("UPDATE connector_accounts SET created_at = ? WHERE id = ?").run(NOW - 2 * DAY, a.id);
    await w.sync.syncAccount(w.ws, a.id);
    expect(posted).toEqual([]); // off by default
    w.accounts.updateSettings(w.accounts.getAccount(w.ws, a.id)!, { settings: { postHighlights: true } });
    const r0 = await w.sync.syncAccount(w.ws, a.id);
    expect(r0.notes!.join(" ")).toMatch(/No channel is chosen/);
    expect(posted).toEqual([]);
    w.accounts.updateSettings(w.accounts.getAccount(w.ws, a.id)!, { settings: { channelId: "C0HIGH" } });
    const r1 = await w.sync.syncAccount(w.ws, a.id);
    expect(r1).toMatchObject({ ok: true, counts: { highlightsPosted: 1 } });
    expect(posted).toHaveLength(1);
    expect(posted[0].params.get("channel")).toBe("C0HIGH");
    expect(posted[0].params.get("text")).toBe("Highlight: Ella Self. Fixed the release h1");
    await w.sync.syncAccount(w.ws, a.id);
    expect(posted).toHaveLength(1); // not twice
  });

  it("postToOrgChannel posts text the caller built (a team digest) and answers clearly when Slack is not set up", async () => {
    const posted: Posted = [];
    useSlack(posted);
    const { postToOrgChannel } = await import("@/modules/connectors");
    const deps = w.deps.connectorDeps();
    expect(await postToOrgChannel(w.ws, "hello", deps)).toMatchObject({ ok: false, reason: expect.stringMatching(/not connected/) });
    await installSlack({ channelId: "C0DIGEST" });
    expect(await postToOrgChannel(w.ws, "Team digest: 4 tasks finished", deps)).toEqual({ ok: true });
    expect(posted[0].params.get("text")).toBe("Team digest: 4 tasks finished");
  });

  it("a Slack that no longer accepts the token asks for a reconnect", async () => {
    const a = await installSlack();
    w.use(mockFetch([[/auth\.test/, () => ({ ok: false, error: "token_revoked" })]]));
    expect(await w.sync.syncAccount(w.ws, a.id)).toMatchObject({ ok: false, reconnect: true });
    expect(w.accounts.accountHealth(w.accounts.getAccount(w.ws, a.id)!, NOW).state).toBe("needs_attention");
  });

  it("unlinking Slack revokes the token at Slack", async () => {
    const fx = useSlack();
    const a = await installSlack();
    const del = (await w.route("connectors/accounts/[id]")).DELETE;
    const r = await w.hit(del, "ada", { method: "DELETE", params: { id: a.id } });
    expect(r.json).toMatchObject({ ok: true, revoked: true });
    expect(fx.calls.find((c) => c.url.includes("auth.revoke"))!.headers.authorization).toBe("Bearer xoxb-1");
  });
});
