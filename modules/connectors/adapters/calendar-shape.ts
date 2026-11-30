import type { CalendarEventMeta } from "../types";

// Turns one provider event into the metadata-only shape. Attendee addresses and the title are read HERE, in memory, and only
// their counts, domains and (when the person turned on mirror tags) a "[Client]" tag leave this function. The result type has
// no field that could carry a title, a description, a name or an address.
export type RawCalendarEvent = {
  id: string;
  startMs: number;
  endMs: number;
  allDay: boolean;
  /** invited people's addresses, resources (rooms) already left out; the account owner may or may not be in the list */
  attendeeEmails: string[];
  selfEmail?: string | null;
  /** only passed when the account has mirror tags on; read for a leading "[Client]" and then dropped */
  title?: string | null;
};

export type ShapeOpts = { internalDomains: string[]; accountDomain: string | null; clientTag: string | null };

const domainOf = (e: string) => /@([^@\s]+)$/.exec(e.trim().toLowerCase())?.[1] ?? null;

export const mirrorTagOf = (title: string | null | undefined): string | null => {
  const m = /^\s*\[([^\]]{1,40})\]/.exec(title ?? "");
  const tag = m?.[1].trim();
  return tag ? tag : null;
};

export function shapeEvent(e: RawCalendarEvent, o: ShapeOpts): CalendarEventMeta {
  const emails = [...new Set(e.attendeeEmails.map((x) => x.trim().toLowerCase()).filter(Boolean))];
  const self = e.selfEmail?.trim().toLowerCase();
  const people = self && !emails.includes(self) ? [...emails, self] : emails;
  const domains = [...new Set(people.map(domainOf).filter((d): d is string => !!d))];
  if (!domains.length && o.accountDomain) domains.push(o.accountDomain);
  domains.sort();
  const own = new Set(o.internalDomains.map((d) => d.toLowerCase()));
  const internal = domains.every((d) => own.has(d));
  const outside = domains.filter((d) => !own.has(d));
  const hint = o.clientTag || mirrorTagOf(e.title) || (outside.length === 1 ? outside[0] : null);
  const out: CalendarEventMeta = { id: e.id, startMs: e.startMs, endMs: e.endMs, allDay: e.allDay, internal, attendeeCount: Math.max(1, people.length), attendeeDomains: domains };
  if (hint) out.clientHint = hint;
  return out;
}
