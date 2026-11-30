import { prUrl } from "@/lib/analytics/personWork";
import type { ProjectDef } from "@/lib/analytics/projects";
import { median, round } from "@/lib/analytics/stats";
import { DAY, type Dataset, type PrRec, type ReviewRec } from "@/lib/analytics/types";

// GitHub facts about one developer, beyond raw commit counts. Plain counts and medians, each with links to the pull
// requests behind it. Never a score, never compared with anyone else, never lines of code.

const HOUR = 3_600_000;
const MAX_EVIDENCE = 25;
const KINDS = ["feature", "fix", "refactor", "test", "docs", "chore", "other"] as const;
const SIZES = ["small", "medium", "large", "bulk"] as const;
type Kind = (typeof KINDS)[number];
type Size = (typeof SIZES)[number];

export type PrLink = { repo: string; number: number; title: string; url: string };
export type DevSignals = {
  periodDays: number;
  from: number;
  to: number;
  hasGitHubData: boolean; // false = no commits, pull requests or reviews on record for this person at all
  // null = reviews have not been synced yet, so reviewsGiven and responsiveness are unknown (null), never 0.
  // A time after `from` = reviews were read only from then, so the review facts cover part of the period.
  reviewsReadFrom: number | null;
  prsMerged: {
    total: number; // their own pull requests merged in the period (release steps between branches are counted under releases)
    byKind: Record<Kind, number>;
    bySize: Record<Size, number>; // from files touched and described changes; "bulk" = over 100 files (imports, renames, generated)
    evidence: (PrLink & { kind: Kind; size: Size; mergedAt: number })[];
  };
  reviewsGiven: {
    reviews: number; // reviews submitted on other people's pull requests
    prsReviewed: number;
    approvals: number;
    changesRequested: number;
    comments: number;
    authorsHelped: number; // different people whose pull requests they reviewed
    repositories: number;
    crossTeamReviews: number | null; // reviews in repositories outside their own usual projects; null = they have no code of their own to compare with
    evidence: (PrLink & { state: ReviewRec["state"]; submittedAt: number; crossTeam: boolean | null })[];
  } | null;
  responsiveness: {
    medianHoursToFirstReview: number | null; // from a pull request being opened to their first review on it
    prsMeasured: number;
  } | null;
  ownPrs: {
    merged: number;
    firstPass: number; // reviewed and merged without any request for changes
    mergedWithoutReview: number;
    medianHoursToMerge: number | null; // opened to merged
    linkedToTask: number; // a ClickUp or Jira task id in the title or branch
    evidence: { firstPass: PrLink[]; linkedToTask: PrLink[] };
  };
  releases: {
    promotionMerges: number; // pull requests that move one long-lived branch into another (develop -> staging -> main)
    reverts: number; // pull requests or direct commits that undo an earlier change
    hotfixes: number; // pull requests or direct commits named as a hotfix
    evidence: { kind: "promotion" | "revert" | "hotfix"; title: string; url: string; at: number }[];
  };
};

const link = (p: { repo: string; number: number; title: string }): PrLink => ({ repo: p.repo, number: p.number, title: p.title, url: prUrl(p.repo, p.number) });
const commitUrl = (repo: string, sha: string) => `https://github.com/${repo}/commit/${sha}`;
const kindOf = (k: PrRec["kind"]): Kind => ((KINDS as readonly string[]).includes(k) ? (k as Kind) : "other");
const zeros = <K extends string>(keys: readonly K[]) => Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;
const med = (n: number[]) => {
  const m = median(n);
  return m === null ? null : round(m);
};
const HOTFIX = /hotfix/i;

export function devSignals(ds: Dataset, personId: string, now: number, days: number, projects: ProjectDef[] = []): DevSignals {
  const from = days > 0 ? now - days * DAY : 0;
  const to = now;
  const inWin = (t: number | undefined) => t !== undefined && t >= from && t < to;
  const newest = <T>(xs: T[], at: (x: T) => number) => [...xs].sort((a, b) => at(b) - at(a)).slice(0, MAX_EVIDENCE);

  const myPrs = ds.prs.filter((p) => p.personId === personId);
  const myCommits = ds.commits.filter((c) => c.personId === personId);
  const myReviews = (ds.reviews ?? []).filter((r) => r.personId === personId);

  // ---- own pull requests merged
  const mergedAll = myPrs.filter((p) => p.state === "merged" && inWin(p.mergedAt));
  const merged = mergedAll.filter((p) => !p.promotion);
  const byKind = zeros(KINDS);
  const bySize = zeros(SIZES);
  for (const p of merged) {
    byKind[kindOf(p.kind)]++;
    bySize[p.scope]++;
  }
  const firstPass = merged.filter((p) => p.reviewed && p.reviewRounds === 0);
  const linked = merged.filter((p) => !!p.taskRef);

  // ---- reviews given on other people's pull requests
  const given = myReviews.filter((r) => !r.ownPr && inWin(r.submittedAt));
  const projectOf = new Map<string, string>();
  for (const d of projects) for (const r of d.repos) projectOf.set(r.repo.toLowerCase(), d.id);
  // their usual places: repositories (and the projects holding them) they wrote code in, up to the end of the period
  const ownRepos = new Set([...myCommits.filter((c) => c.at < to).map((c) => c.repo), ...myPrs.filter((p) => p.openedAt < to).map((p) => p.repo)].map((r) => r.toLowerCase()));
  const ownProjects = new Set([...ownRepos].map((r) => projectOf.get(r)).filter((x): x is string => !!x));
  const crossTeam = (repo: string): boolean | null => {
    if (!ownRepos.size) return null;
    const r = repo.toLowerCase();
    const proj = projectOf.get(r);
    return proj ? !ownProjects.has(proj) : !ownRepos.has(r);
  };
  const prKey = (r: { repo: string; prNumber: number }) => `${r.repo}#${r.prNumber}`;

  // ---- responsiveness: their first review on each pull request, if that first review falls in the period
  const firstOn = new Map<string, ReviewRec>();
  for (const r of myReviews.filter((x) => !x.ownPr)) {
    const k = prKey(r);
    const cur = firstOn.get(k);
    if (!cur || r.submittedAt < cur.submittedAt) firstOn.set(k, r);
  }
  const waits = [...firstOn.values()].filter((r) => inWin(r.submittedAt) && r.prOpenedAt !== undefined && r.submittedAt >= r.prOpenedAt).map((r) => (r.submittedAt - r.prOpenedAt!) / HOUR);

  // ---- releases, reverts, hotfixes
  const direct = myCommits.filter((c) => c.prNumber === undefined && inWin(c.at));
  const promotions = mergedAll.filter((p) => p.promotion);
  const revertPrs = merged.filter((p) => p.kind === "revert");
  const revertCommits = direct.filter((c) => c.kind === "revert");
  const hotfixPrs = merged.filter((p) => HOTFIX.test(p.title) || HOTFIX.test(p.headBranch ?? ""));
  const hotfixCommits = direct.filter((c) => HOTFIX.test(c.message));
  const releaseEvidence = [
    ...promotions.map((p) => ({ kind: "promotion" as const, title: p.title, url: prUrl(p.repo, p.number), at: p.mergedAt! })),
    ...revertPrs.map((p) => ({ kind: "revert" as const, title: p.title, url: prUrl(p.repo, p.number), at: p.mergedAt! })),
    ...revertCommits.map((c) => ({ kind: "revert" as const, title: c.message, url: commitUrl(c.repo, c.sha), at: c.at })),
    ...hotfixPrs.map((p) => ({ kind: "hotfix" as const, title: p.title, url: prUrl(p.repo, p.number), at: p.mergedAt! })),
    ...hotfixCommits.map((c) => ({ kind: "hotfix" as const, title: c.message, url: commitUrl(c.repo, c.sha), at: c.at })),
  ];

  const titleOf = (r: ReviewRec) => r.prTitle ?? `#${r.prNumber}`;
  const reviewsKnown = ds.reviewsSince !== null;
  return {
    periodDays: days,
    from,
    to,
    hasGitHubData: myPrs.length + myCommits.length + myReviews.length > 0,
    reviewsReadFrom: ds.reviewsSince === null ? null : Math.max(from, ds.reviewsSince ?? 0),
    prsMerged: {
      total: merged.length,
      byKind,
      bySize,
      evidence: newest(merged, (p) => p.mergedAt!).map((p) => ({ ...link(p), kind: kindOf(p.kind), size: p.scope, mergedAt: p.mergedAt! })),
    },
    reviewsGiven: !reviewsKnown ? null : {
      reviews: given.length,
      prsReviewed: new Set(given.map(prKey)).size,
      approvals: given.filter((r) => r.state === "approved").length,
      changesRequested: given.filter((r) => r.state === "changes_requested").length,
      comments: given.filter((r) => r.state === "commented").length,
      authorsHelped: new Set(given.map((r) => r.prAuthorId).filter(Boolean)).size,
      repositories: new Set(given.map((r) => r.repo.toLowerCase())).size,
      crossTeamReviews: ownRepos.size ? given.filter((r) => crossTeam(r.repo)).length : null,
      evidence: newest(given, (r) => r.submittedAt).map((r) => ({ ...link({ repo: r.repo, number: r.prNumber, title: titleOf(r) }), state: r.state, submittedAt: r.submittedAt, crossTeam: crossTeam(r.repo) })),
    },
    responsiveness: reviewsKnown ? { medianHoursToFirstReview: med(waits), prsMeasured: waits.length } : null,
    ownPrs: {
      merged: merged.length,
      firstPass: firstPass.length,
      mergedWithoutReview: merged.filter((p) => !p.reviewed).length,
      medianHoursToMerge: med(merged.map((p) => Math.max(0, (p.mergedAt! - p.openedAt) / HOUR))),
      linkedToTask: linked.length,
      evidence: { firstPass: newest(firstPass, (p) => p.mergedAt!).map(link), linkedToTask: newest(linked, (p) => p.mergedAt!).map(link) },
    },
    releases: {
      promotionMerges: promotions.length,
      reverts: revertPrs.length + revertCommits.length,
      hotfixes: hotfixPrs.length + hotfixCommits.length,
      evidence: newest(releaseEvidence, (e) => e.at),
    },
  };
}
