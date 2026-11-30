// Plain contracts shared with other modules. This file imports nothing, so modules/calendar can import these types freely
// (and this module never imports modules/calendar).

// What a calendar adapter outputs for one event. Metadata only: there is no title, description, location, attendee name or e-mail.
export type CalendarEventMeta = {
  id: string; // provider event id (stable per account)
  startMs: number;
  endMs: number;
  allDay: boolean;
  internal: boolean; // every attendee is on one of the org's own domains
  attendeeCount: number; // people invited, rooms excluded, the account owner included
  attendeeDomains: string[]; // distinct e-mail domains, lower case, A to Z
  clientHint?: string; // a client tag (account tag, mirror tag) or the single outside domain; the calendar module maps it to a client
};

export type CalendarAccountRef = { workspaceId: string; accountId: string; personId: string | null; connector: string; clientTag: string | null };

// The calendar module registers one of these with setCalendarSink() (modules/connectors/sinks.ts) so synced events reach its tables.
export interface CalendarSink {
  upsertEvents(account: CalendarAccountRef, events: CalendarEventMeta[]): void;
  removeEvents(account: CalendarAccountRef, eventIds: string[]): void;
  /** delete everything cached for the account (called when it is unlinked) */
  purgeAccount(account: CalendarAccountRef): void;
  /** optional: events stored for the account in a window, used by the Data check to recount */
  countEvents?(account: CalendarAccountRef, fromMs: number, toMs: number): number;
}

export type ConnectorId = "google_calendar" | "microsoft_calendar" | "slack" | "figma";
export type HealthState = "healthy" | "needs_attention" | "not_configured" | "paused" | "not_connected";
export type Health = { state: HealthState; message: string };

export type DataCheckResult = { ok: boolean; message: string; checkedAt: number; counts?: Record<string, number> };

export type AccountSettings = {
  channelId?: string; // Slack: where highlights are posted
  postHighlights?: boolean; // Slack: post confirmed highlights (default off)
  activityCounts?: boolean; // Slack: count messages per person per day (default off, metadata only)
  kudosEmoji?: string; // Slack: reaction that sends kudos (default raised_hands)
  projectIds?: string[]; // Figma: which projects to read
  mirrorTags?: boolean; // calendar: read a "[Client] ..." tag from the title in memory to tag the meeting (the title is never stored)
};

/** An account as a browser may see it: never any token. */
export type AccountView = {
  id: string; connector: ConnectorId; personId: string | null; status: "active" | "paused" | "error"; label: string | null; domain: string | null; clientTag: string | null;
  settings: AccountSettings; lastSyncAt: number | null; lastOkAt: number | null; lastError: string | null; check: DataCheckResult | null; health: Health; createdAt: number;
};
