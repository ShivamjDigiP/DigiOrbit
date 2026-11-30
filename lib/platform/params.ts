import { ALL_DAYS } from "../analytics/types";

// "last N days" from a query string. 0 means everything on record. Anything unexpected falls back to 30.
export const RANGES = [7, 30, 90, 365, 0] as const;
export function daysParam(req: Request, fallback = 30): number {
  const raw = new URL(req.url).searchParams.get("days");
  const n = raw === null ? NaN : Number(raw);
  return (RANGES as readonly number[]).includes(n) ? n : fallback;
}

const DAY = 86_400_000;

// The period a screen asks for. The analytics all read "a window of `days` ending at `now`", so a start/end range maps onto
// the same two numbers and none of them needs to know about custom ranges.
//   now       the end of the window (the end of the chosen last day, never later than the real current time)
//   days      the window length for code that reads 0 as "everything on record"
//   scoreDays the same, for code that reads ALL_DAYS as "everything on record"
//   from, to  the chosen dates (null for "all"), for labels
export type Period = { now: number; days: number; scoreDays: number; from: number | null; to: number | null };

// `?from=<ms>&to=<ms>` is a chosen range: the first moment of the first day to the last moment of the last day, as worked out
// in the viewer's time zone by the browser. Otherwise `?days=N` as before, and with nothing given the default is everything.
export function periodParam(req: Request, nowMs = Date.now()): Period {
  const q = new URL(req.url).searchParams;
  const from = q.get("from") === null ? NaN : Number(q.get("from"));
  const to = q.get("to") === null ? NaN : Number(q.get("to"));
  if (Number.isFinite(from) && Number.isFinite(to) && from >= 0 && to >= from) {
    const now = Math.min(to, nowMs);
    const days = Math.min(Math.max((now - from) / DAY, 1 / 24), ALL_DAYS - 1); // fractional on purpose: the window starts exactly at `from`
    return { now, days, scoreDays: days, from, to };
  }
  const n = daysParam(req, 0);
  return { now: nowMs, days: n, scoreDays: n === 0 ? ALL_DAYS : n, from: null, to: null };
}
