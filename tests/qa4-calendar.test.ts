import { describe, expect, it, vi } from "vitest";
import { parseIcs } from "../modules/calendar/ics";
import { checkCalendarUrl, isBlockedAddress, safeFetchText, CalendarNetError, type Resolver, type Transport } from "../modules/calendar/net";

// QA of Stage 4 (calendar). Tests marked it.fails document a CONFIRMED defect: they pass while the defect exists and turn red
// the day it is fixed (then change it.fails to it). Everything else is a hardening check that holds today.

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 30, 12);
const vcal = (...events: string[]) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${events.join("\r\n")}\r\nEND:VCALENDAR\r\n`;

describe("QA4 SSRF: address checks", () => {
  const blocked = [
    "127.0.0.1", "10.1.2.3", "169.254.169.254", "172.31.0.1", "192.168.1.1", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "::", "::ffff:127.0.0.1", "::ffff:7f00:1", "fd00::1", "fe80::1", "64:ff9b::7f00:1", "2002:7f00:1::1",
  ];
  it.each(blocked)("blocks %s", (a) => expect(isBlockedAddress(a)).toBe(true));

  it("blocks every spelling of loopback that the URL parser normalises (decimal, hex, short, bracketed, trailing dot)", () => {
    for (const h of ["https://2130706433/a.ics", "https://0x7f.1/a.ics", "https://127.1/a.ics", "https://[::ffff:127.0.0.1]/a.ics", "https://127.0.0.1./a.ics", "https://foo.localhost/a.ics", "https://metadata.google.internal/a.ics", "https://a.local/a.ics"]) {
      expect(() => checkCalendarUrl(h), h).toThrow(CalendarNetError);
    }
  });

  // Defence in depth: "localhost." (trailing dot) slips past the name list, but the resolved address is still checked and refused.
  it("a trailing-dot localhost passes the syntax check yet is refused once resolved", async () => {
    const resolver: Resolver = async () => [{ address: "127.0.0.1", family: 4 }];
    await expect(safeFetchText("https://localhost./a.ics", { resolver, transport: async () => ({ status: 200, body: "BEGIN:VCALENDAR" }) })).rejects.toThrow(CalendarNetError);
  });

  it("refuses file:, ftp:, http:, credentials and odd ports", () => {
    for (const h of ["file:///etc/passwd", "ftp://example.com/a.ics", "http://example.com/a.ics", "https://u:p@example.com/a.ics", "https://example.com:8443/a.ics", "gopher://example.com"]) expect(() => checkCalendarUrl(h), h).toThrow(CalendarNetError);
  });

  it("webcal:// becomes https:// and is still checked", () => {
    expect(checkCalendarUrl("webcal://example.com/a.ics").protocol).toBe("https:");
    expect(() => checkCalendarUrl("webcal://127.0.0.1/a.ics")).toThrow(CalendarNetError);
  });

  // Low severity: reserved IPv6 ranges that are not routable to the host's private network on mainstream OSes, but are not on the block list either.
  it("also blocks the remaining reserved IPv6 ranges (site-local fec0::/10, IPv4-compatible ::7f00:1, Teredo 2001::/32, discard 100::/64)", () => {
    for (const a of ["fec0::1", "::7f00:1", "2001:0:4136:e378:8000:63bf:3fff:fdd2", "100::1"]) expect(isBlockedAddress(a), a).toBe(true);
  });

  it("a name that resolves to a private address is refused at every hop, including a redirect target", async () => {
    const resolver: Resolver = async (h) => (h === "evil.example.com" ? [{ address: "10.0.0.5", family: 4 }] : [{ address: "93.184.216.34", family: 4 }]);
    let sent = 0;
    const transport: Transport = async (u) => {
      sent++;
      return u.hostname === "good.example.com" ? { status: 302, location: "https://evil.example.com/x.ics", body: "" } : { status: 200, body: "BEGIN:VCALENDAR\nEND:VCALENDAR" };
    };
    await expect(safeFetchText("https://good.example.com/a.ics", { resolver, transport })).rejects.toThrow(/not allowed|private/);
    expect(sent).toBe(1); // nothing was ever sent to the private target
  });

  it("DNS rebinding: the connection is made to the address that passed the check, not to a second lookup", async () => {
    let lookups = 0;
    const resolver: Resolver = async () => (++lookups === 1 ? [{ address: "93.184.216.34", family: 4 }] : [{ address: "127.0.0.1", family: 4 }]);
    let target = "";
    const transport: Transport = async (_u, t) => {
      target = t.address;
      return { status: 200, body: "BEGIN:VCALENDAR\nEND:VCALENDAR" };
    };
    await safeFetchText("https://rebind.example.com/a.ics", { resolver, transport });
    expect(target).toBe("93.184.216.34");
  });
});

describe("QA4 SSRF: the real transport", () => {
  // CONFIRMED BLOCKER. net.ts pins the checked address with a custom `lookup` that answers cb(null, address, family). Node 20+
  // enables autoSelectFamily by default and then calls lookup with { all: true }, which requires cb(null, [{ address, family }]).
  // With the single-address answer every real request dies with ERR_INVALID_IP_ADDRESS ("Invalid IP address: undefined"), which
  // httpsTransport reports as "The calendar could not be reached." So no calendar-by-link can be read outside of tests.
  it("the pinned lookup also answers the { all: true } form that Node 20+ uses", async () => {
    vi.resetModules();
    let opts: any = null;
    vi.doMock("node:https", () => ({
      request: (o: unknown) => {
        opts = o;
        return { on() {}, end() {}, destroy() {} };
      },
    }));
    const { httpsTransport } = await import("../modules/calendar/net");
    void httpsTransport(new URL("https://example.com/a.ics"), { address: "93.184.216.34", family: 4 }, { timeoutMs: 1000, maxBytes: 1000 }).catch(() => {});
    let answer: unknown[] = [];
    opts.lookup("example.com", { all: true, family: 0 }, (...a: unknown[]) => (answer = a));
    vi.doUnmock("node:https");
    expect(answer[0]).toBeNull();
    expect(Array.isArray(answer[1])).toBe(true); // the all:true contract
  });
});

describe("QA4 ICS parser", () => {
  const ev = (extra: string) => `BEGIN:VEVENT\r\nUID:a\r\n${extra}\r\nEND:VEVENT`;

  it("a recurring event that moved one occurrence and cancelled another produces neither the original nor a duplicate", () => {
    const r = parseIcs(
      vcal(
        ev("DTSTART:20261102T100000Z\r\nDTEND:20261102T103000Z\r\nRRULE:FREQ=DAILY;COUNT=5"),
        "BEGIN:VEVENT\r\nUID:a\r\nRECURRENCE-ID:20261103T100000Z\r\nDTSTART:20261103T150000Z\r\nDTEND:20261103T153000Z\r\nEND:VEVENT",
        "BEGIN:VEVENT\r\nUID:a\r\nRECURRENCE-ID:20261104T100000Z\r\nDTSTART:20261104T100000Z\r\nDTEND:20261104T103000Z\r\nSTATUS:CANCELLED\r\nEND:VEVENT",
      ),
      { from: Date.UTC(2026, 10, 1), to: Date.UTC(2026, 10, 10) },
    );
    expect(r.events.map((e) => new Date(e.start).toISOString())).toEqual(["2026-11-02T10:00:00.000Z", "2026-11-03T15:00:00.000Z", "2026-11-05T10:00:00.000Z", "2026-11-06T10:00:00.000Z"]);
  });

  it("EXDATE, an alarm nested in the event and all-day events behave", () => {
    const r = parseIcs(
      vcal(
        ev("DTSTART:20261102T100000Z\r\nDTEND:20261102T103000Z\r\nRRULE:FREQ=DAILY;COUNT=3\r\nEXDATE:20261103T100000Z\r\nBEGIN:VALARM\r\nTRIGGER:-PT5M\r\nDTSTART:20000101T000000Z\r\nEND:VALARM"),
        "BEGIN:VEVENT\r\nUID:b\r\nDTSTART;VALUE=DATE:20261105\r\nEND:VEVENT",
      ),
      { from: Date.UTC(2026, 10, 1), to: Date.UTC(2026, 10, 10) },
    );
    expect(r.events.filter((e) => !e.allDay)).toHaveLength(2);
    expect(r.events.filter((e) => e.allDay)).toHaveLength(1);
  });

  // CONFIRMED (major). expand() collects occurrences from DTSTART, and its cap (1500) counts those that lie BEFORE the window too.
  // A daily stand-up that started more than ~4 years ago (weekday-only: ~5.7 years) silently stops producing meetings.
  it("a daily series that started years ago still produces the occurrences inside the window", () => {
    const r = parseIcs(vcal(ev("DTSTART:20180101T090000Z\r\nDTEND:20180101T091500Z\r\nRRULE:FREQ=DAILY")), { from: NOW - 30 * DAY, to: NOW });
    expect(r.events.length).toBeGreaterThanOrEqual(29);
  });

  it("a weekday series started in 2015 still produces this month's occurrences", () => {
    const r = parseIcs(vcal(ev("DTSTART:20150105T090000Z\r\nDTEND:20150105T091500Z\r\nRRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR")), { from: NOW - 30 * DAY, to: NOW });
    expect(r.events.length).toBeGreaterThanOrEqual(15);
  });

  // CONFIRMED (major): CPU cost is not bounded by the 5 MB download cap. Each of up to 20 000 events with an old DTSTART runs the
  // expansion (1 500 time-zone conversions each) synchronously on the server's event loop; one member pasting such a link stalls
  // every request and the job worker. The test measures a small slice (40 events) and asserts the per-event cost is small.
  it("hostile calendars cannot hold the event loop: 40 old recurring events parse in under 300 ms", () => {
    const events = Array.from({ length: 40 }, (_, i) => `BEGIN:VEVENT\r\nUID:u${i}\r\nDTSTART;TZID=America/New_York:19900101T090000\r\nDTEND;TZID=America/New_York:19900101T100000\r\nRRULE:FREQ=DAILY\r\nEND:VEVENT`);
    const t0 = performance.now();
    parseIcs(vcal(...events), { from: NOW - 90 * DAY, to: NOW });
    expect(performance.now() - t0).toBeLessThan(300);
  });

  it("garbage, huge counts and unsupported rules do not throw", () => {
    expect(() => parseIcs("not a calendar", { from: 0, to: NOW })).not.toThrow();
    expect(() => parseIcs(vcal(ev("DTSTART:20261102T100000Z\r\nRRULE:FREQ=SECONDLY;COUNT=99999999999")), { from: 0, to: NOW })).not.toThrow();
    expect(() => parseIcs(vcal(ev("DTSTART:20261302T100000Z\r\nDTEND:garbage")), { from: 0, to: NOW })).not.toThrow();
  });
});

describe("QA4 fixes: real transport, deadline, old series", () => {
  it("the real transport pins the checked address and streams a calendar from a local server (all:true lookup form)", async () => {
    const http = await import("node:http");
    const { makeTransport, safeFetchText } = await import("../modules/calendar/net");
    const srv = http.createServer((_req, res) => {
      res.setHeader("content-type", "text/calendar");
      res.end("BEGIN:VCALENDAR\nEND:VCALENDAR");
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
    const port = (srv.address() as { port: number }).port;
    try {
      const transport = makeTransport(http.request as never, port);
      // the name never resolves for real: the pinned address (the local server) is the only place the connection can go
      const text = await safeFetchText("https://calendar.example.com/a.ics", { resolver: async () => [{ address: "93.184.216.34", family: 4 }], transport: (u, t, o) => transport(u, { address: "127.0.0.1", family: 4 }, o) });
      expect(text).toContain("BEGIN:VCALENDAR");
    } finally {
      srv.close();
    }
  });

  it("a server that drips bytes is cut off at the total deadline", async () => {
    const http = await import("node:http");
    const { makeTransport } = await import("../modules/calendar/net");
    const srv = http.createServer((_req, res) => {
      res.write("BEGIN:VCALENDAR\n");
      const t = setInterval(() => res.write("X"), 20);
      res.on("close", () => clearInterval(t));
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
    const port = (srv.address() as { port: number }).port;
    try {
      const t0 = Date.now();
      await expect(makeTransport(http.request as never, port)(new URL("https://calendar.example.com/a.ics"), { address: "127.0.0.1", family: 4 }, { timeoutMs: 5000, maxBytes: 1e6, deadlineMs: 300 })).rejects.toThrow(/too long/);
      expect(Date.now() - t0).toBeLessThan(3000);
    } finally {
      srv.closeAllConnections?.();
      srv.close();
    }
  });

  it("COUNT still works for a series that began before the window", () => {
    const r = parseIcs(vcal(`BEGIN:VEVENT\r\nUID:c\r\nDTSTART:20260101T090000Z\r\nDTEND:20260101T091500Z\r\nRRULE:FREQ=DAILY;COUNT=40\r\nEND:VEVENT`), { from: Date.UTC(2026, 0, 30), to: Date.UTC(2026, 2, 1) });
    expect(r.events).toHaveLength(11); // days 30..40 of the series: Jan 30 to Feb 9
  });
});
