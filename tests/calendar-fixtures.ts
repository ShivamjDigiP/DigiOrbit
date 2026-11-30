// Recorded-style iCalendar fixtures for the calendar tests. They contain titles, descriptions, attendee names and e-mails ON
// PURPOSE: the privacy tests prove none of it reaches the database.

export const SECRET_TITLE = "Quarterly pricing review";
export const SECRET_BODY = "Confidential budget numbers for 2027";
export const SECRET_NAME = "Alice Anderson";
export const SECRET_EMAIL = "alice@acme-client.com";
export const SECRET_ORGANISER = "olivia.organiser@acme-client.com";
export const ALL_SECRETS = [SECRET_TITLE, SECRET_BODY, SECRET_NAME, SECRET_EMAIL, SECRET_ORGANISER, "Bob Builder", "bob@acme-client.com", "Sprint review"];

const wrap = (body: string) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Fixture//EN\r\n${body}END:VCALENDAR\r\n`;

// A client-issued calendar: three one-off meetings, one cancelled, one all-day, one folded and escaped title.
export const CLIENT_ICS = wrap(`BEGIN:VEVENT
UID:evt-1@acme
DTSTART:20261110T140000Z
DTEND:20261110T144500Z
SUMMARY:${SECRET_TITLE}
DESCRIPTION:${SECRET_BODY}
ORGANIZER;CN="Olivia Organiser":mailto:${SECRET_ORGANISER}
ATTENDEE;CN="${SECRET_NAME}";ROLE=REQ-PARTICIPANT:mailto:${SECRET_EMAIL}
ATTENDEE;CN=Bob Builder:mailto:bob@acme-client.com
ATTENDEE;CN=Bea Seller:mailto:bea@digi.com
LOCATION:Room 4
END:VEVENT
BEGIN:VEVENT
UID:evt-2@acme
DTSTART;TZID=America/New_York:20261105T230000
DTEND;TZID=America/New_York:20261106T000000
SUMMARY:Late call with the US team\\, folded
 title continues
ATTENDEE;CN=Alice:mailto:${SECRET_EMAIL}
BEGIN:VALARM
ACTION:DISPLAY
DESCRIPTION:Alarm text that is not a meeting body
TRIGGER:-PT15M
END:VALARM
END:VEVENT
BEGIN:VEVENT
UID:evt-3@acme
DTSTART:20261112T100000Z
DTEND:20261112T110000Z
STATUS:CANCELLED
SUMMARY:Cancelled planning
END:VEVENT
BEGIN:VEVENT
UID:evt-4@acme
DTSTART;VALUE=DATE:20261113
DTEND;VALUE=DATE:20261114
SUMMARY:Client on-site
END:VEVENT
`);

// The person's own calendar: an internal stand-up, a meeting tagged "[Acme]", a meeting with a client domain, a solo block.
export const OWN_ICS = wrap(`BEGIN:VEVENT
UID:own-1
DTSTART:20261109T090000Z
DTEND:20261109T091500Z
SUMMARY:Daily stand-up
ATTENDEE:mailto:bea@digi.com
ATTENDEE:mailto:pete@digi.com
END:VEVENT
BEGIN:VEVENT
UID:own-2
DTSTART:20261110T150000Z
DTEND:20261110T160000Z
SUMMARY:[Acme] Sprint review
ORGANIZER:mailto:bea@digi.com
ATTENDEE:mailto:bea@digi.com
ATTENDEE:mailto:pete@digi.com
END:VEVENT
BEGIN:VEVENT
UID:own-3
DTSTART:20261111T100000Z
DTEND:20261111T103000Z
SUMMARY:Intro call
ATTENDEE:mailto:bea@digi.com
ATTENDEE:mailto:carol@globex.io
END:VEVENT
BEGIN:VEVENT
UID:own-4
DTSTART:20261111T120000Z
DTEND:20261111T130000Z
SUMMARY:Focus time
END:VEVENT
`);

// Three client calls late in the evening (UTC), for the detector tests.
export const lateCalls = (n: number) =>
  wrap(
    Array.from({ length: n }, (_, i) => `BEGIN:VEVENT\nUID:late-${i}\nDTSTART:2026111${i + 1}T213000Z\nDTEND:2026111${i + 1}T221500Z\nSUMMARY:Late client call ${i}\nATTENDEE:mailto:x${i}@acme-client.com\nEND:VEVENT\n`).join(""),
  );

export const RECURRING_ICS = wrap(`BEGIN:VEVENT
UID:weekly
DTSTART;TZID=Europe/London:20261012T100000
DTEND;TZID=Europe/London:20261012T110000
RRULE:FREQ=WEEKLY;BYDAY=MO
EXDATE;TZID=Europe/London:20261019T100000
SUMMARY:Weekly sync
END:VEVENT
BEGIN:VEVENT
UID:weekly
RECURRENCE-ID;TZID=Europe/London:20261109T100000
DTSTART;TZID=Europe/London:20261110T140000
DTEND;TZID=Europe/London:20261110T150000
SUMMARY:Weekly sync (moved)
END:VEVENT
BEGIN:VEVENT
UID:weekly
RECURRENCE-ID;TZID=Europe/London:20261116T100000
DTSTART;TZID=Europe/London:20261116T100000
STATUS:CANCELLED
SUMMARY:Weekly sync (cancelled)
END:VEVENT
`);

export const rule = (r: string, dtstart = "20261102T090000Z", extra = "") => wrap(`BEGIN:VEVENT\nUID:r\nDTSTART:${dtstart}\nDTEND:${dtstart.replace(/T09/, "T10")}\nRRULE:${r}\n${extra}SUMMARY:R\nEND:VEVENT\n`);
export const ics = wrap;
