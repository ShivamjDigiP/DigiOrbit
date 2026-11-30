// The calendar module's public contract. Other modules (facts, recognition, connectors, the screens) import from here or from
// the files named below; they never read the calendar tables directly.
//
//   store.ts   sources, clients, tag patterns, settings, meetings (reads respect modules/identity/policy.ts)
//   sync.ts    syncSource, scheduleCalendarSyncs, registerCalendarProvider (Google / Microsoft plug in here), CALENDAR_SYNC job
//   ics.ts     parseIcs (recurrence, time zones, all-day, cancelled)
//   net.ts     safeFetchText (https only, no private addresses, size and time limits)
export * from "./store";
export { CALENDAR_SYNC, enqueueCalendarSync, registerCalendarProvider, scheduleCalendarSyncs, setCalendarFetch, syncSource, tagMeeting, toMeeting, type CalendarProvider, type SyncOutcome } from "./sync";
export { parseIcs, type RawEvent } from "./ics";
export { checkCalendarUrl, isBlockedAddress, safeFetchText, CalendarNetError } from "./net";
