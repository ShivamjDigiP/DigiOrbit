"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";
import { rangeText } from "./format";

// The period a team page shows. null = everything on record (the default), { days } = the last N days,
// { from, to } = a range picked on the calendar (first moment of the first day to the last moment of the last day).
// It lives in the URL (?days=30 or ?from=&to=), so it survives a reload and can be shared.
export type Period = null | { days: number } | { from: number; to: number };

export const isRange = (p: Period): p is { from: number; to: number } => !!p && "from" in p;

export function periodQuery(p: Period) {
  if (!p) return "days=0";
  return isRange(p) ? `from=${p.from}&to=${p.to}` : `days=${p.days}`;
}

export function periodText(p: Period) {
  if (!p) return "everything on record";
  return isRange(p) ? rangeText(p.from, p.to) : `the last ${p.days} days`;
}

export function parsePeriod(search: string): Period {
  const q = new URLSearchParams(search);
  const from = Number(q.get("from") ?? NaN);
  const to = Number(q.get("to") ?? NaN);
  if (Number.isFinite(from) && Number.isFinite(to) && from >= 0 && to >= from) return { from, to };
  const days = Number(q.get("days") ?? NaN);
  return days === 7 || days === 30 || days === 90 || days === 365 ? { days } : null;
}

export function withPeriod(search: string, p: Period) {
  const q = new URLSearchParams(search);
  for (const k of ["from", "to", "days"]) q.delete(k);
  if (isRange(p)) {
    q.set("from", String(p.from));
    q.set("to", String(p.to));
  } else if (p) q.set("days", String(p.days));
  const s = q.toString();
  return s ? `?${s}` : "";
}

const EVENT = "digiorbit:period";
function subscribe(cb: () => void) {
  window.addEventListener("popstate", cb);
  window.addEventListener(EVENT, cb);
  return () => {
    window.removeEventListener("popstate", cb);
    window.removeEventListener(EVENT, cb);
  };
}

export function usePeriod(): [Period, (p: Period) => void] {
  const search = useSyncExternalStore(subscribe, () => window.location.search, () => "");
  const period = useMemo(() => parsePeriod(search), [search]);
  const set = useCallback((p: Period) => {
    const url = `${window.location.pathname}${withPeriod(window.location.search, p)}${window.location.hash}`;
    window.history.replaceState(null, "", url);
    window.dispatchEvent(new Event(EVENT));
  }, []);
  return [period, set];
}
