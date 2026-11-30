// A small, defensive iCalendar (RFC 5545) reader for what DigiOrbit needs: when meetings happened, how long they were and
// which e-mail DOMAINS were on them. It expands recurring events inside a window, skips cancelled ones, handles all-day
// events and time zones. Titles, organisers and attendee e-mails are returned for in-memory use only (matching a client
// tag, working out the domains): the sync stores none of them (sync.ts).

export type RawEvent = {
  uid: string;
  start: number; // ms, UTC instant (all-day: midnight UTC of the date)
  end: number;
  allDay: boolean;
  title: string; // in memory only
  organizer: string | null; // e-mail, in memory only
  attendees: string[]; // e-mails, in memory only
};

export type ParseOpts = { from: number; to: number; defaultTz?: string; maxEvents?: number; maxOccurrencesPerEvent?: number };
export type ParseResult = { events: RawEvent[]; cancelled: number; truncated: boolean };

const DAY = 86_400_000;
const MIN = 60_000;

// ---- text -----------------------------------------------------------------------------------------------------------
type Prop = { name: string; params: Record<string, string>; value: string };

function parseLine(line: string): Prop | null {
  let inQuote = false;
  let colon = -1;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') inQuote = !inQuote;
    else if (ch === ":" && !inQuote) {
      colon = i;
      break;
    }
  }
  if (colon < 1) return null;
  const head = line.slice(0, colon);
  const value = line.slice(colon + 1);
  const parts: string[] = [];
  let cur = "";
  inQuote = false;
  for (const ch of head) {
    if (ch === '"') inQuote = !inQuote;
    if (ch === ";" && !inQuote) {
      parts.push(cur);
      cur = "";
    } else cur += ch;
  }
  parts.push(cur);
  const params: Record<string, string> = {};
  for (const p of parts.slice(1)) {
    const eq = p.indexOf("=");
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, "");
  }
  return { name: parts[0].toUpperCase(), params, value };
}

const unescapeText = (s: string) => s.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1");

// ---- time zones -----------------------------------------------------------------------------------------------------
const WINDOWS_ZONES: Record<string, string> = {
  "eastern standard time": "America/New_York",
  "central standard time": "America/Chicago",
  "mountain standard time": "America/Denver",
  "pacific standard time": "America/Los_Angeles",
  "gmt standard time": "Europe/London",
  "greenwich standard time": "Atlantic/Reykjavik",
  "w. europe standard time": "Europe/Berlin",
  "central europe standard time": "Europe/Budapest",
  "central european standard time": "Europe/Warsaw",
  "romance standard time": "Europe/Paris",
  "e. europe standard time": "Europe/Chisinau",
  "india standard time": "Asia/Kolkata",
  "tokyo standard time": "Asia/Tokyo",
  "china standard time": "Asia/Shanghai",
  "singapore standard time": "Asia/Singapore",
  "arabian standard time": "Asia/Dubai",
  "aus eastern standard time": "Australia/Sydney",
  "e. australia standard time": "Australia/Brisbane",
  "new zealand standard time": "Pacific/Auckland",
  "utc": "UTC",
};

const fmtCache = new Map<string, Intl.DateTimeFormat | null>();
function formatterFor(tz: string): Intl.DateTimeFormat | null {
  if (fmtCache.has(tz)) return fmtCache.get(tz)!;
  let f: Intl.DateTimeFormat | null = null;
  try {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
  } catch {
    f = null;
  }
  fmtCache.set(tz, f);
  return f;
}

// An IANA name (or a common Windows name, or a "/vendor/2005/Europe/Paris" path) as an IANA name; null = unknown.
export function normalizeZone(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const t = raw.trim().replace(/^"|"$/g, "");
  if (formatterFor(t)) return t;
  const win = WINDOWS_ZONES[t.toLowerCase()];
  if (win) return win;
  const tail = t.split("/").slice(-2).join("/");
  if (formatterFor(tail)) return tail;
  return null;
}

// Minutes east of UTC at a UTC instant.
function offsetMs(utc: number, tz: string): number {
  const f = formatterFor(tz);
  if (!f) return 0;
  const p = Object.fromEntries(f.formatToParts(utc).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour) % 24, Number(p.minute), Number(p.second));
  return asUtc - Math.floor(utc / 1000) * 1000;
}

// A wall-clock time (written as ms-since-epoch "as if UTC") in a zone, as a real instant.
export function wallToInstant(wall: number, tz: string | null): number {
  if (!tz || tz === "UTC") return wall;
  const first = wall - offsetMs(wall, tz);
  return wall - offsetMs(first, tz);
}

// ---- date values ----------------------------------------------------------------------------------------------------
type Dt = { wall: number; tz: string | null; allDay: boolean; instant: number }; // wall: Date.UTC(...) of the written fields

function parseDt(value: string, params: Record<string, string>, defaultTz: string | null): Dt | null {
  const v = value.trim();
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(v);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  if (m[4] === undefined || params.VALUE === "DATE") {
    const wall = Date.UTC(y, mo - 1, d);
    return { wall, tz: null, allDay: true, instant: wall };
  }
  const wall = Date.UTC(y, mo - 1, d, Number(m[4]), Number(m[5]), Number(m[6] ?? 0));
  if (m[7]) return { wall, tz: "UTC", allDay: false, instant: wall };
  const tz = normalizeZone(params.TZID) ?? defaultTz;
  return { wall, tz, allDay: false, instant: wallToInstant(wall, tz) };
}

function parseDuration(v: string): number | null {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v.trim());
  if (!m) return null;
  const n = (x: string | undefined) => Number(x ?? 0);
  const ms = n(m[2]) * 7 * DAY + n(m[3]) * DAY + n(m[4]) * 3_600_000 + n(m[5]) * MIN + n(m[6]) * 1000;
  return m[1] === "-" ? -ms : ms;
}

// ---- recurrence -----------------------------------------------------------------------------------------------------
type Rule = { freq: string; interval: number; count: number | null; until: string | null; byDay: { n: number; d: number }[]; byMonthDay: number[]; byMonth: number[]; bySetPos: number[]; wkst: number };
const WD = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

function parseRule(v: string): Rule | null {
  const kv: Record<string, string> = {};
  for (const part of v.split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0) kv[part.slice(0, eq).toUpperCase()] = part.slice(eq + 1);
  }
  if (!kv.FREQ) return null;
  const nums = (s?: string) => (s ? s.split(",").map(Number).filter((n) => Number.isInteger(n)) : []);
  const byDay: Rule["byDay"] = [];
  for (const t of (kv.BYDAY ?? "").split(",").filter(Boolean)) {
    const m = /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/i.exec(t.trim());
    if (m) byDay.push({ n: m[1] ? Number(m[1]) : 0, d: WD.indexOf(m[2].toUpperCase()) });
  }
  const interval = Math.max(1, Number(kv.INTERVAL ?? 1) || 1);
  const wk = WD.indexOf((kv.WKST ?? "MO").toUpperCase());
  return { freq: kv.FREQ.toUpperCase(), interval, count: kv.COUNT ? Math.max(0, Number(kv.COUNT) || 0) : null, until: kv.UNTIL ?? null, byDay, byMonthDay: nums(kv.BYMONTHDAY), byMonth: nums(kv.BYMONTH), bySetPos: nums(kv.BYSETPOS), wkst: wk < 0 ? 1 : wk };
}

const daysInMonth = (y: number, m0: number) => new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();
const weekday = (dayMs: number) => new Date(dayMs).getUTCDay();

// Dates (midnight "as if UTC") in one month matching BYDAY (with optional ordinals) / BYMONTHDAY, or the start day.
function monthDays(y: number, m0: number, r: Rule, startDay: number): number[] {
  const dim = daysInMonth(y, m0);
  const out = new Set<number>();
  if (r.byMonthDay.length) {
    for (const d of r.byMonthDay) {
      const day = d > 0 ? d : dim + d + 1;
      if (day >= 1 && day <= dim) out.add(Date.UTC(y, m0, day));
    }
    if (r.byDay.length) {
      const wanted = new Set(r.byDay.map((b) => b.d));
      for (const t of [...out]) if (!wanted.has(weekday(t))) out.delete(t);
    }
  } else if (r.byDay.length) {
    for (const b of r.byDay) {
      const matches: number[] = [];
      for (let d = 1; d <= dim; d++) if (weekday(Date.UTC(y, m0, d)) === b.d) matches.push(Date.UTC(y, m0, d));
      if (!b.n) matches.forEach((t) => out.add(t));
      else {
        const t = b.n > 0 ? matches[b.n - 1] : matches[matches.length + b.n];
        if (t !== undefined) out.add(t);
      }
    }
  } else if (startDay <= dim) out.add(Date.UTC(y, m0, startDay));
  let list = [...out].sort((a, b) => a - b);
  if (r.bySetPos.length) list = r.bySetPos.map((p) => (p > 0 ? list[p - 1] : list[list.length + p])).filter((t): t is number => t !== undefined).sort((a, b) => a - b);
  return list;
}

// Start times (wall, "as if UTC") of a rule, from dtstart, until the window ends. Counting starts at dtstart, so COUNT
// still works for a series that began long before the window.
function expand(start: Dt, r: Rule, winStart: number, winEnd: number, cap: number, budget: { left: number }): number[] {
  const out: number[] = [];
  const tod = start.wall % DAY;
  const startDay = start.wall - tod;
  const sd = new Date(startDay);
  const untilInstant = r.until ? (() => { const u = parseDt(r.until!, {}, start.tz); return u ? u.instant : null; })() : null;
  let count = 0;
  const emit = (day: number): boolean => {
    if (day < startDay) return true;
    const wall = day + tod;
    if (wall < winStart - 2 * DAY) {
      // well before the window: it only counts towards COUNT, no time-zone work and no place in the output
      if (r.count !== null && count >= r.count) return false;
      count++;
      return true;
    }
    const inst = wallToInstant(wall, start.tz);
    if (untilInstant !== null && inst > untilInstant) return false;
    if (inst > winEnd) return false;
    if (r.count !== null && count >= r.count) return false;
    count++;
    out.push(wall);
    return out.length < cap;
  };
  const monthOk = (t: number) => !r.byMonth.length || r.byMonth.includes(new Date(t).getUTCMonth() + 1);
  const wantDays = r.byDay.length ? new Set(r.byDay.map((b) => b.d)) : null;

  // Without COUNT, nothing before the window matters, so jump to just before it (a series that began years ago stays cheap).
  const ahead = winStart - 3 * DAY - startDay;
  let k0 = 0;
  if (r.count === null && ahead > 0) {
    if (r.freq === "DAILY") k0 = Math.floor(ahead / (r.interval * DAY));
    else if (r.freq === "WEEKLY") k0 = Math.max(0, Math.floor(ahead / (7 * r.interval * DAY)) - 1);
    else if (r.freq === "MONTHLY") k0 = Math.max(0, Math.floor(ahead / (31 * DAY * r.interval)) - 1);
    else if (r.freq === "YEARLY") k0 = Math.max(0, Math.floor(ahead / (366 * DAY * r.interval)) - 1);
  }
  for (let k = k0; k < k0 + 20_000; k++) {
    if (--budget.left < 0) break; // total work per file is bounded
    let cands: number[] = [];
    if (r.freq === "DAILY") {
      const day = startDay + k * r.interval * DAY;
      cands = [day].filter((t) => monthOk(t) && (!wantDays || wantDays.has(weekday(t))) && (!r.byMonthDay.length || monthDays(new Date(t).getUTCFullYear(), new Date(t).getUTCMonth(), r, 0).includes(t)));
      if (day > winEnd + DAY) break;
    } else if (r.freq === "WEEKLY") {
      const back = (weekday(startDay) - r.wkst + 7) % 7;
      const weekStart = startDay - back * DAY + k * 7 * r.interval * DAY;
      const days = wantDays ? [...wantDays] : [weekday(startDay)];
      cands = days.map((d) => weekStart + ((d - r.wkst + 7) % 7) * DAY).filter(monthOk).sort((a, b) => a - b);
      if (weekStart > winEnd + 7 * DAY) break;
    } else if (r.freq === "MONTHLY") {
      const idx = sd.getUTCFullYear() * 12 + sd.getUTCMonth() + k * r.interval;
      const y = Math.floor(idx / 12);
      const m0 = idx % 12;
      cands = monthOk(Date.UTC(y, m0, 1)) ? monthDays(y, m0, r, sd.getUTCDate()) : [];
      if (Date.UTC(y, m0, 1) > winEnd + 31 * DAY) break;
    } else if (r.freq === "YEARLY") {
      const y = sd.getUTCFullYear() + k * r.interval;
      const months = r.byMonth.length ? r.byMonth.map((m) => m - 1) : [sd.getUTCMonth()];
      cands = months.flatMap((m0) => monthDays(y, m0, r, sd.getUTCDate())).sort((a, b) => a - b);
      if (Date.UTC(y, 0, 1) > winEnd + 366 * DAY) break;
    } else {
      emit(startDay); // an unsupported frequency (hourly, minutely): only the first occurrence is kept
      break;
    }
    for (const c of cands) if (!emit(c)) return out;
  }
  return out;
}

// ---- events ---------------------------------------------------------------------------------------------------------
type RawProps = Map<string, Prop[]>;
const first = (p: RawProps, n: string) => p.get(n)?.[0];
const mailOf = (p: Prop | undefined): string | null => {
  if (!p) return null;
  const m = /^(?:mailto:)?([^\s<>"']+@[^\s<>"']+)$/i.exec(p.value.trim());
  return m ? m[1].toLowerCase() : null;
};

export function parseIcs(text: string, o: ParseOpts): ParseResult {
  const lines = text.replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "").split("\n");
  const events: RawProps[] = [];
  let cur: RawProps | null = null;
  let calTz: string | null = null;
  let sub = 0; // depth of components nested inside the current VEVENT (a VALARM): their properties are not the event's
  for (const line of lines) {
    if (!line) continue;
    const up = line.slice(0, 16).toUpperCase();
    if (up.startsWith("BEGIN:VEVENT") && !cur) {
      cur = new Map();
      sub = 0;
      continue;
    }
    if (up.startsWith("END:VEVENT") && cur && sub === 0) {
      events.push(cur);
      cur = null;
      if (events.length > (o.maxEvents ?? 20_000)) break;
      continue;
    }
    if (up.startsWith("BEGIN:")) {
      if (cur) sub++;
      continue;
    }
    if (up.startsWith("END:")) {
      if (cur && sub > 0) sub--;
      continue;
    }
    const p = parseLine(line);
    if (!p) continue;
    if (!cur) {
      if (p.name === "X-WR-TIMEZONE") calTz = normalizeZone(p.value);
      continue;
    }
    if (sub > 0) continue;
    const list = cur.get(p.name) ?? [];
    list.push(p);
    cur.set(p.name, list);
  }

  const defaultTz = normalizeZone(o.defaultTz) ?? calTz ?? null;
  const cap = o.maxOccurrencesPerEvent ?? 1500;
  const budget = { left: 1_500_000 }; // expansion steps for the whole file
  const maxEvents = o.maxEvents ?? 20_000;
  const out: RawEvent[] = [];
  let cancelled = 0;
  let truncated = false;

  type Base = { uid: string; start: Dt; durMs: number; cancelled: boolean; title: string; organizer: string | null; attendees: string[]; props: RawProps; recId: number | null };
  const bases: Base[] = [];
  for (const props of events) {
    const uid = first(props, "UID")?.value.trim();
    const sp = first(props, "DTSTART");
    if (!uid || !sp) continue;
    const start = parseDt(sp.value, sp.params, defaultTz);
    if (!start) continue;
    let durMs: number;
    const ep = first(props, "DTEND");
    const dp = first(props, "DURATION");
    if (ep) {
      const end = parseDt(ep.value, ep.params, defaultTz);
      durMs = end ? Math.max(0, end.instant - start.instant) : 0;
    } else if (dp) durMs = Math.max(0, parseDuration(dp.value) ?? 0);
    else durMs = start.allDay ? DAY : 0;
    const rid = first(props, "RECURRENCE-ID");
    const recDt = rid ? parseDt(rid.value, rid.params, defaultTz) : null;
    const attendees = [...new Set([...(props.get("ATTENDEE") ?? []).map(mailOf), mailOf(first(props, "ORGANIZER"))].filter((x): x is string => !!x))];
    bases.push({
      uid,
      start,
      durMs,
      cancelled: (first(props, "STATUS")?.value ?? "").trim().toUpperCase() === "CANCELLED",
      title: unescapeText(first(props, "SUMMARY")?.value ?? ""),
      organizer: mailOf(first(props, "ORGANIZER")),
      attendees,
      props,
      recId: recDt ? recDt.instant : null,
    });
  }

  // instances replaced or removed by a RECURRENCE-ID entry
  const overridden = new Map<string, Set<number>>();
  for (const b of bases) if (b.recId !== null) (overridden.get(b.uid) ?? overridden.set(b.uid, new Set()).get(b.uid)!).add(b.recId);

  const push = (b: Base, startInst: number, allDay: boolean) => {
    const endInst = allDay ? startInst + Math.max(DAY, b.durMs) : startInst + b.durMs;
    if (startInst < o.from || startInst >= o.to) return;
    if (out.length >= maxEvents) {
      truncated = true;
      return;
    }
    out.push({ uid: b.uid, start: startInst, end: endInst, allDay, title: b.title, organizer: b.organizer, attendees: b.attendees });
  };

  for (const b of bases) {
    if (b.cancelled) {
      cancelled++;
      continue;
    }
    const rule = b.recId === null ? parseRule(first(b.props, "RRULE")?.value ?? "") : null;
    if (!rule) {
      // a single event, or a changed instance of a series
      push(b, b.start.instant, b.start.allDay);
      continue;
    }
    const skip = new Set<number>(overridden.get(b.uid) ?? []);
    for (const ex of b.props.get("EXDATE") ?? []) for (const v of ex.value.split(",")) {
      const d = parseDt(v, ex.params, defaultTz ?? b.start.tz);
      if (d) skip.add(d.allDay ? wallToInstant(d.wall + (b.start.wall % DAY), b.start.tz) : d.instant);
    }
    const starts = expand(b.start, rule, o.from, o.to, cap, budget).map((w) => wallToInstant(w, b.start.tz));
    for (const rd of b.props.get("RDATE") ?? []) for (const v of rd.value.split(",")) {
      const d = parseDt(v, rd.params, defaultTz ?? b.start.tz);
      if (d) starts.push(d.instant);
    }
    for (const inst of starts) {
      if (skip.has(inst)) continue;
      push(b, inst, b.start.allDay);
    }
  }

  // instances whose RECURRENCE-ID entry was cancelled are simply not produced (they are in `overridden` and cancelled above)
  out.sort((a, b) => a.start - b.start || (a.uid < b.uid ? -1 : 1));
  return { events: out, cancelled, truncated };
}
