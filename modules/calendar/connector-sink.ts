import { randomUUID } from "node:crypto";
import { db, tx } from "@/lib/db";
import { setCalendarSink } from "@/modules/connectors/sinks";
import type { CalendarAccountRef, CalendarEventMeta, CalendarSink } from "@/modules/connectors/types";
import { extHash } from "./store";

// Where meetings read from a connected Google or Outlook account are stored. The connector hands over metadata only (times,
// counts, attendee DOMAINS, a client hint); this sink keeps one calendar_sources row per connected account (its id IS the
// connector account id, kind "google", cursor "connector:<connector>") so the same meetings table, privacy rules and reads as
// iCal links apply. Titles, names and addresses never arrive here, so none can be stored. Unlinking the account purges the
// source row and every meeting under it. The row is created by the first sync and the sync checks the account still exists.

export const CONNECTOR_CURSOR_PREFIX = "connector:";
const LABELS: Record<string, string> = { google_calendar: "Google Calendar", microsoft_calendar: "Outlook calendar" };

const lc = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

function clientFor(workspaceId: string, hint: string | undefined): { clientId: string | null; via: "tag" | "domain" | "none" } {
  const h = lc(hint);
  if (!h) return { clientId: null, via: "none" };
  const clients = db().prepare("SELECT id, name, domains_json FROM calendar_clients WHERE workspace_id = ?").all(workspaceId) as { id: string; name: string; domains_json: string }[];
  const byName = clients.find((c) => lc(c.name) === h);
  if (byName) return { clientId: byName.id, via: "tag" };
  for (const c of clients) {
    let domains: string[] = [];
    try {
      domains = (JSON.parse(c.domains_json) as string[]).map(lc);
    } catch {
      /* a damaged list matches nothing */
    }
    if (domains.includes(h)) return { clientId: c.id, via: "domain" };
  }
  return { clientId: null, via: "none" };
}

function ensureSource(a: CalendarAccountRef, now: number): boolean {
  if (!a.personId) return false; // org-level accounts have no person: nothing to attach meetings to
  const own = db().prepare("SELECT 1 FROM people WHERE id = ? AND workspace_id = ?").get(a.personId, a.workspaceId);
  if (!own) return false;
  const tag = clientFor(a.workspaceId, a.clientTag ?? undefined);
  db()
    .prepare("INSERT OR IGNORE INTO calendar_sources (id, workspace_id, person_id, kind, client_id, label, url_enc, status, cursor, created_at) VALUES (?, ?, ?, 'google', ?, ?, NULL, 'ok', ?, ?)")
    .run(a.accountId, a.workspaceId, a.personId, tag.clientId, LABELS[a.connector] ?? "Connected calendar", `${CONNECTOR_CURSOR_PREFIX}${a.connector}`, now);
  db().prepare("UPDATE calendar_sources SET status = 'ok', last_error = NULL, last_sync_at = ?, client_id = ? WHERE id = ? AND workspace_id = ?").run(now, tag.clientId, a.accountId, a.workspaceId);
  return true;
}

const hashOf = (accountId: string, eventId: string) => extHash(accountId, eventId, 0); // by event id only, so a moved event updates its row

export const calendarConnectorSink: CalendarSink = {
  upsertEvents(a, events: CalendarEventMeta[]) {
    const now = Date.now();
    tx(() => {
      if (!ensureSource(a, now)) return;
      const up = db().prepare(
        `INSERT INTO meetings (id, workspace_id, person_id, source_id, ext_hash, start_at, end_at, duration_min, all_day, scope, attendee_count, attendee_domains_json, client_id, via, title, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
         ON CONFLICT(source_id, ext_hash) DO UPDATE SET start_at = excluded.start_at, end_at = excluded.end_at, duration_min = excluded.duration_min, all_day = excluded.all_day, scope = excluded.scope,
           attendee_count = excluded.attendee_count, attendee_domains_json = excluded.attendee_domains_json, client_id = excluded.client_id, via = excluded.via`,
      );
      for (const e of events) {
        const hint = clientFor(a.workspaceId, e.clientHint);
        const minutes = e.allDay ? 0 : Math.max(0, Math.round((e.endMs - e.startMs) / 60_000));
        const domains = [...new Set(e.attendeeDomains.map(lc).filter(Boolean))].sort().slice(0, 25);
        up.run(
          randomUUID(), a.workspaceId, a.personId, a.accountId, hashOf(a.accountId, e.id), e.startMs, e.allDay ? e.startMs + 86_400_000 : e.endMs, minutes, e.allDay ? 1 : 0,
          e.internal ? "internal" : "external", Math.max(0, Math.floor(e.attendeeCount)), JSON.stringify(domains), hint.clientId, hint.via, now,
        );
      }
    });
  },

  removeEvents(a, eventIds) {
    const del = db().prepare("DELETE FROM meetings WHERE source_id = ? AND workspace_id = ? AND ext_hash = ?");
    tx(() => {
      for (const id of eventIds) del.run(a.accountId, a.workspaceId, hashOf(a.accountId, id));
    });
  },

  purgeAccount(a) {
    tx(() => {
      db().prepare("DELETE FROM meetings WHERE source_id = ? AND workspace_id = ?").run(a.accountId, a.workspaceId);
      db().prepare("DELETE FROM calendar_sources WHERE id = ? AND workspace_id = ?").run(a.accountId, a.workspaceId);
    });
  },

  countEvents(a, fromMs, toMs) {
    const r = db().prepare("SELECT COUNT(*) AS n FROM meetings WHERE source_id = ? AND workspace_id = ? AND start_at >= ? AND start_at < ?").get(a.accountId, a.workspaceId, fromMs, toMs) as { n: number };
    return Number(r.n);
  },
};

// Registered once, when the module is first imported by the jobs worker or a route. The registry lives on globalThis.
setCalendarSink(calendarConnectorSink);
