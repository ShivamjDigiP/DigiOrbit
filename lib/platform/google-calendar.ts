import { shapeEvent, type ShapeOpts } from "@/modules/connectors/adapters/calendar-shape";
import type { CalendarEventMeta } from "@/modules/connectors/types";

// Google Calendar API helpers (read-only). Written from Google's documentation and exercised against recorded fixtures with an
// injected fetch (tests/connectors-google.test.ts); no live Google project was available. Only active when
// GOOGLE_CAL_CLIENT_ID and GOOGLE_CAL_CLIENT_SECRET are set (the Internal OAuth app of the org's Google Workspace).
// Add <APP_URL>/api/connectors/google_calendar/callback as an authorised redirect URI in Google Cloud Console.
export const googleCalendarEnabled = (env: NodeJS.ProcessEnv = process.env) => !!env.GOOGLE_CAL_CLIENT_ID?.trim() && !!env.GOOGLE_CAL_CLIENT_SECRET?.trim();

const API = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
const DAY = 86_400_000;
const PAGE_CAP = 20; // pages per run (250 events each); past that the run stops, says so, and the next run continues
export const BACKFILL_DAYS = 120;
export const LOOKAHEAD_DAYS = 60;

type GEvent = {
  id?: string;
  status?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  summary?: string;
  attendees?: { email?: string; resource?: boolean; self?: boolean; responseStatus?: string }[];
};
type GPage = { items?: GEvent[]; nextPageToken?: string; nextSyncToken?: string };

export class GoogleGone extends Error {}
export class GoogleAuthError extends Error {}

// The hosted-domain (hd) claim of a Google ID token must be one of the org's Workspace domains. Consumer accounts have no hd.
export function checkHostedDomain(claims: Record<string, unknown>, orgDomains: string[]): { ok: true; domain: string; sub: string } | { ok: false; error: string } {
  const hd = typeof claims.hd === "string" ? claims.hd.toLowerCase() : "";
  const sub = typeof claims.sub === "string" ? claims.sub : "";
  if (!sub) return { ok: false, error: "Google did not say which account this is. Try again." };
  if (!hd) return { ok: false, error: "Only Google Workspace company accounts can be connected, not personal Google accounts." };
  if (orgDomains.length && !orgDomains.map((d) => d.toLowerCase()).includes(hd)) return { ok: false, error: "That Google account is not on your company's Google Workspace domain." };
  return { ok: true, domain: hd, sub };
}

export type GoogleCursor = { syncToken?: string; resume?: { pageToken: string; timeMin: string; timeMax: string } };
export type GoogleSyncResult = { events: CalendarEventMeta[]; removedIds: string[]; cursor: GoogleCursor; partial: boolean; fullResync: boolean };
export type GoogleSyncOpts = ShapeOpts & { token: string; cursor: GoogleCursor | null; now: number; fetch?: typeof fetch; mirrorTags?: boolean };

async function page(f: typeof fetch, token: string, q: Record<string, string>): Promise<GPage> {
  const u = new URL(API);
  for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v);
  const res = await f(u, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
  if (res.status === 410) throw new GoogleGone();
  if (res.status === 401 || res.status === 403) throw new GoogleAuthError();
  if (!res.ok) throw new Error(`Google Calendar answered ${res.status}.`);
  return (await res.json()) as GPage;
}

const ms = (x?: { dateTime?: string; date?: string }): { ms: number; allDay: boolean } | null => {
  if (x?.dateTime) {
    const t = Date.parse(x.dateTime);
    return Number.isFinite(t) ? { ms: t, allDay: false } : null;
  }
  if (x?.date) {
    const t = Date.parse(`${x.date}T00:00:00Z`);
    return Number.isFinite(t) ? { ms: t, allDay: true } : null;
  }
  return null;
};

// One Google event to the metadata shape, or null when it should not count (cancelled, declined, malformed).
export function googleEventMeta(e: GEvent, o: ShapeOpts & { mirrorTags?: boolean }): CalendarEventMeta | "removed" | null {
  if (!e.id) return null;
  if (e.status === "cancelled") return "removed";
  const self = e.attendees?.find((a) => a.self);
  if (self?.responseStatus === "declined") return "removed";
  const s = ms(e.start);
  const en = ms(e.end);
  if (!s || !en) return null;
  const people = (e.attendees ?? []).filter((a) => !a.resource && a.email);
  return shapeEvent({ id: e.id, startMs: s.ms, endMs: Math.max(en.ms, s.ms), allDay: s.allDay, attendeeEmails: people.map((a) => a.email!), selfEmail: self?.email ?? null, title: o.mirrorTags ? e.summary : null }, o);
}

// Lists events, resuming from the stored sync token. An expired token (410) starts over with a full window. The cursor is
// returned after the last page, so a crash between pages repeats work but never loses any.
export async function syncGoogleCalendar(o: GoogleSyncOpts): Promise<GoogleSyncResult> {
  const f = o.fetch ?? fetch;
  const fields = `nextPageToken,nextSyncToken,items(id,status,start,end,attendees(email,resource,self,responseStatus)${o.mirrorTags ? ",summary" : ""})`;
  const base = { singleEvents: "true", showDeleted: "true", maxResults: "250", fields };
  let fullResync = false;
  let cursor = o.cursor ?? {};
  for (;;) {
    const events: CalendarEventMeta[] = [];
    const removed: string[] = [];
    let q: Record<string, string>;
    let window: { timeMin: string; timeMax: string } | null = null;
    if (cursor.syncToken) q = { ...base, syncToken: cursor.syncToken };
    else if (cursor.resume) {
      window = { timeMin: cursor.resume.timeMin, timeMax: cursor.resume.timeMax };
      q = { ...base, ...window, pageToken: cursor.resume.pageToken };
    } else {
      window = { timeMin: new Date(o.now - BACKFILL_DAYS * DAY).toISOString(), timeMax: new Date(o.now + LOOKAHEAD_DAYS * DAY).toISOString() };
      q = { ...base, ...window };
    }
    try {
      for (let n = 0; ; n++) {
        const p = await page(f, o.token, q);
        for (const it of p.items ?? []) {
          const m = googleEventMeta(it, o);
          if (m === "removed") removed.push(it.id!);
          else if (m) events.push(m);
        }
        if (p.nextPageToken) {
          if (n + 1 >= PAGE_CAP) return { events, removedIds: removed, cursor: cursor.syncToken ? { syncToken: cursor.syncToken } : { resume: { pageToken: p.nextPageToken, timeMin: window!.timeMin, timeMax: window!.timeMax } }, partial: true, fullResync };
          q = { ...q, pageToken: p.nextPageToken };
          continue;
        }
        if (!p.nextSyncToken) throw new Error("Google Calendar did not return a sync token.");
        return { events, removedIds: removed, cursor: { syncToken: p.nextSyncToken }, partial: false, fullResync };
      }
    } catch (e) {
      if (!(e instanceof GoogleGone) || fullResync) throw e;
      fullResync = true; // the sync token expired: read the whole window again
      cursor = {};
    }
  }
}

// An independent recount for the Data check: events that START in [from, to), listed without the sync token.
export async function countGoogleEvents(o: ShapeOpts & { token: string; fromMs: number; toMs: number; fetch?: typeof fetch }): Promise<number> {
  const f = o.fetch ?? fetch;
  let n = 0;
  let pageToken: string | undefined;
  for (let i = 0; i < PAGE_CAP; i++) {
    const p = await page(f, o.token, {
      singleEvents: "true", maxResults: "250", timeMin: new Date(o.fromMs).toISOString(), timeMax: new Date(o.toMs).toISOString(),
      fields: "nextPageToken,items(id,status,start,end,attendees(self,responseStatus))", ...(pageToken ? { pageToken } : {}),
    });
    for (const it of p.items ?? []) {
      const m = googleEventMeta(it, o);
      if (m && m !== "removed" && m.startMs >= o.fromMs && m.startMs < o.toMs) n++;
    }
    if (!p.nextPageToken) break;
    pageToken = p.nextPageToken;
  }
  return n;
}
