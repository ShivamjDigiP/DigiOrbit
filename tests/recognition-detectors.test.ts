import { describe, expect, it } from "vitest";
import type { Dataset, PrRec, ReviewRec } from "../lib/analytics/types";
import { detectPerson, isOffHours, isoWeek, OFF_HOURS_PATTERN_AT } from "../modules/recognition/detectors";
import { escalationSteps, ESCALATE_AFTER_DAYS, STALE_AFTER_DAYS } from "../modules/recognition/highlights";
import { canReviewHighlight, canSeeHighlight } from "../modules/recognition/visibility";

const DAY = 86_400_000;
const HOUR = 3_600_000;
// Wednesday 2026-11-25 12:00 UTC
const NOW = Date.UTC(2026, 10, 25, 12);
const SUNDAY_EVENING = Date.UTC(2026, 10, 22, 21, 40); // Sunday 22 Nov, 21:40 UTC
const TUESDAY_NOON = Date.UTC(2026, 10, 24, 12);

const pr = (o: Partial<PrRec> & Pick<PrRec, "number" | "mergedAt">): PrRec => ({
  personId: "dev", repo: "acme/app", title: "fix: crash on login", state: "merged", openedAt: (o.mergedAt ?? 0) - HOUR, kind: "fix", scope: "small", commitCount: 1, reviewRounds: 0, approvals: 0, reviewed: false, promotion: false, ...o,
});
const rv = (o: Partial<ReviewRec> & Pick<ReviewRec, "prNumber" | "submittedAt">): ReviewRec => ({ personId: "dev", repo: "acme/other", state: "approved", ownPr: false, prTitle: "Some change", ...o });
const ds = (o: Partial<Dataset>): Dataset => ({ people: [], tasks: [], commits: [], prs: [], reviews: [], reviewsSince: undefined, ...o });

describe("off-hours rule", () => {
  it("knows weekends and evenings, in the org's time zone", () => {
    expect(isOffHours(SUNDAY_EVENING)).toBe(true);
    expect(isOffHours(TUESDAY_NOON)).toBe(false);
    expect(isOffHours(Date.UTC(2026, 10, 24, 21))).toBe(true);
    // 21:00 UTC is already Wednesday 02:30 in Kolkata, and 15:00 Tuesday in New York
    expect(isOffHours(Date.UTC(2026, 10, 24, 21), { timeZone: "America/New_York", startHour: 8, endHour: 20, weekendsOff: true })).toBe(false);
  });

  it("one off-hours fix is a specific highlight candidate with the evidence link", () => {
    const d = detectPerson(ds({ prs: [pr({ number: 12, mergedAt: SUNDAY_EVENING }), pr({ number: 13, mergedAt: TUESDAY_NOON })] }), "dev", NOW, 30);
    expect(d.workloadNotes).toEqual([]);
    expect(d.candidates).toHaveLength(1);
    const c = d.candidates[0];
    expect(c.ruleKey).toBe("off_hours_fix");
    expect(c.evidence.items[0].url).toBe("https://github.com/acme/app/pull/12");
    expect(c.draftText).toContain("Sunday 22 Nov, 21:40");
    expect(c.dedupeKey).toBe("off_hours_fix:https://github.com/acme/app/pull/12");
  });

  it("a repeated pattern is a private workload note and no highlights", () => {
    const prs = Array.from({ length: OFF_HOURS_PATTERN_AT }, (_, i) => pr({ number: 20 + i, mergedAt: SUNDAY_EVENING - i * DAY * 7 }));
    const d = detectPerson(ds({ prs }), "dev", NOW, 30);
    expect(d.candidates).toEqual([]);
    expect(d.workloadNotes).toHaveLength(1);
    expect(d.workloadNotes[0].summary).toContain(`${OFF_HOURS_PATTERN_AT} fixes`);
  });

  it("ignores other people's fixes, feature work and release promotions", () => {
    const d = detectPerson(ds({ prs: [pr({ number: 1, mergedAt: SUNDAY_EVENING, personId: "other" }), pr({ number: 2, mergedAt: SUNDAY_EVENING, kind: "feature", title: "feat: x" }), pr({ number: 3, mergedAt: SUNDAY_EVENING, promotion: true })] }), "dev", NOW, 30);
    expect(d.candidates).toEqual([]);
  });

  it("is stable: the same data gives the same dedupe keys", () => {
    const data = ds({ prs: [pr({ number: 12, mergedAt: SUNDAY_EVENING })] });
    expect(detectPerson(data, "dev", NOW, 30).candidates[0].dedupeKey).toBe(detectPerson(data, "dev", NOW + 3 * DAY, 30).candidates[0].dedupeKey);
  });
});

describe("review rules", () => {
  it("unblocking: the first review on a pull request that waited two days or more", () => {
    const other = pr({ personId: "x", number: 7, repo: "acme/other", mergedAt: NOW - DAY, openedAt: NOW - 5 * DAY, title: "feat: report" });
    const mine = rv({ prNumber: 7, submittedAt: NOW - 2 * DAY, prOpenedAt: NOW - 5 * DAY, prTitle: "feat: report" });
    const d = detectPerson(ds({ prs: [other], reviews: [mine] }), "dev", NOW, 30, { rules: new Set(["unblocked_someone"]) });
    expect(d.candidates).toHaveLength(1);
    expect(d.candidates[0].draftText).toContain("waited 3 days");
    // not when someone else reviewed first
    const first = rv({ personId: "z", prNumber: 7, submittedAt: NOW - 4 * DAY, prOpenedAt: NOW - 5 * DAY });
    expect(detectPerson(ds({ prs: [other], reviews: [first, mine] }), "dev", NOW, 30, { rules: new Set(["unblocked_someone"]) }).candidates).toEqual([]);
    // not when it only waited a day
    const quick = rv({ prNumber: 8, submittedAt: NOW - 2 * DAY, prOpenedAt: NOW - 3 * DAY });
    expect(detectPerson(ds({ reviews: [quick] }), "dev", NOW, 30, { rules: new Set(["unblocked_someone"]) }).candidates).toEqual([]);
  });

  it("unblocking is unknown (no candidate) when reviews were never synced", () => {
    const mine = rv({ prNumber: 7, submittedAt: NOW - 2 * DAY, prOpenedAt: NOW - 5 * DAY });
    expect(detectPerson(ds({ reviews: [mine], reviewsSince: null }), "dev", NOW, 30).candidates).toEqual([]);
  });

  it("review load: above their OWN usual over previous periods, not above other people", () => {
    const reviews: ReviewRec[] = [];
    let n = 0;
    const add = (count: number, windowIndex: number) => {
      for (let i = 0; i < count; i++) reviews.push(rv({ prNumber: ++n, submittedAt: NOW - windowIndex * 30 * DAY - (i + 1) * 0.5 * DAY - 1 }));
    };
    add(12, 0); // this period
    add(4, 1);
    add(5, 2);
    add(4, 3); // their usual: about 4 per period
    const d = detectPerson(ds({ reviews, reviewsSince: NOW - 200 * DAY }), "dev", NOW, 30, { rules: new Set(["review_load"]) });
    expect(d.candidates).toHaveLength(1);
    expect(d.candidates[0].aiFacts).toMatchObject({ pullRequestsReviewed: 12, theirUsualPerPeriod: 4 });
    expect(d.candidates[0].draftText).toMatch(/above their own usual/);
    // a steady reviewer is not flagged, however high the count
    const steady: ReviewRec[] = [];
    let m = 0;
    for (let w = 0; w < 4; w++) for (let i = 0; i < 12; i++) steady.push(rv({ prNumber: ++m, submittedAt: NOW - w * 30 * DAY - (i + 1) * 0.5 * DAY - 1 }));
    expect(detectPerson(ds({ reviews: steady, reviewsSince: NOW - 200 * DAY }), "dev", NOW, 30, { rules: new Set(["review_load"]) }).candidates).toEqual([]);
    // reviews only read for part of the baseline: no claim
    expect(detectPerson(ds({ reviews, reviewsSince: NOW - 40 * DAY }), "dev", NOW, 30, { rules: new Set(["review_load"]) }).candidates).toEqual([]);
  });

  it("only runs the rules the role template lists", () => {
    const data = ds({ prs: [pr({ number: 12, mergedAt: SUNDAY_EVENING })] });
    expect(detectPerson(data, "dev", NOW, 30, { rules: new Set(["review_load"]) }).candidates).toEqual([]);
    expect(isoWeek(SUNDAY_EVENING)).toBe("2026-W47");
  });
});

describe("escalation (injected time)", () => {
  const base = { status: "pending" as const, clockStart: 0, snoozedUntil: null, escalationLevel: 0, staleAt: null };
  it("nothing before 7 days, escalate at 7, stale at 14", () => {
    expect(escalationSteps(base, ESCALATE_AFTER_DAYS * DAY - 1)).toEqual([]);
    expect(escalationSteps(base, ESCALATE_AFTER_DAYS * DAY)).toEqual(["escalate"]);
    expect(escalationSteps({ ...base, escalationLevel: 1 }, STALE_AFTER_DAYS * DAY - 1)).toEqual([]);
    expect(escalationSteps({ ...base, escalationLevel: 1 }, STALE_AFTER_DAYS * DAY)).toEqual(["stale"]);
  });
  it("a job that missed a week does both in order, and never repeats a step", () => {
    expect(escalationSteps(base, 20 * DAY)).toEqual(["escalate", "stale"]);
    expect(escalationSteps({ ...base, escalationLevel: 1, staleAt: 15 * DAY }, 30 * DAY)).toEqual([]);
  });
  it("decided highlights never escalate; a snooze pauses the clock until it ends", () => {
    expect(escalationSteps({ ...base, status: "confirmed" }, 99 * DAY)).toEqual([]);
    expect(escalationSteps({ ...base, status: "dismissed" }, 99 * DAY)).toEqual([]);
    const snoozed = { ...base, status: "snoozed" as const, snoozedUntil: 10 * DAY, clockStart: 10 * DAY };
    expect(escalationSteps(snoozed, 9 * DAY)).toEqual([]);
    expect(escalationSteps(snoozed, 16 * DAY)).toEqual([]); // 6 days after the snooze ended
    expect(escalationSteps(snoozed, 17 * DAY)).toEqual(["escalate"]);
  });
});

describe("the visibility function", () => {
  const ws = "w";
  const mk = (status: "pending" | "confirmed" | "dismissed" | "snoozed") => ({ workspace_id: ws, person_id: "ella", status, reviewer_person_id: "mike", original_reviewer_person_id: "tl" });
  const ctx = (personId: string | null, access: string[], workspaceId = ws) => ({ userId: "u", workspaceId, personId, access: access as any });

  it("pending and snoozed: only the reviewer (current or original) and HR", () => {
    for (const s of ["pending", "snoozed"] as const) {
      expect(canSeeHighlight(ctx("mike", ["employee", "manager"]), mk(s))).toBe(true);
      expect(canSeeHighlight(ctx("tl", ["employee"]), mk(s))).toBe(true);
      expect(canSeeHighlight(ctx("hana", ["employee", "hr"]), mk(s))).toBe(true);
      expect(canSeeHighlight(ctx("ella", ["employee"]), mk(s))).toBe(false); // the person themself
      expect(canSeeHighlight(ctx("lea", ["employee", "leadership"]), mk(s))).toBe(false);
      expect(canSeeHighlight(ctx("ada", ["employee", "org_admin"]), mk(s))).toBe(false);
      expect(canSeeHighlight(ctx("mona", ["employee", "manager"]), mk(s))).toBe(false); // a skip-level that is not the reviewer
    }
  });
  it("dismissed: HR only", () => {
    expect(canSeeHighlight(ctx("hana", ["employee", "hr"]), mk("dismissed"))).toBe(true);
    for (const c of [ctx("mike", ["employee", "manager"]), ctx("ella", ["employee"]), ctx("lea", ["employee", "leadership"]), ctx("ada", ["employee", "org_admin"])]) expect(canSeeHighlight(c, mk("dismissed"))).toBe(false);
  });
  it("another org never sees anything", () => {
    expect(canSeeHighlight(ctx("hana", ["employee", "hr"], "other"), mk("confirmed"))).toBe(false);
    expect(canSeeHighlight(ctx("mike", ["employee", "manager"], "other"), mk("pending"))).toBe(false);
  });
  it("only an open highlight can be reviewed, and only by its reviewers", () => {
    expect(canReviewHighlight(ctx("mike", ["employee", "manager"]), mk("pending"))).toBe(true);
    expect(canReviewHighlight(ctx("mike", ["employee", "manager"]), mk("confirmed"))).toBe(false);
    expect(canReviewHighlight(ctx("hana", ["employee", "hr"]), mk("pending"))).toBe(false);
  });
});
