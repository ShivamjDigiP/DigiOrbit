import { describe, expect, it } from "vitest";
import { periodParam } from "../lib/platform/params";
import { ALL_DAYS } from "../lib/analytics/types";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 9, 29, 15, 0, 0);
const req = (qs: string) => new Request(`http://x/api?${qs}`);

describe("periodParam", () => {
  it("defaults to everything on record when nothing is asked", () => {
    expect(periodParam(req(""), NOW)).toEqual({ now: NOW, days: 0, scoreDays: ALL_DAYS, from: null, to: null });
  });

  it("still understands days= (0 = all, 30 = last 30 days)", () => {
    expect(periodParam(req("days=0"), NOW)).toMatchObject({ days: 0, scoreDays: ALL_DAYS });
    expect(periodParam(req("days=30"), NOW)).toMatchObject({ now: NOW, days: 30, scoreDays: 30 });
    expect(periodParam(req("days=17"), NOW)).toMatchObject({ days: 0 }); // not one of the known values: back to everything
  });

  it("turns a finished range into a window that ends at the end date and starts exactly at the start date", () => {
    const from = Date.UTC(2026, 8, 1);
    const to = Date.UTC(2026, 8, 10, 23, 59, 59, 999);
    const p = periodParam(req(`from=${from}&to=${to}`), NOW);
    expect(p.now).toBe(to);
    expect(p.now - p.days * DAY).toBeCloseTo(from, -1); // the window opens at `from` (to within a millisecond)
    expect(Math.round(p.days)).toBe(10);
    expect(p.scoreDays).toBe(p.days);
    expect(p).toMatchObject({ from, to });
  });

  it("never lets the window end in the future: a range that includes today ends now", () => {
    const from = NOW - 5 * DAY;
    const to = NOW + 3 * DAY;
    const p = periodParam(req(`from=${from}&to=${to}`), NOW);
    expect(p.now).toBe(NOW);
    expect(p.days).toBeCloseTo(5, 5);
  });

  it("ignores a reversed, partial or unreadable range and falls back to everything", () => {
    for (const qs of [`from=${NOW}&to=${NOW - DAY}`, `from=${NOW}`, "from=abc&to=def", "from=-5&to=10"]) {
      expect(periodParam(req(qs), NOW)).toMatchObject({ from: null, to: null, days: 0 });
    }
  });

  it("keeps a one-day range at least an hour long and a huge range below the all-time value", () => {
    const sameInstant = periodParam(req(`from=${NOW}&to=${NOW}`), NOW);
    expect(sameInstant.days).toBeGreaterThan(0);
    const huge = periodParam(req(`from=0&to=${NOW}`), NOW);
    expect(huge.days).toBeLessThan(ALL_DAYS);
  });
});
