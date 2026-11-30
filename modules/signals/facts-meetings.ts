import { db } from "@/lib/db";
import type { Fact } from "./facts";

// Meeting facts for the person page: plain counts and hours of meetings from the calendars the person connected, with the
// period. Never titles, never attendee names (the calendar tables do not hold them). null = no calendar connected yet or
// none synced yet, never 0. Used by modules/signals/facts.ts (the "meetings.client" fact and PersonFacts.meetings).

export type MeetingFacts = {
  period: { from: number | null; to: number };
  calendars: number; // calendars this person connected
  syncedAt: number | null;
  meetings: number; // all meetings in the period (all-day events not counted)
  clientMeetings: number; // tagged to a client (calendar of the client, a tag, or the attendees' company domain)
  clientHours: number; // time in those meetings, hours with one decimal
  externalMeetings: number; // with people from other companies, tagged or not
  internalMeetings: number;
  allDayLeftOut: number;
  clients: { clientId: string; name: string; meetings: number; hours: number }[]; // A to Z, plain figures
  recent: { startAt: number; endAt: number; durationMin: number; clientName: string | null }[]; // newest first, capped
};

// Roles that carry meeting facts even when their template does not list the signal.
export const MEETING_ROLES = new Set(["bde", "client_success", "manager"]);
export const meetingsApply = (roleKey: string | null, signalKeys: readonly string[]) => signalKeys.includes("meetings.client") || (!!roleKey && MEETING_ROLES.has(roleKey));

const MAX_RECENT = 25;
const hours1 = (minutes: number) => Math.round(minutes / 6) / 10;

export function meetingFacts(workspaceId: string, personId: string, from: number | null, to: number): MeetingFacts | null {
  const src = db().prepare("SELECT COUNT(*) AS n, MAX(last_sync_at) AS synced FROM calendar_sources WHERE workspace_id = ? AND person_id = ?").get(workspaceId, personId) as { n: number; synced: number | null };
  if (!Number(src.n) || src.synced === null) return null;
  const rows = db()
    .prepare("SELECT m.start_at, m.end_at, m.duration_min, m.all_day, m.scope, m.client_id, c.name AS client_name FROM meetings m LEFT JOIN calendar_clients c ON c.id = m.client_id WHERE m.workspace_id = ? AND m.person_id = ? AND m.start_at >= ? AND m.start_at <= ? ORDER BY m.start_at DESC, m.id")
    .all(workspaceId, personId, from ?? 0, to) as { start_at: number; end_at: number; duration_min: number; all_day: number; scope: string; client_id: string | null; client_name: string | null }[];
  const timed = rows.filter((r) => !r.all_day);
  const client = timed.filter((r) => r.client_id);
  const per = new Map<string, { name: string; n: number; min: number }>();
  for (const r of client) {
    const p = per.get(r.client_id!) ?? { name: r.client_name ?? "Client", n: 0, min: 0 };
    p.n++;
    p.min += r.duration_min;
    per.set(r.client_id!, p);
  }
  return {
    period: { from, to },
    calendars: Number(src.n),
    syncedAt: src.synced,
    meetings: timed.length,
    clientMeetings: client.length,
    clientHours: hours1(client.reduce((a, r) => a + r.duration_min, 0)),
    externalMeetings: timed.filter((r) => r.scope === "external").length,
    internalMeetings: timed.filter((r) => r.scope === "internal").length,
    allDayLeftOut: rows.length - timed.length,
    clients: [...per].map(([clientId, p]) => ({ clientId, name: p.name, meetings: p.n, hours: hours1(p.min) })).sort((a, b) => a.name.localeCompare(b.name) || a.clientId.localeCompare(b.clientId)),
    recent: client.slice(0, MAX_RECENT).map((r) => ({ startAt: r.start_at, endAt: r.end_at, durationMin: r.duration_min, clientName: r.client_name })),
  };
}

// The "meetings.client" fact, in the same shape as the other facts.
export function clientMeetingsFact(workspaceId: string, personId: string, from: number | null, to: number): Pick<Fact, "value" | "unit" | "howCounted" | "evidence" | "exclusions" | "syncedAt"> {
  const m = meetingFacts(workspaceId, personId, from, to);
  const how = "Meetings tagged to a client, from the calendars this person connected. Only the time, the length and the attendees' company domains are kept, never titles, names or what was said.";
  if (!m) return { value: null, unit: "meetings", howCounted: how, evidence: [], exclusions: [], syncedAt: null };
  const untagged = Math.max(0, m.externalMeetings - m.clientMeetings);
  return {
    value: m.clientMeetings,
    unit: "meetings",
    howCounted: `${how} ${m.clientHours} hours in the period.`,
    evidence: [], // meetings have no link; the dated list is in PersonFacts.meetings.recent
    exclusions: [
      ...(untagged ? [{ label: "Meetings with other companies not tagged to a client", count: untagged }] : []),
      ...(m.allDayLeftOut ? [{ label: "All-day calendar entries", count: m.allDayLeftOut }] : []),
    ],
    syncedAt: m.syncedAt,
  };
}
