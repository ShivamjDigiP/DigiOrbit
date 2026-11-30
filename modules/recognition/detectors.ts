import { prUrl } from "@/lib/analytics/personWork";
import type { ProjectDef } from "@/lib/analytics/projects";
import { median } from "@/lib/analytics/stats";
import { DAY, type Dataset } from "@/lib/analytics/types";
import { devSignals } from "@/modules/signals/dev";
import type { Evidence, EvidenceItem, RuleKey } from "./types";

// Pure detectors for developer patterns: Dataset in, candidates out. No database, no AI, no clock of their own.
// Everything is measured against the person's OWN usual, never against other people. Each candidate carries evidence
// links and a rule-built sentence made only of facts in the evidence (the AI may polish it, never add to it).

const HOUR = 3_600_000;
const HOTFIX = /hotfix/i;
const MAX_PER_RULE = 3; // newest events per rule per run, so a first run never floods the review queue
export const OFF_HOURS_PATTERN_AT = 3; // this many off-hours fixes in one period is a pattern: a private note, not highlights

export type WorkHours = { timeZone: string; startHour: number; endHour: number; weekendsOff: boolean };
export const DEFAULT_HOURS: WorkHours = { timeZone: "UTC", startHour: 8, endHour: 20, weekendsOff: true };

export type Candidate = {
  ruleKey: RuleKey;
  dedupeKey: string; // the same event always has the same key, so re-running never duplicates it
  occurredAt: number;
  evidence: Evidence;
  draftText: string; // rule-built; the sentence the reviewer sees if the AI is off or fails its grounding check
  aiFacts: Record<string, string | number>; // what the AI polish may use. No names, no titles.
};
export type WorkloadCandidate = { ruleKey: "off_hours_pattern"; dedupeKey: string; summary: string; evidence: Evidence };
export type Detection = { candidates: Candidate[]; workloadNotes: WorkloadCandidate[] };

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function localParts(ms: number, timeZone: string) {
  let tz = timeZone;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
  } catch {
    tz = "UTC";
  }
  const f = new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", hourCycle: "h23", weekday: "short" });
  const p = Object.fromEntries(f.formatToParts(ms).map((x) => [x.type, x.value]));
  const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday);
  return { year: Number(p.year), month: Number(p.month), day: Number(p.day), hour: Number(p.hour) % 24, minute: Number(p.minute), weekday: wd };
}

export function isOffHours(ms: number, h: WorkHours = DEFAULT_HOURS): boolean {
  const p = localParts(ms, h.timeZone);
  if (h.weekendsOff && (p.weekday === 0 || p.weekday === 6)) return true;
  return p.hour < h.startHour || p.hour >= h.endHour;
}

export function whenLabel(ms: number, h: WorkHours = DEFAULT_HOURS): string {
  const p = localParts(ms, h.timeZone);
  return `${WEEKDAYS[p.weekday]} ${p.day} ${MONTHS[p.month - 1]}, ${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`;
}
const dayLabel = (ms: number) => `${new Date(ms).getUTCDate()} ${MONTHS[new Date(ms).getUTCMonth()]}`;
const monthKey = (ms: number, h: WorkHours) => {
  const p = localParts(ms, h.timeZone);
  return `${p.year}-${String(p.month).padStart(2, "0")}`;
};

// ISO week label (UTC), e.g. 2026-W48, for grouping a person's reviews into one candidate per repository per week.
export function isoWeek(ms: number): string {
  const d = new Date(Date.UTC(new Date(ms).getUTCFullYear(), new Date(ms).getUTCMonth(), new Date(ms).getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const y = d.getUTCFullYear();
  const week = Math.ceil(((d.getTime() - Date.UTC(y, 0, 1)) / DAY + 1) / 7);
  return `${y}-W${String(week).padStart(2, "0")}`;
}

const clip = (s: string, n = 80) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const commitUrl = (repo: string, sha: string) => `https://github.com/${repo}/commit/${sha}`;
const newest = <T>(xs: T[], at: (x: T) => number, n = MAX_PER_RULE) => [...xs].sort((a, b) => at(b) - at(a)).slice(0, n);

export type DetectOpts = { rules?: ReadonlySet<string>; hours?: WorkHours; projects?: ProjectDef[] };

export function detectPerson(ds: Dataset, personId: string, now: number, days: number, opts: DetectOpts = {}): Detection {
  const out: Detection = { candidates: [], workloadNotes: [] };
  const want = (r: RuleKey) => !opts.rules || opts.rules.has(r);
  const hours = opts.hours ?? DEFAULT_HOURS;
  const from = now - days * DAY;
  const inWin = (t: number | undefined): t is number => t !== undefined && t >= from && t < now;

  // ---- fixes outside usual hours: specific events (a merged fix or hotfix, a direct fix commit)
  if (want("off_hours_fix")) {
    type Ev = { at: number; label: string; url: string; title: string };
    const evs: Ev[] = [];
    for (const p of ds.prs) {
      if (p.personId !== personId || p.state !== "merged" || p.promotion || !inWin(p.mergedAt)) continue;
      if (p.kind !== "fix" && !HOTFIX.test(p.title) && !HOTFIX.test(p.headBranch ?? "")) continue;
      if (isOffHours(p.mergedAt, hours)) evs.push({ at: p.mergedAt, label: `${p.repo}#${p.number}: ${clip(p.title)}`, url: prUrl(p.repo, p.number), title: p.title });
    }
    for (const c of ds.commits) {
      if (c.personId !== personId || c.prNumber !== undefined || !inWin(c.at)) continue;
      if (c.kind !== "fix" && !HOTFIX.test(c.message)) continue;
      if (isOffHours(c.at, hours)) evs.push({ at: c.at, label: `${c.repo} ${c.sha.slice(0, 7)}: ${clip(c.message.split("\n")[0])}`, url: commitUrl(c.repo, c.sha), title: c.message.split("\n")[0] });
    }
    if (evs.length >= OFF_HOURS_PATTERN_AT) {
      // a repeated pattern is workload information for the manager, never a badge: no highlights for these events
      const items: EvidenceItem[] = newest(evs, (e) => e.at, 10).map((e) => ({ label: e.label, url: e.url, at: e.at }));
      out.workloadNotes.push({
        ruleKey: "off_hours_pattern",
        dedupeKey: `off_hours_pattern:${monthKey(now, hours)}`,
        summary: `${evs.length} fixes were shipped outside usual working hours in the last ${Math.round(days)} days. Worth checking on workload and on-call cover.`,
        evidence: { items, facts: { fixesOutsideHours: evs.length, periodDays: Math.round(days) } },
      });
    } else {
      for (const e of evs) {
        const when = whenLabel(e.at, hours);
        out.candidates.push({
          ruleKey: "off_hours_fix",
          dedupeKey: `off_hours_fix:${e.url}`,
          occurredAt: e.at,
          evidence: { items: [{ label: e.label, url: e.url, at: e.at }], facts: { when, change: e.label } },
          draftText: `Shipped a fix outside usual hours: "${clip(e.title)}", ${when}.`,
          aiFacts: { rule: "off_hours_fix", when },
        });
      }
    }
  }

  // ---- reviews in other teams' repositories, one candidate per repository per week (two or more pull requests)
  if (want("cross_team_review")) {
    const sig = devSignals(ds, personId, now, days, opts.projects ?? []);
    const cross = (sig.reviewsGiven?.evidence ?? []).filter((e) => e.crossTeam === true && inWin(e.submittedAt));
    const groups = new Map<string, typeof cross>();
    for (const e of cross) {
      const k = `${e.repo.split("#")[0]}|${isoWeek(e.submittedAt)}`;
      groups.set(k, [...(groups.get(k) ?? []), e]);
    }
    const made: Candidate[] = [];
    for (const [k, list] of groups) {
      const prs = new Map(list.map((e) => [`${e.repo}#${e.number}`, e]));
      if (prs.size < 2) continue;
      const [repo, week] = k.split("|");
      const items = newest([...prs.values()], (e) => e.submittedAt, 10).map((e) => ({ label: `${e.repo}#${e.number}: ${clip(e.title)}`, url: e.url, at: e.submittedAt }));
      const latest = Math.max(...list.map((e) => e.submittedAt));
      made.push({
        ruleKey: "cross_team_review",
        dedupeKey: `cross_team_review:${repo.toLowerCase()}:${week}`,
        occurredAt: latest,
        evidence: { items, facts: { pullRequestsReviewed: prs.size, repository: repo, week } },
        draftText: `Reviewed ${prs.size} pull requests in ${repo}, outside their usual projects, in the week of ${week}.`,
        aiFacts: { rule: "cross_team_review", pullRequestsReviewed: prs.size, repository: repo, week },
      });
    }
    out.candidates.push(...newest(made, (c) => c.occurredAt));
  }

  const myReviews = (ds.reviews ?? []).filter((r) => r.personId === personId && !r.ownPr);

  // ---- review load above their OWN usual (their previous three periods), only where reviews have been read long enough
  if (want("review_load") && ds.reviewsSince !== null && days > 0 && Number.isFinite(days)) {
    const span = days * DAY;
    const covered = ds.reviewsSince === undefined || ds.reviewsSince <= now - 4 * span;
    if (covered) {
      const distinct = (a: number, b: number) => new Set(myReviews.filter((r) => r.submittedAt >= a && r.submittedAt < b).map((r) => `${r.repo}#${r.prNumber}`)).size;
      const current = distinct(from, now);
      const before = [1, 2, 3].map((i) => distinct(now - (i + 1) * span, now - i * span));
      const usual = median(before) ?? 0;
      if (usual >= 3 && current >= 8 && current >= 1.5 * usual) {
        const latestReviews = newest(myReviews.filter((r) => inWin(r.submittedAt)), (r) => r.submittedAt, 10);
        const usualRounded = Math.round(usual);
        out.candidates.push({
          ruleKey: "review_load",
          dedupeKey: `review_load:${monthKey(now, hours)}`,
          occurredAt: now,
          evidence: {
            items: latestReviews.map((r) => ({ label: `${r.repo}#${r.prNumber}: ${clip(r.prTitle ?? `#${r.prNumber}`)}`, url: prUrl(r.repo, r.prNumber), at: r.submittedAt })),
            facts: { pullRequestsReviewed: current, theirUsualPerPeriod: usualRounded, periodDays: Math.round(days) },
          },
          draftText: `Reviewed ${current} pull requests in the last ${Math.round(days)} days, above their own usual of about ${usualRounded} for a period this long.`,
          aiFacts: { rule: "review_load", pullRequestsReviewed: current, theirUsualPerPeriod: usualRounded, periodDays: Math.round(days) },
        });
      }
    }
  }

  // ---- unblocking someone: an approval that was the first review on a pull request that had waited two days or more
  if (want("unblocked_someone") && ds.reviewsSince !== null) {
    const allReviews = ds.reviews ?? [];
    const prOf = new Map(ds.prs.map((p) => [`${p.repo}#${p.number}`, p]));
    const made: Candidate[] = [];
    const seen = new Set<string>();
    for (const r of myReviews) {
      const key = `${r.repo}#${r.prNumber}`;
      if (seen.has(key) || r.state !== "approved" || !inWin(r.submittedAt) || r.prOpenedAt === undefined) continue;
      const waitedMs = r.submittedAt - r.prOpenedAt;
      if (waitedMs < 2 * DAY) continue;
      const earlier = allReviews.some((x) => x.repo === r.repo && x.prNumber === r.prNumber && x.submittedAt < r.submittedAt);
      const pr = prOf.get(key);
      if (earlier || (pr?.firstReviewAt !== undefined && pr.firstReviewAt < r.submittedAt - 60_000)) continue;
      seen.add(key);
      const waited = Math.floor(waitedMs / DAY);
      made.push({
        ruleKey: "unblocked_someone",
        dedupeKey: `unblocked_someone:${key}`,
        occurredAt: r.submittedAt,
        evidence: { items: [{ label: `${key}: ${clip(r.prTitle ?? `#${r.prNumber}`)}`, url: prUrl(r.repo, r.prNumber), at: r.submittedAt }], facts: { daysWaiting: waited, pullRequest: key } },
        draftText: `Picked up a pull request that had waited ${waited} days for a first review: "${clip(r.prTitle ?? `#${r.prNumber}`)}" (${key}), reviewed on ${dayLabel(r.submittedAt)}.`,
        aiFacts: { rule: "unblocked_someone", daysWaiting: waited, reviewedOn: dayLabel(r.submittedAt) },
      });
    }
    out.candidates.push(...newest(made, (c) => c.occurredAt));
  }

  return out;
}
