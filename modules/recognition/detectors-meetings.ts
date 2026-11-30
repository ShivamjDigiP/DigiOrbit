import { db } from "@/lib/db";
import { DAY } from "@/lib/analytics/types";
import { isOffHours, OFF_HOURS_PATTERN_AT, whenLabel, type Candidate, type Detection, type WorkHours } from "./detectors";
import type { EvidenceItem, RuleKey } from "./types";

// Detectors that read the calendar (Stage 4). Same conventions as detectors.ts: measured against the working hours, one
// candidate per specific event with the event's date and time as evidence, a repeated pattern becomes a private note for the
// manager instead of highlights, and the sentence is built only from facts in the evidence. Meeting titles and attendee
// names are never read (they are not stored): the evidence is the date, the time and the length.
//
// Rule key "client_call_outside_hours": BDEs, client success and others often take client calls across time zones. A
// specific call outside the usual hours is something to acknowledge, not a pattern to measure.

export const CLIENT_CALL_RULE = "client_call_outside_hours";
const MIN_MINUTES = 15; // shorter than this is a quick check-in, not a call worth a highlight
const MAX_PER_RUN = 3;

export type CallMeeting = { startAt: number; durationMin: number; clientId: string; clientName: string };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// Pure: client meetings in, candidates out.
export function detectClientCalls(personId: string, meetings: CallMeeting[], now: number, days: number, hours: WorkHours): Detection {
  const out: Detection = { candidates: [], workloadNotes: [] };
  const from = now - days * DAY;
  const off = meetings.filter((m) => m.startAt >= from && m.startAt < now && m.durationMin >= MIN_MINUTES && isOffHours(m.startAt, hours)).sort((a, b) => b.startAt - a.startAt);
  if (!off.length) return out;
  const item = (m: CallMeeting): EvidenceItem => ({ label: `Client call, ${whenLabel(m.startAt, hours)} (${m.durationMin} min)`, url: `/people/${personId}`, at: m.startAt });
  if (off.length >= OFF_HOURS_PATTERN_AT) {
    const d = new Date(now);
    out.workloadNotes.push({
      ruleKey: "off_hours_pattern",
      dedupeKey: `client_calls_pattern:${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`,
      summary: `${off.length} client calls were held outside usual working hours in the last ${Math.round(days)} days. Worth checking on workload and on time-zone cover.`,
      evidence: { items: off.slice(0, 10).map(item), facts: { callsOutsideHours: off.length, periodDays: Math.round(days) } },
    });
    return out;
  }
  for (const m of off.slice(0, MAX_PER_RUN)) {
    const when = whenLabel(m.startAt, hours);
    const d = new Date(m.startAt);
    out.candidates.push({
      ruleKey: CLIENT_CALL_RULE as unknown as RuleKey,
      dedupeKey: `${CLIENT_CALL_RULE}:${m.clientId}:${m.startAt}`, // survives a calendar being relinked
      occurredAt: m.startAt,
      evidence: { items: [item(m)], facts: { when, minutes: m.durationMin, client: m.clientName, date: `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}` } },
      draftText: `Took a ${m.durationMin}-minute call with ${m.clientName} outside usual hours, ${when}.`,
      aiFacts: { rule: CLIENT_CALL_RULE, when, minutes: m.durationMin },
    } satisfies Candidate);
  }
  return out;
}

// Which people get this detector: those whose role template lists the rule, and BDEs by default.
export const meetingRulesApply = (role: string | null | undefined, rules: ReadonlySet<string>) => rules.has(CLIENT_CALL_RULE) || role === "bde";

// One line in recognition/run.ts: adds this person's calendar findings to what the other detectors found.
export function addMeetingDetections(found: Detection, workspaceId: string, person: { id: string; role?: string | null }, rules: ReadonlySet<string>, now: number, days: number, hours: WorkHours): void {
  if (!meetingRulesApply(person.role, rules)) return;
  const rows = db()
    .prepare("SELECT m.start_at, m.duration_min, m.client_id, c.name FROM meetings m JOIN calendar_clients c ON c.id = m.client_id WHERE m.workspace_id = ? AND m.person_id = ? AND m.all_day = 0 AND m.client_id IS NOT NULL AND m.start_at >= ? AND m.start_at < ?")
    .all(workspaceId, person.id, now - days * DAY, now) as { start_at: number; duration_min: number; client_id: string; name: string }[];
  const r = detectClientCalls(person.id, rows.map((x) => ({ startAt: x.start_at, durationMin: x.duration_min, clientId: x.client_id, clientName: x.name })), now, days, hours);
  found.candidates.push(...r.candidates);
  found.workloadNotes.push(...r.workloadNotes);
}
