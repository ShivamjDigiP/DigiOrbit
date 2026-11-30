import { describe, expect, it } from "vitest";
import { checkCalendarUrl, isBlockedAddress, safeFetchText, type Transport } from "../modules/calendar/net";

const pub = async () => [{ address: "93.184.216.34", family: 4 }];
const calendar = "BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n";

describe("SSRF-safe calendar fetch", () => {
  it("blocks private, loopback, link-local, metadata and mapped addresses", () => {
    for (const a of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "fe80::1", "fc00::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:10.0.0.1", "64:ff9b::a00:1", "not-an-ip"]) expect(isBlockedAddress(a), a).toBe(true);
    for (const a of ["93.184.216.34", "8.8.8.8", "172.32.0.1", "2606:4700:4700::1111"]) expect(isBlockedAddress(a), a).toBe(false);
  });

  it("accepts only https on the standard port, with no credentials and no internal host names", () => {
    expect(checkCalendarUrl("webcal://calendar.example.com/x.ics").href).toBe("https://calendar.example.com/x.ics");
    for (const bad of ["http://calendar.example.com/x.ics", "ftp://x.example.com/a", "https://user:pw@calendar.example.com/a", "https://calendar.example.com:8443/a", "https://localhost/a", "https://printer.local/a", "https://metadata.internal/a", "https://intranet/a", "https://127.0.0.1/a", "https://[::1]/a", "https://[::ffff:7f00:1]/a", "https://169.254.169.254/latest", "not a url"]) expect(() => checkCalendarUrl(bad), bad).toThrow();
  });

  it("refuses a name that resolves to a private address, even when one of several answers is public", async () => {
    const transport: Transport = async () => ({ status: 200, body: calendar });
    await expect(safeFetchText("https://evil.example.com/a.ics", { resolver: async () => [{ address: "10.0.0.5", family: 4 }], transport })).rejects.toThrow(/private network/);
    await expect(safeFetchText("https://evil.example.com/a.ics", { resolver: async () => [{ address: "93.184.216.34", family: 4 }, { address: "127.0.0.1", family: 4 }], transport })).rejects.toThrow(/private network/);
  });

  it("connects to the address that was checked, and returns the calendar", async () => {
    const seen: string[] = [];
    const transport: Transport = async (_u, target) => {
      seen.push(target.address);
      return { status: 200, body: calendar };
    };
    expect(await safeFetchText("https://ok.example.com/a.ics", { resolver: pub, transport })).toBe(calendar);
    expect(seen).toEqual(["93.184.216.34"]);
  });

  it("checks every redirect: a redirect to a private address or to http fails, a public one is followed, loops stop", async () => {
    const hops = (to: string): Transport => async () => ({ status: 302, location: to, body: "" });
    await expect(safeFetchText("https://ok.example.com/a", { resolver: pub, transport: hops("https://127.0.0.1/secret") })).rejects.toThrow(/not allowed/);
    await expect(safeFetchText("https://ok.example.com/a", { resolver: pub, transport: hops("http://other.example.com/a") })).rejects.toThrow(/not allowed/);
    await expect(safeFetchText("https://ok.example.com/a", { resolver: async (h) => [{ address: h === "inner.example.com" ? "192.168.0.9" : "93.184.216.34", family: 4 }], transport: hops("https://inner.example.com/a") })).rejects.toThrow(/private network/);
    let n = 0;
    const ok: Transport = async () => (n++ === 0 ? { status: 301, location: "/moved.ics", body: "" } : { status: 200, body: calendar });
    expect(await safeFetchText("https://ok.example.com/a", { resolver: pub, transport: ok })).toBe(calendar);
    await expect(safeFetchText("https://ok.example.com/a", { resolver: pub, transport: hops("https://ok.example.com/a"), maxRedirects: 2 })).rejects.toThrow(/too many times/);
  });

  it("rejects errors, non-calendars and oversized bodies without echoing the address", async () => {
    const reply = (status: number, body = ""): Transport => async () => ({ status, body });
    const url = "https://calendar.example.com/private/SECRETTOKEN/basic.ics";
    await expect(safeFetchText(url, { resolver: pub, transport: reply(404) })).rejects.toThrow(/no longer works/);
    await expect(safeFetchText(url, { resolver: pub, transport: reply(403) })).rejects.toThrow(/refused access/);
    await expect(safeFetchText(url, { resolver: pub, transport: reply(200, "<html>hi</html>") })).rejects.toThrow(/did not return a calendar/);
    await expect(safeFetchText(url, { resolver: pub, transport: reply(200, calendar + "x".repeat(2000)), maxBytes: 1000 })).rejects.toThrow(/too large/);
    for (const t of [reply(500), reply(200, "nope")]) {
      const e = await safeFetchText(url, { resolver: pub, transport: t }).catch((x: Error) => x);
      expect((e as Error).message).not.toMatch(/SECRETTOKEN/);
    }
  });
});
