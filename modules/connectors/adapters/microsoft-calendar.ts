import { ConnectorError, domainOf } from "../oauth";
import { calendarSink } from "../sinks";
import type { CalendarEventMeta } from "../types";
import { shapeEvent, type ShapeOpts } from "./calendar-shape";
import type { DataCheckResult } from "../types";
import type { Adapter } from "./types";

// Outlook / Teams calendar through Microsoft Graph (calendarView delta). Same metadata-only output as Google. Written from
// Microsoft's documentation and exercised with recorded fixtures and an injected fetch; no live tenant was available.
const GRAPH = "https://graph.microsoft.com";
const DAY = 86_400_000;
const PAGE_CAP = 20;
const BACKFILL_DAYS = 120;
const LOOKAHEAD_DAYS = 60;

type GEvent = {
  id?: string;
  subject?: string;
  start?: { dateTime?: string };
  end?: { dateTime?: string };
  isAllDay?: boolean;
  isCancelled?: boolean;
  responseStatus?: { response?: string };
  attendees?: { type?: string; emailAddress?: { address?: string } }[];
  organizer?: { emailAddress?: { address?: string } };
  "@removed"?: unknown;
};
type GPage = { value?: GEvent[]; "@odata.nextLink"?: string; "@odata.deltaLink"?: string };
type Cursor = { deltaLink?: string; resume?: string };

class Unauthorized extends Error {}

// Graph returns UTC when asked with Prefer: outlook.timezone="UTC", as "2026-11-30T09:00:00.0000000" (no zone suffix).
const utc = (s?: string) => {
  const t = s ? Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`) : NaN;
  return Number.isFinite(t) ? t : null;
};

// Links stored in a cursor are only ever followed on Graph itself, so a tampered cursor cannot send the token elsewhere.
const safeLink = (l: string) => {
  try {
    return new URL(l).origin === GRAPH;
  } catch {
    return false;
  }
};

export function graphEventMeta(e: GEvent, o: ShapeOpts & { mirrorTags?: boolean }): CalendarEventMeta | "removed" | null {
  if (!e.id) return null;
  if (e["@removed"] || e.isCancelled || e.responseStatus?.response === "declined") return "removed";
  const s = utc(e.start?.dateTime);
  const en = utc(e.end?.dateTime);
  if (s === null || en === null) return null;
  const people = (e.attendees ?? []).filter((a) => a.type !== "resource" && a.emailAddress?.address).map((a) => a.emailAddress!.address!);
  const org = e.organizer?.emailAddress?.address;
  return shapeEvent({ id: e.id, startMs: s, endMs: Math.max(en, s), allDay: !!e.isAllDay, attendeeEmails: org ? [...people, org] : people, title: o.mirrorTags ? e.subject : null }, o);
}

async function get(f: typeof fetch, token: string, url: string): Promise<GPage> {
  const res = await f(url, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json", Prefer: 'odata.maxpagesize=200, outlook.timezone="UTC"' }, signal: AbortSignal.timeout(20_000) });
  if (res.status === 401 || res.status === 403) throw new Unauthorized();
  if (res.status === 410) throw new Error("gone");
  if (!res.ok) throw new Error(`Microsoft Graph answered ${res.status}.`);
  return (await res.json()) as GPage;
}

const startUrl = (now: number, mirrorTags: boolean) => {
  const u = new URL(`${GRAPH}/v1.0/me/calendarView/delta`);
  u.searchParams.set("startDateTime", new Date(now - BACKFILL_DAYS * DAY).toISOString());
  u.searchParams.set("endDateTime", new Date(now + LOOKAHEAD_DAYS * DAY).toISOString());
  u.searchParams.set("$select", `id,start,end,isAllDay,isCancelled,attendees,organizer,responseStatus${mirrorTags ? ",subject" : ""}`);
  return u.toString();
};

export const microsoftCalendarAdapter: Adapter = {
  async identify(tr, { deps }) {
    const res = await deps.fetch(`${GRAPH}/v1.0/me?$select=id,mail,userPrincipalName`, { headers: { Authorization: `Bearer ${tr.tokens.access}` }, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new ConnectorError("Could not read your Microsoft account. Try again.", false, 502);
    const me = (await res.json()) as { id?: string; mail?: string; userPrincipalName?: string };
    if (!me.id) throw new ConnectorError("Microsoft did not say which account this is. Try again.", false, 502);
    const domain = domainOf(me.mail) ?? domainOf(me.userPrincipalName);
    return { externalId: me.id, externalDomain: domain, label: domain };
  },

  async sync({ account, token, deps, internalDomains }) {
    const shape = { internalDomains, accountDomain: account.externalDomain, clientTag: account.clientTag, mirrorTags: !!account.settings.mirrorTags };
    let cursor = (account.cursor as Cursor | null) ?? {};
    let fullResync = false;
    for (;;) {
      const events: CalendarEventMeta[] = [];
      const removed: string[] = [];
      let url = cursor.resume && safeLink(cursor.resume) ? cursor.resume : cursor.deltaLink && safeLink(cursor.deltaLink) ? cursor.deltaLink : startUrl(deps.now, shape.mirrorTags);
      try {
        for (let n = 0; ; n++) {
          const p = await get(deps.fetch, token, url);
          for (const it of p.value ?? []) {
            const m = graphEventMeta(it, shape);
            if (m === "removed") removed.push(it.id!);
            else if (m) events.push(m);
          }
          const next = p["@odata.nextLink"];
          if (next) {
            if (!safeLink(next)) throw new Error("Microsoft Graph returned an unexpected link.");
            if (n + 1 >= PAGE_CAP) return { cursor: { resume: next }, counts: { events: events.length, removed: removed.length }, notes: ["A large calendar: counts may be incomplete until the next sync finishes."], partial: true, events, removedIds: removed };
            url = next;
            continue;
          }
          const delta = p["@odata.deltaLink"];
          if (!delta || !safeLink(delta)) throw new Error("Microsoft Graph did not return a delta link.");
          return { cursor: { deltaLink: delta }, counts: { events: events.length, removed: removed.length }, notes: fullResync ? ["The saved position had expired, so the calendar was read again from the start."] : [], events, removedIds: removed };
        }
      } catch (e) {
        if (e instanceof Unauthorized) throw new ConnectorError("Microsoft no longer allows DigiOrbit to read this calendar. Reconnect it.", true);
        if ((e as Error).message !== "gone" || fullResync) throw e;
        fullResync = true;
        cursor = {};
      }
    }
  },

  async dataCheck({ account, token, deps, internalDomains }, out): Promise<DataCheckResult> {
    const to = deps.now;
    const from = to - 7 * DAY;
    // a second route: the plain calendarView (no delta) for the last 7 days
    const shape = { internalDomains, accountDomain: account.externalDomain, clientTag: account.clientTag };
    let theirs = 0;
    let url: string | undefined = `${GRAPH}/v1.0/me/calendarView?startDateTime=${encodeURIComponent(new Date(from).toISOString())}&endDateTime=${encodeURIComponent(new Date(to).toISOString())}&$top=200&$select=id,start,end,isAllDay,isCancelled,attendees,organizer,responseStatus`;
    for (let i = 0; url && i < PAGE_CAP; i++) {
      const p: GPage = await get(deps.fetch, token, url);
      for (const it of p.value ?? []) {
        const m = graphEventMeta(it, shape);
        if (m && m !== "removed" && m.startMs >= from && m.startMs < to) theirs++;
      }
      const next: string | undefined = p["@odata.nextLink"];
      url = next && safeLink(next) ? next : undefined;
    }
    const sink = calendarSink();
    if (out.partial) return { ok: true, message: "Skipped while a large calendar is still being read.", checkedAt: deps.now, counts: { microsoft: theirs } };
    if (!sink?.countEvents) return { ok: true, message: `Outlook has ${theirs} meetings in the last 7 days. They are not compared yet because the calendar store is not connected.`, checkedAt: deps.now, counts: { microsoft: theirs } };
    const ours = sink.countEvents({ workspaceId: account.workspaceId, accountId: account.id, personId: account.personId, connector: account.connector, clientTag: account.clientTag }, from, to);
    return ours === theirs
      ? { ok: true, message: `Checked: ${theirs} meetings in the last 7 days, the same in Outlook and in DigiOrbit.`, checkedAt: deps.now, counts: { microsoft: theirs, digiorbit: ours } }
      : { ok: false, message: `Outlook has ${theirs} meetings in the last 7 days but DigiOrbit has ${ours}. Try Sync now.`, checkedAt: deps.now, counts: { microsoft: theirs, digiorbit: ours } };
  },
};
