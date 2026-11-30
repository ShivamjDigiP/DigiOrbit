import { randomUUID } from "node:crypto";
import { db, tx } from "@/lib/db";
import { audit } from "@/modules/audit";
import type { AccessCtx } from "@/modules/identity/access";
import { Forbidden } from "@/modules/identity/policy";
import { KudosError, cleanUrls, safeJson } from "./errors";
import { DAY, activePerson, isModerator, managersOf, personNames, teamOf } from "./org";
import {
  KUDOS_MESSAGE_MAX, KUDOS_PER_PERSON_LIMIT, KUDOS_VISIBILITIES, KUDOS_WEEKLY_LIMIT, VALUE_TAG_SUGGESTIONS,
  type KudosFeedResponse, type KudosItem, type KudosSendResponse, type KudosSource, type KudosVisibility, type KudosYou,
} from "./types";

// Peer kudos. The limits are enforced HERE (server side), inside one transaction with the insert, so two quick requests cannot both pass.
// "A week" is any rolling 7 days. Hidden kudos still count against the sender's limits (hiding must never refund an allowance).
type Row = {
  id: string; from_person_id: string; to_person_id: string; message: string; evidence_urls_json: string; value_tag: string | null; visibility: KudosVisibility; source: KudosSource;
  created_at: number; hidden_by: string | null; hidden_reason: string | null; hidden_at: number | null;
};

type Viewer = Pick<AccessCtx, "workspaceId" | "personId" | "access" | "userId">;

// Lookups are cached per request: a feed page touches the same few people many times.
export class Lookups {
  private teams = new Map<string, Set<string>>();
  private managers = new Map<string, string[]>();
  constructor(private ws: string) {}
  team = (id: string) => this.teams.get(id) ?? this.teams.set(id, teamOf(this.ws, id)).get(id)!;
  managersOf = (id: string) => this.managers.get(id) ?? this.managers.set(id, managersOf(this.ws, id)).get(id)!;
}

// THE visibility rule for one kudos (hidden ones are handled by the caller).
//   sender and recipient   always
//   org                    everyone in the org
//   team                   the sender's team, the recipient, and the recipient's manager
//   private                only the recipient's manager besides the two of them
export function canSeeKudos(v: Viewer, k: Pick<Row, "from_person_id" | "to_person_id" | "visibility">, l: Lookups): boolean {
  const me = v.personId;
  if (me && (me === k.from_person_id || me === k.to_person_id)) return true;
  if (k.visibility === "org") return true;
  if (!me) return false;
  if (l.managersOf(k.to_person_id).includes(me)) return true;
  if (k.visibility === "team") return l.team(k.from_person_id).has(me);
  return false;
}

export function canHideKudos(v: Viewer, k: Pick<Row, "to_person_id">, l: Lookups): boolean {
  if (isModerator(v)) return true;
  return !!v.personId && l.managersOf(k.to_person_id).includes(v.personId);
}

function toItem(v: Viewer, r: Row, names: Map<string, string>, l: Lookups): KudosItem {
  const mod = isModerator(v);
  return {
    id: r.id,
    fromPersonId: r.from_person_id,
    fromName: names.get(r.from_person_id) ?? "Someone",
    toPersonId: r.to_person_id,
    toName: names.get(r.to_person_id) ?? "Someone",
    // a moderator may list a hidden kudos, but not read a private one they could not see before it was hidden
    message: r.hidden_at !== null && mod && !canSeeKudos(v, r, l) ? "" : r.message,
    evidenceUrls: safeJson<string[]>(r.evidence_urls_json, []),
    valueTag: r.value_tag,
    visibility: r.visibility,
    source: r.source,
    createdAt: r.created_at,
    mine: v.personId === r.from_person_id ? "sent" : v.personId === r.to_person_id ? "received" : null,
    hidden: r.hidden_at !== null,
    hiddenReason: mod ? r.hidden_reason : null,
    hiddenAt: mod ? r.hidden_at : null,
    canHide: r.hidden_at === null && canHideKudos(v, r, l),
  };
}

export function youOf(ws: string, personId: string, now = Date.now()): KudosYou {
  const d = db();
  const sent = (d.prepare("SELECT COUNT(*) AS n FROM kudos WHERE workspace_id = ? AND from_person_id = ? AND created_at > ? AND created_at <= ?").get(ws, personId, now - 7 * DAY, now) as { n: number }).n;
  const received = (d.prepare("SELECT COUNT(*) AS n FROM kudos WHERE workspace_id = ? AND to_person_id = ? AND hidden_at IS NULL").get(ws, personId) as { n: number }).n;
  return { sentThisWeek: sent, remainingThisWeek: Math.max(0, KUDOS_WEEKLY_LIMIT - sent), weeklyLimit: KUDOS_WEEKLY_LIMIT, perPersonLimit: KUDOS_PER_PERSON_LIMIT, received };
}

export type SendInput = { toPersonId?: unknown; message?: unknown; evidenceUrls?: unknown; valueTag?: unknown; visibility?: unknown };

export function sendKudos(ctx: AccessCtx, input: SendInput, opts: { now?: number; source?: KudosSource } = {}): KudosSendResponse {
  const ws = ctx.workspaceId;
  const now = opts.now ?? Date.now();
  const from = ctx.personId;
  if (!from) throw new Forbidden("Your login is not linked to a person yet, so kudos cannot be sent from it.");
  const to = typeof input.toPersonId === "string" ? input.toPersonId : "";
  const message = typeof input.message === "string" ? input.message.trim() : "";
  if (!to) throw new KudosError("Choose who the kudos is for.");
  if (to === from) throw new KudosError("You cannot send kudos to yourself.", 400, "self_kudos");
  if (!message) throw new KudosError("Write a message: say what they did and why it mattered.", 400, "message_required");
  if (message.length > KUDOS_MESSAGE_MAX) throw new KudosError(`Keep the message to ${KUDOS_MESSAGE_MAX} characters or fewer.`, 400, "message_too_long");
  const visibility = (input.visibility ?? "org") as KudosVisibility;
  if (!KUDOS_VISIBILITIES.includes(visibility)) throw new KudosError("Visibility must be org, team or private.");
  let valueTag: string | null = null;
  if (input.valueTag !== undefined && input.valueTag !== null && input.valueTag !== "") {
    if (typeof input.valueTag !== "string" || !/^[a-z][a-z0-9 _-]{0,39}$/i.test(input.valueTag.trim())) throw new KudosError("A value tag is a short word such as teamwork.");
    valueTag = input.valueTag.trim().toLowerCase();
  }
  const urls = cleanUrls(input.evidenceUrls);
  if (!activePerson(ws, to)) throw new KudosError("That person is not in this org.", 404);

  const id = randomUUID();
  tx(() => {
    const d = db();
    const since = now - 7 * DAY;
    const total = (d.prepare("SELECT COUNT(*) AS n FROM kudos WHERE workspace_id = ? AND from_person_id = ? AND created_at > ? AND created_at <= ?").get(ws, from, since, now) as { n: number }).n;
    if (total >= KUDOS_WEEKLY_LIMIT) throw new KudosError(`You have used your ${KUDOS_WEEKLY_LIMIT} kudos for this week. Your allowance comes back as your oldest kudos passes 7 days.`, 429, "weekly_limit");
    const same = (d.prepare("SELECT COUNT(*) AS n FROM kudos WHERE workspace_id = ? AND from_person_id = ? AND to_person_id = ? AND created_at > ? AND created_at <= ?").get(ws, from, to, since, now) as { n: number }).n;
    if (same >= KUDOS_PER_PERSON_LIMIT) throw new KudosError(`You can send at most ${KUDOS_PER_PERSON_LIMIT} kudos to the same person in a week.`, 429, "per_person_limit");
    d.prepare("INSERT INTO kudos (id, workspace_id, from_person_id, to_person_id, message, evidence_urls_json, value_tag, visibility, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
      id, ws, from, to, message, JSON.stringify(urls), valueTag, visibility, opts.source ?? "app", now,
    );
  });
  const row = db().prepare("SELECT * FROM kudos WHERE id = ?").get(id) as Row;
  const l = new Lookups(ws);
  return { kudos: toItem(ctx, row, personNames(ws, [from, to]), l), you: youOf(ws, from, now) };
}

export type FeedOpts = { scope?: "all" | "team" | "sent" | "received" | "hidden"; limit?: number; before?: number; now?: number };

// The feed: only what this viewer may see. "team" narrows to kudos involving the viewer's team. "hidden" is the moderators' audit list.
export function listFeed(ctx: AccessCtx, opts: FeedOpts = {}): KudosFeedResponse {
  const ws = ctx.workspaceId;
  const limit = Math.min(Math.max(opts.limit ?? 30, 1), 100);
  const scope = opts.scope ?? "all";
  if (scope === "hidden" && !isModerator(ctx)) throw new Forbidden("Only HR and admins can see hidden kudos.");
  const l = new Lookups(ws);
  const myTeam = ctx.personId ? l.team(ctx.personId) : new Set<string>();
  const out: Row[] = [];
  let cursor = opts.before ?? Number.MAX_SAFE_INTEGER;
  let cursorId = ""; // (created_at, id) cursor inside this call, so rows sharing a millisecond are never skipped at a chunk boundary
  let more = false;
  // page through the table in chunks until enough VISIBLE rows are found (hidden-from-this-viewer rows are skipped)
  for (;;) {
    const chunk = db().prepare("SELECT * FROM kudos WHERE workspace_id = ? AND (created_at < ? OR (created_at = ? AND id < ?)) ORDER BY created_at DESC, id DESC LIMIT 200").all(ws, cursor, cursor, cursorId) as Row[];
    for (const r of chunk) {
      cursor = r.created_at;
      cursorId = r.id;
      if (scope === "hidden") {
        if (r.hidden_at === null) continue;
      } else if (r.hidden_at !== null) {
        if (r.from_person_id !== ctx.personId) continue; // the sender still sees their own, flagged hidden
      }
      if (scope !== "hidden" && !canSeeKudos(ctx, r, l)) continue;
      if (scope === "sent" && r.from_person_id !== ctx.personId) continue;
      if (scope === "received" && r.to_person_id !== ctx.personId) continue;
      if (scope === "team" && !(myTeam.has(r.from_person_id) || myTeam.has(r.to_person_id))) continue;
      // a page never ends inside a group of kudos sharing a millisecond: the next page starts strictly before it
      if (out.length >= limit && r.created_at !== out[out.length - 1].created_at) {
        more = true;
        break;
      }
      out.push(r);
    }
    if (more || chunk.length < 200) break;
  }
  const names = personNames(ws, out.flatMap((r) => [r.from_person_id, r.to_person_id]));
  const items = out.map((r) => toItem(ctx, r, names, l));
  return { items, nextBefore: more && out.length ? out[out.length - 1].created_at : null, you: ctx.personId ? youOf(ws, ctx.personId, opts.now) : null, valueTags: VALUE_TAG_SUGGESTIONS, canModerate: isModerator(ctx) };
}

// Hide one kudos with a reason: HR and admins, or the recipient's manager. Audited, with the reason but not the message.
export function hideKudos(ctx: AccessCtx, id: string, reason: unknown, now = Date.now()): KudosItem {
  const ws = ctx.workspaceId;
  const r = db().prepare("SELECT * FROM kudos WHERE id = ? AND workspace_id = ?").get(id, ws) as Row | undefined;
  if (!r) throw new KudosError("No such kudos.", 404);
  const l = new Lookups(ws);
  if (!canHideKudos(ctx, r, l)) throw new Forbidden("Only HR, an admin or the recipient's manager can hide a kudos.");
  // moderators hide what they can see: a private kudos is hidden by its recipient's manager (or the two people), not by HR
  if (!canSeeKudos(ctx, r, l)) throw new Forbidden("Only HR, an admin or the recipient's manager can hide a kudos.");
  const why = typeof reason === "string" ? reason.trim() : "";
  if (why.length < 3) throw new KudosError("Say why it is being hidden.", 400, "reason_required");
  if (why.length > 500) throw new KudosError("Keep the reason to 500 characters or fewer.");
  if (r.hidden_at !== null) throw new KudosError("This kudos is already hidden.", 409, "already_hidden");
  db().prepare("UPDATE kudos SET hidden_by = ?, hidden_reason = ?, hidden_at = ? WHERE id = ?").run(ctx.userId, why, now, id);
  // stored digests may carry the message: drop them so they are rebuilt without it on the next read
  const escaped = JSON.stringify(r.message).slice(1, -1);
  if (escaped) db().prepare("DELETE FROM digests WHERE workspace_id = ? AND instr(payload_json, ?) > 0").run(ws, escaped);
  audit(ws, ctx.userId, "kudos.hide", { kind: "kudos", id }, { reason: why, fromPersonId: r.from_person_id, toPersonId: r.to_person_id }, now);
  const fresh = db().prepare("SELECT * FROM kudos WHERE id = ?").get(id) as Row;
  return toItem(ctx, fresh, personNames(ws, [fresh.from_person_id, fresh.to_person_id]), l);
}

// Kudos a person received in a range, as the viewer may see them (hidden ones never). Used by the appraisal export and digests.
export function kudosReceived(viewer: Viewer, personId: string, from: number, to: number): { id: string; fromPersonId: string; fromName: string; message: string; valueTag: string | null; evidenceUrls: string[]; createdAt: number }[] {
  const ws = viewer.workspaceId;
  const rows = db().prepare("SELECT * FROM kudos WHERE workspace_id = ? AND to_person_id = ? AND hidden_at IS NULL AND created_at >= ? AND created_at <= ? ORDER BY created_at DESC").all(ws, personId, from, to) as Row[];
  const l = new Lookups(ws);
  const seen = rows.filter((r) => canSeeKudos(viewer, r, l));
  const names = personNames(ws, seen.map((r) => r.from_person_id));
  return seen.map((r) => ({ id: r.id, fromPersonId: r.from_person_id, fromName: names.get(r.from_person_id) ?? "Someone", message: r.message, valueTag: r.value_tag, evidenceUrls: safeJson<string[]>(r.evidence_urls_json, []), createdAt: r.created_at }));
}
