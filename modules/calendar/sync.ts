import { randomUUID } from "node:crypto";
import { db, tx } from "@/lib/db";
import { audit } from "@/modules/audit";
import { enqueue, registerHandler, type Job } from "@/modules/jobs";
import "./connector-sink"; // registers the sink that stores meetings read by the Google and Outlook connectors
import { parseIcs, type RawEvent } from "./ics";
import { CalendarNetError, safeFetchText } from "./net";
import { domainOfEmail, extHash, getSettings, getSourceRow, googleConfigured, listClients, listTags, sourceUrl, type CalendarClient, type CalendarTag, type SourceRow } from "./store";

// Calendar sync: one "calendar.sync" job per source. It fetches the calendar, turns each event into a meeting that holds
// only times, counts, attendee DOMAINS and a client tag, and drops everything else (titles unless the org opted in,
// organisers, attendee names and e-mails). Unlinking a source stops this at the next write (the row is checked inside the
// same transaction that writes) and its meetings are deleted by store.deleteSource.

export const CALENDAR_SYNC = "calendar.sync";
const DAY = 86_400_000;
const HOUR = 3_600_000;
export const FIRST_LOOKBACK_DAYS = 90;
const OVERLAP_MS = 2 * DAY; // each sync re-reads a little before the cursor, so edits and cancellations are picked up

// A provider fetches events for a source kind that is not a plain iCal address (Google, Microsoft). The connectors module
// registers one when its app is configured; with none registered the source reports "not configured" and collects nothing.
export type CalendarProvider = { configured: () => boolean; fetchEvents: (source: SourceRow, win: { from: number; to: number }) => Promise<RawEvent[]> };
const providers = new Map<string, CalendarProvider>();
export const registerCalendarProvider = (kind: string, p: CalendarProvider) => void providers.set(kind, p);

let fetchOverride: ((url: string) => Promise<string>) | null = null;
// Tests and fixtures: replaces the network fetch of iCal addresses. null puts the real, SSRF-safe fetch back.
export const setCalendarFetch = (fn: ((url: string) => Promise<string>) | null) => void (fetchOverride = fn);

export type SyncOutcome = { ok: boolean; imported?: number; removed?: number; skipped?: number; notConfigured?: boolean; unlinked?: boolean; error?: string; window?: { from: number; to: number } };

const OWN_NOISE = new Set(["resource.calendar.google.com", "group.calendar.google.com", "group.v.calendar.google.com"]);

export type TagContext = { clients: CalendarClient[]; tags: CalendarTag[]; internal: Set<string> };

// How a meeting is tied to a client: the source's client first, then a tag pattern, then an attendee domain. Pure.
export function tagMeeting(ev: Pick<RawEvent, "title" | "organizer">, domains: string[], source: Pick<SourceRow, "client_id">, ctx: TagContext): { clientId: string | null; via: "source" | "tag" | "domain" | "none" } {
  if (source.client_id) return { clientId: source.client_id, via: "source" };
  const title = ev.title.toLowerCase();
  const org = (ev.organizer ?? "").toLowerCase();
  for (const t of ctx.tags) {
    const p = t.pattern.toLowerCase();
    if (title.includes(p) || (org && org.includes(p))) return { clientId: t.clientId, via: "tag" };
  }
  for (const c of ctx.clients) if (c.domains.some((d) => domains.includes(d) && !ctx.internal.has(d))) return { clientId: c.id, via: "domain" };
  return { clientId: null, via: "none" };
}

export type MeetingDraft = { extHash: string; startAt: number; endAt: number; durationMin: number; allDay: boolean; scope: "internal" | "external"; attendeeCount: number; attendeeDomains: string[]; clientId: string | null; via: string; title: string | null };

// The ONLY place an event becomes a stored meeting. Everything that identifies a person or a conversation is dropped here.
export function toMeeting(ev: RawEvent, source: Pick<SourceRow, "id" | "client_id" | "kind">, ctx: TagContext, storeTitles: boolean): MeetingDraft | null {
  const emails = ev.attendees.filter((e) => !OWN_NOISE.has(domainOfEmail(e) ?? ""));
  const domains = [...new Set(emails.map(domainOfEmail).filter((d): d is string => !!d))].sort().slice(0, 25);
  const tag = tagMeeting(ev, domains, source, ctx);
  if (source.kind === "mirror" && tag.via !== "tag") return null; // a mirror keeps ONLY the events that match a tag of the person
  const outside = domains.filter((d) => !ctx.internal.has(d));
  const scope: "internal" | "external" = source.client_id ? "external" : ctx.internal.size ? (outside.length ? "external" : "internal") : domains.length > 1 ? "external" : "internal";
  const minutes = ev.allDay ? 0 : Math.max(0, Math.round((ev.end - ev.start) / 60_000));
  return {
    extHash: extHash(source.id, ev.uid, ev.start),
    startAt: ev.start,
    endAt: ev.allDay ? ev.start + DAY : ev.end,
    durationMin: minutes,
    allDay: ev.allDay,
    scope,
    attendeeCount: emails.length,
    attendeeDomains: domains,
    clientId: tag.clientId,
    via: tag.via,
    title: storeTitles ? ev.title.slice(0, 200) || null : null,
  };
}

const safeError = (e: unknown) => (e instanceof CalendarNetError ? e.message : "The calendar could not be read. Check the address and try again.");

export async function syncSource(workspaceId: string, sourceId: string, opts: { now?: number; full?: boolean } = {}): Promise<SyncOutcome> {
  const now = opts.now ?? Date.now();
  const src = getSourceRow(workspaceId, sourceId);
  if (!src) return { ok: false, unlinked: true, error: "This calendar was unlinked." }; // collection stops here
  if (src.cursor?.startsWith("connector:")) return { ok: true, imported: 0 }; // filled by its connector account (modules/connectors), not by this job
  const mark = (status: string, error: string | null, extra: { cursor?: string | null; syncedAt?: number | null } = {}) =>
    db().prepare("UPDATE calendar_sources SET status = ?, last_error = ?, cursor = COALESCE(?, cursor), last_sync_at = COALESCE(?, last_sync_at) WHERE id = ? AND workspace_id = ?").run(status, error, extra.cursor ?? null, extra.syncedAt ?? null, sourceId, workspaceId);

  const provider = src.kind === "ics" || src.kind === "mirror" ? null : providers.get(src.kind);
  if (src.kind === "google" && !googleConfigured()) {
    mark("not_configured", "Google Calendar is not set up for this organisation yet.");
    return { ok: false, notConfigured: true, error: "Google Calendar is not set up for this organisation yet." };
  }
  if (!provider && src.kind !== "ics" && src.kind !== "mirror") {
    mark("not_configured", "This calendar type is not connected yet.");
    return { ok: false, notConfigured: true, error: "This calendar type is not connected yet." };
  }

  const lookback = (opts.full ? 365 : FIRST_LOOKBACK_DAYS) * DAY;
  const cursor = src.cursor ? Number(src.cursor) : NaN;
  const from = Number.isFinite(cursor) && !opts.full ? Math.max(now - lookback, cursor - OVERLAP_MS) : now - lookback;
  const to = now;

  let events: RawEvent[];
  let truncated = false;
  try {
    if (provider) events = (await provider.fetchEvents(src, { from, to })).filter((e) => e.start >= from && e.start < to);
    else {
      const url = sourceUrl(src);
      if (!url) throw new CalendarNetError("The calendar address is missing. Reconnect the calendar.");
      const text = await (fetchOverride ?? ((u: string) => safeFetchText(u)))(url);
      const r = parseIcs(text, { from, to, defaultTz: process.env.DIGIORBIT_TZ });
      events = r.events;
      truncated = r.truncated;
    }
  } catch (e) {
    if (getSourceRow(workspaceId, sourceId)) mark("error", safeError(e));
    return { ok: false, error: safeError(e), window: { from, to } };
  }

  const person = db().prepare("SELECT email FROM people WHERE id = ? AND workspace_id = ?").get(src.person_id, workspaceId) as { email: string | null } | undefined;
  const settings = getSettings(workspaceId);
  const internal = new Set(settings.internalDomains);
  const own = domainOfEmail(person?.email);
  if (own) internal.add(own);
  const ctx: TagContext = { clients: listClients(workspaceId), tags: listTags(workspaceId, src.person_id), internal };
  const drafts = new Map<string, MeetingDraft>();
  let skipped = 0;
  for (const ev of events) {
    const m = toMeeting(ev, src, ctx, settings.storeTitles);
    if (m) drafts.set(m.extHash, m);
    else skipped++;
  }

  return tx(() => {
    // unlinked while the calendar was downloading: write nothing
    if (!getSourceRow(workspaceId, sourceId)) return { ok: false, unlinked: true, error: "This calendar was unlinked." };
    const up = db().prepare(
      `INSERT INTO meetings (id, workspace_id, person_id, source_id, ext_hash, start_at, end_at, duration_min, all_day, scope, attendee_count, attendee_domains_json, client_id, via, title, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(source_id, ext_hash) DO UPDATE SET start_at = excluded.start_at, end_at = excluded.end_at, duration_min = excluded.duration_min, all_day = excluded.all_day, scope = excluded.scope,
         attendee_count = excluded.attendee_count, attendee_domains_json = excluded.attendee_domains_json, client_id = excluded.client_id, via = excluded.via, title = excluded.title`,
    );
    for (const m of drafts.values()) up.run(randomUUID(), workspaceId, src.person_id, sourceId, m.extHash, m.startAt, m.endAt, m.durationMin, m.allDay ? 1 : 0, m.scope, m.attendeeCount, JSON.stringify(m.attendeeDomains), m.clientId, m.via, m.title, now);
    let removed = 0;
    if (!truncated) {
      // a meeting that is no longer in the calendar for the window (cancelled, moved out, deleted) is removed here too
      const existing = db().prepare("SELECT id, ext_hash FROM meetings WHERE source_id = ? AND start_at >= ? AND start_at < ?").all(sourceId, from, to) as { id: string; ext_hash: string }[];
      const del = db().prepare("DELETE FROM meetings WHERE id = ?");
      for (const r of existing) if (!drafts.has(r.ext_hash)) removed += Number(del.run(r.id).changes);
    }
    mark("ok", null, { cursor: String(to), syncedAt: now });
    audit(workspaceId, null, "calendar.sync", { kind: "calendar_source", id: sourceId }, { imported: drafts.size, removed, skipped }, now);
    return { ok: true, imported: drafts.size, removed, skipped, window: { from, to } };
  });
}

registerHandler(CALENDAR_SYNC, async (job: Job) => {
  const { sourceId, full } = job.payload as { sourceId: string; full?: boolean };
  const r = await syncSource(job.workspaceId, sourceId, { full: !!full });
  if (!r.ok && !r.unlinked && !r.notConfigured) throw new Error(r.error ?? "The calendar sync failed."); // recorded as the job's error, retried if attempts remain
  return r;
});

export const calendarDedupeKey = (sourceId: string) => `calendar:${sourceId}`;

export function enqueueCalendarSync(workspaceId: string, sourceId: string, opts: { full?: boolean; maxAttempts?: number; now?: number } = {}) {
  return enqueue(workspaceId, CALENDAR_SYNC, { sourceId, full: !!opts.full }, { dedupeKey: calendarDedupeKey(sourceId), maxAttempts: opts.maxAttempts ?? 1, now: opts.now });
}

// CALENDAR_SYNC_EVERY_HOURS (default 3, 0 turns scheduled calendar syncs off).
export function calendarEveryHours(): number {
  const raw = process.env.CALENDAR_SYNC_EVERY_HOURS;
  const n = raw === undefined || raw.trim() === "" ? 3 : Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 3;
}

// Queues a sync for every source not synced within the interval. A source that already had a job in that window (for
// example one that keeps failing) is skipped, so a broken address is not retried every few minutes. The jobs worker calls
// this on its schedule tick.
export function scheduleCalendarSyncs(now = Date.now()): string[] {
  const hours = calendarEveryHours();
  if (!hours) return [];
  const window = hours * HOUR;
  const due = db().prepare("SELECT id, workspace_id, kind FROM calendar_sources WHERE (last_sync_at IS NULL OR last_sync_at < ?) AND (cursor IS NULL OR cursor NOT LIKE 'connector:%')").all(now - window) as { id: string; workspace_id: string; kind: string }[];
  const recent = db().prepare("SELECT 1 FROM jobs WHERE workspace_id = ? AND kind = ? AND json_extract(payload_json, '$.sourceId') = ? AND created_at > ? LIMIT 1");
  const queued: string[] = [];
  for (const s of due) {
    if (s.kind === "google" && !googleConfigured()) continue;
    if (recent.get(s.workspace_id, CALENDAR_SYNC, s.id, now - window)) continue;
    const j = enqueueCalendarSync(s.workspace_id, s.id, { maxAttempts: 2, now });
    if (!j.deduped) queued.push(j.id);
  }
  return queued;
}
