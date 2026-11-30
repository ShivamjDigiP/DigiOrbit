import { checkHostedDomain, countGoogleEvents, GoogleAuthError, syncGoogleCalendar, type GoogleCursor } from "@/lib/platform/google-calendar";
import { ConnectorError, idTokenClaims } from "../oauth";
import { calendarSink } from "../sinks";
import type { DataCheckResult } from "../types";
import type { Adapter } from "./types";

const DAY = 86_400_000;

// Google Calendar (Internal OAuth app): read-only, company accounts only (hd claim), metadata-only output.
export const googleCalendarAdapter: Adapter = {
  async identify(tr, { orgDomains }) {
    const claims = idTokenClaims(tr.raw.id_token);
    const r = checkHostedDomain(claims, orgDomains);
    if (!r.ok) throw new ConnectorError(r.error, false, 403);
    return { externalId: r.sub, externalDomain: r.domain, label: r.domain };
  },

  async sync({ account, token, deps, internalDomains }) {
    const shape = { internalDomains, accountDomain: account.externalDomain, clientTag: account.clientTag };
    try {
      const r = await syncGoogleCalendar({ ...shape, token, cursor: (account.cursor as GoogleCursor | null) ?? null, now: deps.now, fetch: deps.fetch, mirrorTags: !!account.settings.mirrorTags });
      return {
        cursor: r.cursor as Record<string, unknown>,
        counts: { events: r.events.length, removed: r.removedIds.length },
        notes: [...(r.fullResync ? ["The sync token had expired, so the calendar was read again from the start."] : []), ...(r.partial ? ["A large calendar: counts may be incomplete until the next sync finishes."] : [])],
        partial: r.partial,
        events: r.events,
        removedIds: r.removedIds,
      };
    } catch (e) {
      if (e instanceof GoogleAuthError) throw new ConnectorError("Google no longer allows DigiOrbit to read this calendar. Reconnect it.", true);
      throw e;
    }
  },

  async dataCheck({ account, token, deps, internalDomains }, out): Promise<DataCheckResult> {
    const to = deps.now;
    const from = to - 7 * DAY;
    const theirs = await countGoogleEvents({ internalDomains, accountDomain: account.externalDomain, clientTag: account.clientTag, token, fromMs: from, toMs: to, fetch: deps.fetch });
    const sink = calendarSink();
    if (out.partial) return { ok: true, message: "Skipped while a large calendar is still being read.", checkedAt: deps.now, counts: { google: theirs } };
    if (!sink?.countEvents) return { ok: true, message: `Google Calendar has ${theirs} meetings in the last 7 days. They are not compared yet because the calendar store is not connected.`, checkedAt: deps.now, counts: { google: theirs } };
    const ours = sink.countEvents({ workspaceId: account.workspaceId, accountId: account.id, personId: account.personId, connector: account.connector, clientTag: account.clientTag }, from, to);
    return ours === theirs
      ? { ok: true, message: `Checked: ${theirs} meetings in the last 7 days, the same in Google Calendar and in DigiOrbit.`, checkedAt: deps.now, counts: { google: theirs, digiorbit: ours } }
      : { ok: false, message: `Google Calendar has ${theirs} meetings in the last 7 days but DigiOrbit has ${ours}. Try Sync now.`, checkedAt: deps.now, counts: { google: theirs, digiorbit: ours } };
  },
};
