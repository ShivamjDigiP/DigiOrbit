import { createHmac, timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";
import { parseAccess } from "@/modules/identity/access";
import { sendKudos } from "@/modules/kudos/kudos";
import { KudosError } from "@/modules/kudos/errors";
import { Forbidden } from "@/modules/identity/policy";
import { accountTokens, listAccounts, purgeAccount, recordUnlink, type AccountRow } from "../accounts";
import { ConnectorError } from "../oauth";
import type { Adapter, AdapterDeps } from "./types";

// Slack: OAuth install, signed requests (/kudos and reaction events), kudos through the existing kudos module, and highlights
// posted to a channel. Message text is never stored; activity counts are off unless an admin turns them on.
// Written from Slack's documentation and exercised with recorded fixtures and an injected fetch (no live Slack app available).
const API = "https://slack.com/api";
export const REPLAY_WINDOW_SEC = 300;
const DAY = 86_400_000;
export const DEFAULT_KUDOS_EMOJI = "raised_hands";

// ---- signature ---------------------------------------------------------------------------------------------------------
// v0=hex(hmac_sha256(signing secret, "v0:<timestamp>:<raw body>")). Requests older (or newer) than 5 minutes are refused, so a
// captured request cannot be replayed later. The comparison is constant time.
export function verifySlackSignature(secret: string | undefined, headers: { signature: string | null; timestamp: string | null }, rawBody: string, nowMs = Date.now()): { ok: true } | { ok: false; reason: "not_configured" | "missing" | "stale" | "bad_signature" } {
  if (!secret) return { ok: false, reason: "not_configured" };
  if (!headers.signature || !headers.timestamp) return { ok: false, reason: "missing" };
  const ts = Number(headers.timestamp);
  if (!Number.isFinite(ts) || Math.abs(nowMs / 1000 - ts) > REPLAY_WINDOW_SEC) return { ok: false, reason: "stale" };
  const want = Buffer.from(`v0=${createHmac("sha256", secret).update(`v0:${headers.timestamp}:${rawBody}`).digest("hex")}`);
  const got = Buffer.from(headers.signature);
  return want.length === got.length && timingSafeEqual(want, got) ? { ok: true } : { ok: false, reason: "bad_signature" };
}

// ---- Web API -----------------------------------------------------------------------------------------------------------
type SlackReply = { ok?: boolean; error?: string; [k: string]: unknown };
const REVOKED = new Set(["invalid_auth", "token_revoked", "account_inactive", "not_authed", "token_expired"]);

async function call(deps: AdapterDeps, token: string, method: string, params: Record<string, string>): Promise<SlackReply> {
  let res: Response;
  try {
    res = await deps.fetch(`${API}/${method}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(params), signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new ConnectorError("Could not reach Slack. Try again in a minute.", false, 502);
  }
  if (res.status === 429) throw new ConnectorError("Slack is limiting requests right now. It will try again.", false, 502);
  const j = (await res.json().catch(() => ({}))) as SlackReply;
  if (!j.ok && j.error && REVOKED.has(j.error)) throw new ConnectorError("Slack no longer accepts this connection. Reconnect it.", true);
  return j;
}

const botToken = (a: AccountRow) => accountTokens(a)?.access ?? "";

// Slack user id to person, by e-mail. The address is compared in memory and not kept; only the person id is cached (an hour).
const cache = new Map<string, { person: string | null; at: number }>();
export const clearSlackUserCache = () => cache.clear();

export async function personForSlackUser(a: AccountRow, userId: string, deps: AdapterDeps): Promise<string | null> {
  const k = `${a.id}:${userId}`;
  const hit = cache.get(k);
  if (hit && deps.now - hit.at < 3_600_000) return hit.person;
  const r = await call(deps, botToken(a), "users.info", { user: userId });
  const profile = (r.user as { profile?: { email?: string }; is_bot?: boolean } | undefined)?.profile;
  const email = profile?.email?.trim().toLowerCase();
  let person: string | null = null;
  if (email && !(r.user as { is_bot?: boolean }).is_bot) {
    const p = db().prepare("SELECT id FROM people WHERE workspace_id = ? AND active = 1 AND lower(email) = ? ORDER BY id LIMIT 1").get(a.workspaceId, email) as { id: string } | undefined;
    person = p?.id ?? null;
  }
  cache.set(k, { person, at: deps.now });
  return person;
}

// The kudos module wants a login (user + access). Slack kudos are sent AS the person who sent them, under their own access.
function ctxOfPerson(workspaceId: string, personId: string) {
  const m = db().prepare("SELECT user_id, access FROM memberships WHERE workspace_id = ? AND person_id = ? ORDER BY created_at LIMIT 1").get(workspaceId, personId) as { user_id: string; access: string } | undefined;
  return m ? { userId: m.user_id, workspaceId, personId, access: parseAccess(m.access) } : null;
}

const accountForTeam = (teamId: string): AccountRow | null => {
  const r = db().prepare("SELECT workspace_id, id FROM connector_accounts WHERE connector = 'slack' AND external_id = ? AND status != 'paused' ORDER BY created_at LIMIT 1").get(teamId) as { workspace_id: string; id: string } | undefined;
  return r ? (listAccounts(r.workspace_id, { connector: "slack" }).find((a) => a.id === r.id) ?? null) : null;
};

const friendly = (e: unknown): string => {
  if (e instanceof KudosError || e instanceof Forbidden) return (e as Error).message;
  return "Something went wrong on our side. Try again in a moment.";
};

type Reply = { response_type: "ephemeral"; text: string };
const reply = (text: string): Reply => ({ response_type: "ephemeral", text });

// ---- /kudos ------------------------------------------------------------------------------------------------------------
const USAGE = "Use it like this: /kudos @name what they did and why it mattered";

export async function handleKudosCommand(form: URLSearchParams, deps: AdapterDeps): Promise<Reply> {
  const a = accountForTeam(form.get("team_id") ?? "");
  if (!a) return reply("This Slack workspace is not connected to DigiOrbit. Ask an admin to connect it.");
  const text = (form.get("text") ?? "").trim();
  const m = /^<@([UW][A-Z0-9]+)(?:\|[^>]*)?>\s*([\s\S]*)$/.exec(text);
  if (!m) return reply(USAGE);
  const [, toSlack, rest] = m;
  const trigger = form.get("trigger_id");
  // a signed request can be replayed within Slack's five minutes; each command is handled once
  if (trigger && !markSeen(a.workspaceId, `cmd:${trigger}`, deps.now)) return reply("That command was already handled.");
  const message = rest.replace(/^(for|-|:)\s+/i, "").trim();
  if (!message) return reply(USAGE);
  try {
    const fromSlack = form.get("user_id") ?? "";
    const [from, to] = [await personForSlackUser(a, fromSlack, deps), await personForSlackUser(a, toSlack, deps)];
    if (!from) return reply("Your Slack e-mail does not match anyone in DigiOrbit, so kudos cannot be sent from here yet. Ask an admin.");
    if (!to) return reply("That person's Slack e-mail does not match anyone in DigiOrbit.");
    const ctx = ctxOfPerson(a.workspaceId, from);
    if (!ctx) return reply("You do not have a DigiOrbit login yet. Sign in to DigiOrbit once, then try again.");
    const r = sendKudos(ctx, { toPersonId: to, message, visibility: "org" }, { source: "slack", now: deps.now });
    return reply(`Kudos sent to ${r.kudos.toName}. You have ${r.you.remainingThisWeek} left this week.`);
  } catch (e) {
    if (e instanceof ConnectorError && e.reconnect) return reply("DigiOrbit lost its Slack connection. Ask an admin to reconnect it.");
    return reply(friendly(e));
  }
}

// ---- events ------------------------------------------------------------------------------------------------------------
type SlackEvent = { type?: string; user?: string; reaction?: string; item_user?: string; item?: { type?: string; channel?: string; ts?: string }; subtype?: string; bot_id?: string; event_ts?: string; ts?: string };
export type SlackEnvelope = { type?: string; challenge?: string; team_id?: string; event_id?: string; event?: SlackEvent };

const markSeen = (ws: string, key: string, now: number): boolean => Number(db().prepare("INSERT OR IGNORE INTO connector_seen (workspace_id, connector, key, at) VALUES (?, 'slack', ?, ?)").run(ws, key, now).changes) === 1;
const dayStart = (t: number) => t - (((t % DAY) + DAY) % DAY);

export type EventOutcome = { handled: "ignored" | "challenge" | "kudos" | "count" | "uninstalled" | "duplicate" | "limit"; challenge?: string };

// Slack wants a 200 within three seconds, so this never throws for a valid request: problems come back as "ignored".
export async function handleSlackEvent(env: SlackEnvelope, deps: AdapterDeps): Promise<EventOutcome> {
  if (env.type === "url_verification") return { handled: "challenge", challenge: env.challenge ?? "" };
  if (env.type !== "event_callback" || !env.event || !env.team_id) return { handled: "ignored" };
  const a = accountForTeam(env.team_id);
  if (!a) return { handled: "ignored" };
  const ev = env.event;
  const marked: string[] = [];
  try {
    if (ev.type === "app_uninstalled" || ev.type === "tokens_revoked") {
      const { purged } = purgeAccount(a);
      recordUnlink(a, null, purged, false, deps.now);
      return { handled: "uninstalled" };
    }
    if (ev.type === "reaction_added") {
      const emoji = a.settings.kudosEmoji ?? DEFAULT_KUDOS_EMOJI;
      if (ev.reaction !== emoji || ev.item?.type !== "message" || !ev.user || !ev.item_user || ev.user === ev.item_user) return { handled: "ignored" };
      // one reaction event is delivered more than once when Slack retries; one person reacting to one message again does not send a second kudos
      const evKey = env.event_id ? `event:${env.event_id}` : null;
      const reactKey = `react:${ev.user}:${ev.item.channel}:${ev.item.ts}`;
      if (evKey) {
        if (!markSeen(a.workspaceId, evKey, deps.now)) return { handled: "duplicate" };
        marked.push(evKey);
      }
      if (!markSeen(a.workspaceId, reactKey, deps.now)) return { handled: "duplicate" };
      marked.push(reactKey);
      const [from, to] = [await personForSlackUser(a, ev.user, deps), await personForSlackUser(a, ev.item_user, deps)];
      const ctx = from && to ? ctxOfPerson(a.workspaceId, from) : null;
      if (!from || !to || !ctx) return { handled: "ignored" };
      try {
        sendKudos(ctx, { toPersonId: to, message: `Recognised in Slack with a :${emoji}: reaction.`, visibility: "org" }, { source: "slack", now: deps.now });
        return { handled: "kudos" };
      } catch (e) {
        // tell only the person who reacted, privately (limits are enforced by the kudos module, not here)
        if (ev.item.channel) await call(deps, botToken(a), "chat.postEphemeral", { channel: ev.item.channel, user: ev.user, text: friendly(e) }).catch(() => null);
        return { handled: "limit" };
      }
    }
    if (ev.type === "message" && !ev.subtype && !ev.bot_id && ev.user && a.settings.activityCounts) {
      if (env.event_id && !markSeen(a.workspaceId, `event:${env.event_id}`, deps.now)) return { handled: "duplicate" };
      const person = await personForSlackUser(a, ev.user, deps);
      const t = Number(ev.event_ts ?? ev.ts);
      const day = dayStart(Number.isFinite(t) ? t * 1000 : deps.now);
      // a count and nothing else: no text, no channel, no thread
      db()
        .prepare("INSERT INTO connector_activity (workspace_id, account_id, connector, person_id, ext_user_id, day, kind, count) VALUES (?, ?, 'slack', ?, ?, ?, 'slack_messages', 1) ON CONFLICT (account_id, day, kind, ext_user_id, file_ref) DO UPDATE SET count = count + 1, person_id = excluded.person_id")
        .run(a.workspaceId, a.id, person, ev.user, day);
      return { handled: "count" };
    }
  } catch {
    // a lookup that failed (a rate limit, the network): forget the marks so Slack's retry is handled, not dropped as a duplicate
    for (const k of marked) db().prepare("DELETE FROM connector_seen WHERE workspace_id = ? AND connector = 'slack' AND key = ?").run(a.workspaceId, k);
    return { handled: "ignored" };
  }
  return { handled: "ignored" };
}

// ---- posting -----------------------------------------------------------------------------------------------------------
export async function postToChannel(a: AccountRow, text: string, deps: AdapterDeps, channel = a.settings.channelId): Promise<{ ok: boolean; reason?: string }> {
  if (!channel) return { ok: false, reason: "No Slack channel is chosen yet." };
  const r = await call(deps, botToken(a), "chat.postMessage", { channel, text, unfurl_links: "false", unfurl_media: "false" });
  return r.ok ? { ok: true } : { ok: false, reason: "Slack would not post to that channel. Invite the DigiOrbit app to it." };
}

// Posts text (a confirmed highlight line, a team digest the caller built) to the org's chosen channel. Never throws.
export async function postToOrgChannel(workspaceId: string, text: string, deps: AdapterDeps): Promise<{ ok: boolean; reason?: string }> {
  const a = listAccounts(workspaceId, { connector: "slack" }).find((x) => x.status === "active" && x.settings.channelId);
  if (!a) return { ok: false, reason: "Slack is not connected or no channel is chosen." };
  try {
    return await postToChannel(a, text, deps);
  } catch (e) {
    return { ok: false, reason: (e as Error).message };
  }
}

// Posts highlights confirmed since the account was connected, once each. Only confirmed ones, with the reviewer's final text.
// Highlights that come from a person's calendar (client calls outside usual hours) are never posted to a channel: that detail
// stays with the person and their reviewer.
export async function announceHighlights(a: AccountRow, deps: AdapterDeps, max = 10): Promise<number> {
  if (!a.settings.postHighlights || !a.settings.channelId) return 0;
  const rows = db()
    .prepare(
      "SELECT h.id, h.final_text, p.name FROM highlights h JOIN people p ON p.id = h.person_id WHERE h.workspace_id = ? AND h.status = 'confirmed' AND h.final_text IS NOT NULL AND h.rule_key != 'client_call_outside_hours' AND h.reviewed_at >= ? ORDER BY h.reviewed_at, h.id LIMIT 200",
    )
    .all(a.workspaceId, a.createdAt) as { id: string; final_text: string; name: string }[];
  let n = 0;
  for (const h of rows) {
    if (n >= max) break;
    if (db().prepare("SELECT 1 FROM connector_seen WHERE workspace_id = ? AND connector = 'slack' AND key = ?").get(a.workspaceId, `highlight:${h.id}`)) continue;
    const r = await postToChannel(a, `Highlight: ${h.name}. ${h.final_text}`, deps);
    if (!r.ok) throw new ConnectorError(r.reason ?? "Could not post to Slack.");
    markSeen(a.workspaceId, `highlight:${h.id}`, deps.now);
    n++;
  }
  return n;
}

// ---- adapter -----------------------------------------------------------------------------------------------------------
export const slackAdapter: Adapter = {
  async identify(tr) {
    const team = tr.raw.team as { id?: string; name?: string } | undefined;
    if (!team?.id) throw new ConnectorError("Slack did not say which workspace this is. Try again.", false, 502);
    return { externalId: team.id, externalDomain: null, label: team.name ?? "Slack workspace" };
  },

  // Slack is event driven. A sync checks the connection, posts any highlights waiting, and prunes old event memory.
  async sync({ account, token, deps }) {
    const t = await call(deps, token, "auth.test", {});
    if (!t.ok) throw new ConnectorError("Slack did not accept the connection. Reconnect it.", true);
    const announced = await announceHighlights(account, deps);
    db().prepare("DELETE FROM connector_seen WHERE workspace_id = ? AND connector = 'slack' AND at < ? AND key NOT LIKE 'highlight:%'").run(account.workspaceId, deps.now - 14 * DAY);
    return { cursor: null, counts: { highlightsPosted: announced }, notes: account.settings.channelId ? [] : ["No channel is chosen yet, so highlights are not posted."] };
  },

  async dataCheck({ deps, token }) {
    const t = await call(deps, token, "auth.test", {});
    return t.ok ? { ok: true, message: "Checked: Slack accepts the connection.", checkedAt: deps.now } : { ok: false, message: "Slack did not accept the connection. Reconnect it.", checkedAt: deps.now };
  },
};
