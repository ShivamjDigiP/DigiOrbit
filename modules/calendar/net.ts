import { lookup as dnsLookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";

// Fetching a secret iCal address safely. The address is typed by a user, so it must never be a way to reach our own
// network: https only, port 443 only, no private / loopback / link-local / metadata addresses, the address that was
// checked is the address that is connected to (no DNS rebinding), every redirect is checked again, and the size and
// the time are capped. Errors never include the address (it contains a secret token).

export class CalendarNetError extends Error {
  status = 400;
  constructor(message: string) {
    super(message);
  }
}

export const LIMITS = { maxBytes: 5 * 1024 * 1024, timeoutMs: 15_000, deadlineMs: 30_000, dnsTimeoutMs: 5_000, maxRedirects: 3 };

function v4(addr: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(addr);
  if (!m) return null;
  const p = m.slice(1).map(Number);
  return p.every((n) => n >= 0 && n <= 255) ? p : null;
}

// True for any address that is not an ordinary public internet address.
export function isBlockedAddress(addr: string): boolean {
  const a = addr.trim().toLowerCase().replace(/^\[|\]$/g, "");
  const four = v4(a);
  if (four) {
    const [p, q] = four;
    return (
      p === 0 || p === 10 || p === 127 || p >= 224 || // this network, private, loopback, multicast and reserved
      (p === 100 && q >= 64 && q <= 127) || // carrier-grade NAT
      (p === 169 && q === 254) || // link-local, incl. cloud metadata
      (p === 172 && q >= 16 && q <= 31) ||
      (p === 192 && q === 168) ||
      (p === 192 && q === 0 && four[2] === 0) ||
      (p === 198 && (q === 18 || q === 19))
    );
  }
  if (isIP(a) === 6) {
    if (a === "::" || a === "::1") return true;
    const mapped = /^(?:::ffff:|::ffff:0:|64:ff9b::)(.+)$/.exec(a);
    if (mapped) {
      const rest = mapped[1];
      if (v4(rest)) return isBlockedAddress(rest);
      const hex = rest.split(":").map((h) => parseInt(h, 16));
      if (hex.length === 2 && hex.every((n) => Number.isInteger(n))) return isBlockedAddress(`${hex[0] >> 8}.${hex[0] & 255}.${hex[1] >> 8}.${hex[1] & 255}`);
      return true;
    }
    const first = parseInt(a.split(":")[0] || "0", 16);
    if (a.startsWith("::") && /^::[0-9a-f]{1,4}:[0-9a-f]{1,4}$/.test(a)) return true; // IPv4-compatible (deprecated)
    if (first === 0x100 && /^100::/.test(a)) return true; // discard-only 100::/64
    if (a.startsWith("2001:0:") || a.startsWith("2001::")) return true; // Teredo 2001::/32
    if ((first & 0xffc0) === 0xfec0) return true; // site-local fec0::/10
    return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 || (first & 0xff00) === 0xff00 || a.startsWith("2001:db8") || a.startsWith("2002:"); // unique-local, link-local, multicast, documentation, 6to4
  }
  return true; // not an address at all: never connect
}

const BLOCKED_NAMES = /(^|\.)(localhost|local|internal|localdomain|home|lan|corp|intranet)$/i;

// Syntax checks that need no network: used when a source is saved. Returns the cleaned https URL.
export function checkCalendarUrl(raw: string): URL {
  let text = (raw ?? "").trim();
  if (/^webcals?:\/\//i.test(text)) text = text.replace(/^webcals?:/i, "https:"); // calendar apps hand out webcal://
  if (text.length > 2048) throw new CalendarNetError("That address is too long.");
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    throw new CalendarNetError("That does not look like a calendar address.");
  }
  if (u.protocol !== "https:") throw new CalendarNetError("Only secure (https) calendar addresses are accepted.");
  if (u.username || u.password) throw new CalendarNetError("Leave the user name and password out of the address.");
  if (u.port && u.port !== "443") throw new CalendarNetError("Only the standard secure port is accepted.");
  const host = u.hostname.replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (BLOCKED_NAMES.test(host) || (!host.includes(".") && !isIP(host))) throw new CalendarNetError("That address points inside a private network, which is not allowed.");
  if (isIP(host) && isBlockedAddress(host)) throw new CalendarNetError("That address points inside a private network, which is not allowed.");
  return u;
}

const withTimeout = <T,>(p: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("timeout")), ms);
    p.then(
      (v) => (clearTimeout(t), resolve(v)),
      (e) => (clearTimeout(t), reject(e)),
    );
  });

export type Resolver = (host: string) => Promise<{ address: string; family: number }[]>;
const defaultResolver: Resolver = async (host) => dnsLookup(host, { all: true, verbatim: true });

// Checks the address AND resolves the name; every resolved address must be public. Returns the one to connect to.
export async function resolvePublic(u: URL, resolver: Resolver = defaultResolver): Promise<{ address: string; family: number }> {
  checkCalendarUrl(u.href);
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) return { address: host, family: isIP(host) };
  let list: { address: string; family: number }[];
  try {
    list = await withTimeout(resolver(host), LIMITS.dnsTimeoutMs);
  } catch {
    throw new CalendarNetError("That calendar address could not be found.");
  }
  if (!list.length || list.some((r) => isBlockedAddress(r.address))) throw new CalendarNetError("That address points inside a private network, which is not allowed.");
  return list[0];
}

export type TransportReply = { status: number; location?: string; body: string };
// Connects to the already-checked address. Replaceable in tests.
export type Transport = (u: URL, target: { address: string; family: number }, o: { timeoutMs: number; maxBytes: number; deadlineMs?: number }) => Promise<TransportReply>;

// The request function and the port can be replaced so a test can run the real streaming and pinning code against a local
// plain-http server. The production transport is always https on 443.
export function makeTransport(requestFn: typeof httpsRequest = httpsRequest, port = 443): Transport {
  return (u, target, o) =>
  new Promise((resolve, reject) => {
    let done = false;
    // eslint-disable-next-line prefer-const -- assigned after the request exists, read by finish()
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const finish = (fn: () => void) => {
      if (!done) {
        done = true;
        if (deadline) clearTimeout(deadline);
        fn();
      }
    };
    const req = requestFn(
      {
        host: u.hostname.replace(/^\[|\]$/g, ""),
        port,
        path: `${u.pathname}${u.search}`,
        method: "GET",
        headers: { accept: "text/calendar, text/plain;q=0.8, */*;q=0.1", "user-agent": "DigiOrbit-calendar/1", "accept-encoding": "identity" },
        timeout: o.timeoutMs,
        // the address that passed the check is the address that is used, whatever DNS says a moment later
        lookup: ((_h: string, lo: { all?: boolean } | undefined, cb: (e: Error | null, a: unknown, f?: number) => void) => {
          // Node 20+ asks for every address ({ all: true }) and then needs an array
          if (lo && typeof lo === "object" && lo.all) cb(null, [{ address: target.address, family: target.family }]);
          else cb(null, target.address, target.family);
        }) as never,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          res.resume();
          return finish(() => resolve({ status, location: String(res.headers.location ?? ""), body: "" }));
        }
        const declared = Number(res.headers["content-length"] ?? 0);
        if (declared > o.maxBytes) {
          req.destroy();
          return finish(() => reject(new CalendarNetError("That calendar is too large to read.")));
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size > o.maxBytes) {
            req.destroy();
            finish(() => reject(new CalendarNetError("That calendar is too large to read.")));
            return;
          }
          chunks.push(c);
        });
        res.on("end", () => finish(() => resolve({ status, body: Buffer.concat(chunks).toString("utf8") })));
        res.on("error", () => finish(() => reject(new CalendarNetError("The calendar download was interrupted."))));
      },
    );
    // a total deadline: a server that sends one byte every few seconds is cut off too
    deadline = setTimeout(() => {
      req.destroy();
      finish(() => reject(new CalendarNetError("The calendar took too long to download.")));
    }, o.deadlineMs ?? LIMITS.deadlineMs);
    deadline.unref?.();
    req.on("timeout", () => {
      req.destroy();
      finish(() => reject(new CalendarNetError("The calendar took too long to answer.")));
    });
    req.on("error", () => finish(() => reject(new CalendarNetError("The calendar could not be reached."))));
    req.end();
  });
}

export const httpsTransport: Transport = makeTransport();

export type FetchOpts = { resolver?: Resolver; transport?: Transport; maxBytes?: number; timeoutMs?: number; deadlineMs?: number; maxRedirects?: number };

// Downloads a calendar as text. Every hop (the first address and each redirect) is checked before anything is sent.
export async function safeFetchText(url: string, opts: FetchOpts = {}): Promise<string> {
  const transport = opts.transport ?? httpsTransport;
  const maxBytes = opts.maxBytes ?? LIMITS.maxBytes;
  const timeoutMs = opts.timeoutMs ?? LIMITS.timeoutMs;
  const deadlineMs = opts.deadlineMs ?? LIMITS.deadlineMs;
  const maxRedirects = opts.maxRedirects ?? LIMITS.maxRedirects;
  let u = checkCalendarUrl(url);
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const target = await resolvePublic(u, opts.resolver);
    const r = await transport(u, target, { timeoutMs, maxBytes, deadlineMs });
    if (r.status >= 300 && r.status < 400) {
      if (!r.location) throw new CalendarNetError("The calendar address redirected nowhere.");
      try {
        u = checkCalendarUrl(new URL(r.location, u).href); // a redirect to a private address or to http fails here
      } catch (e) {
        if (e instanceof CalendarNetError) throw new CalendarNetError(`The calendar address redirected somewhere that is not allowed. ${e.message}`);
        throw new CalendarNetError("The calendar address redirected somewhere that is not allowed.");
      }
      continue;
    }
    if (r.status === 404 || r.status === 410) throw new CalendarNetError("The calendar address no longer works. Make a new secret address and reconnect.");
    if (r.status === 401 || r.status === 403) throw new CalendarNetError("The calendar refused access. The secret address may have been reset.");
    if (r.status < 200 || r.status >= 300) throw new CalendarNetError(`The calendar answered with an error (${r.status}).`);
    if (Buffer.byteLength(r.body) > maxBytes) throw new CalendarNetError("That calendar is too large to read.");
    if (!/BEGIN:VCALENDAR/i.test(r.body.slice(0, 2000))) throw new CalendarNetError("That address did not return a calendar.");
    return r.body;
  }
  throw new CalendarNetError("The calendar address redirected too many times.");
}
