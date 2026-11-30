"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Heatmap, Kpi } from "@/components/MeCharts";
import type { PersonWork } from "@/lib/analytics/personWork";
import type { DevSignals, PrLink } from "@/modules/signals/dev";
import { api, useApi } from "./api";
import { PersonCode } from "./PersonCode";
import { PersonTasks } from "./PersonTasks";
import { PersonFactsBlock } from "./PersonFacts";
import { PersonRecognition } from "@/components/recognition/PersonRecognition";
import { MyHomeBlock } from "@/components/recognition/HomeBlocks";
import { MyPageLink, useMyPersonId } from "./PeopleScreen";
import { PeriodPicker, periodQuery, periodText, type Period } from "./PeriodPicker";
import { LEVEL_LABEL, ROLE_LABEL, type Level, type Role } from "@/lib/analytics/types";
import { Avatar, Btn, dateText, ErrorBox, PageHeader, pctText, Section, SplitBar, TableSkeleton, Notes, type Note } from "./ui";

type Work = { commits: number; merges: number; prsMerged: number; prsOpen: number };
type Detail = {
  card: {
    person: { id: string; name: string; level: Level; role?: Role | string; startDate: number };
    usesCode: boolean;
    notes: Note[];
    completedDelta: number;
    profile: { weeksOfHistory: number; samples: number; confidence: string };
    metrics: { current: { completed: number; importedDone: number; assigned: number; openNow: number; overdueOpen: number; onTimeRate: number | null; reworkRate: number | null; cycleDaysMedian: number | null; prCycleHoursMedian: number | null }; previous: { completed: number } };
  };
  range: number;
  forecast: { openTasks: number; forecast: { p50: number; p80: number; confidence: string } | null; capacity: { low: number; likely: number; high: number; confidence: string } | null } | null; // null capacity: too little history
  breakdown: {
    projects: { projectId: string; name: string; work: Work; tasksDone: number; tasksOpen: number; byLayer: Record<string, Work>; byPart: Record<string, Work> }[];
    layers: Record<string, Work>;
    notInAnyProject: Work;
  };
  activity: { date: string; commits: number; completed: number }[];
  work: PersonWork;
  devSignals?: DevSignals;
};
type InsightOut = { insight: { headline: string; doingWell: string[]; risks: string[]; actions: string[] }; source: "ai" | "rules"; engine?: string };
type Templates = { templates: { key: string; label: string; sections: string[] }[] };

// Shown one after another while the summary is being written, so the wait says what is actually happening.
const WORKING_ON_IT = [
  "Fetching GitHub commits and pull requests…",
  "Checking the task tool (ClickUp / Jira) for assigned and finished work…",
  "Counting tasks that were finished on time…",
  "Looking at open work and anything past its due date…",
  "Comparing this period with the one before…",
  "Reading how pull requests moved through review…",
  "Checking which numbers can be trusted and which are missing…",
  "Putting the facts into plain words…",
  "Double-checking every figure against the data…",
];

// Without a role template the page keeps its usual order. "facts" (the role template's numbers, each with its evidence) follows the summary.
const DEFAULT_SECTIONS = ["summary", "facts", "activity", "tasks", "code", "projects", "recognition"];

export function PersonScreen() {
  const { id } = useParams<{ id: string }>();
  const [period, setPeriod] = useState<Period>(null);
  const { data, error, loading, reload } = useApi<Detail>(`/api/cxo/people/${id}?${periodQuery(period)}`);
  const templates = useApi<Templates>("/api/cxo/role-templates");
  const myId = useMyPersonId();
  const [now] = useState(() => Date.now()); // read once: render must not depend on the clock
  const [insight, setInsight] = useState<InsightOut | null>(null);
  const [writing, setWriting] = useState(false);
  const [insightError, setInsightError] = useState<string | null>(null);
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (!writing) return;
    const t = setInterval(() => setStep((n) => Math.min(n + 1, WORKING_ON_IT.length - 1)), 1800);
    return () => clearInterval(t);
  }, [writing]);

  async function writeSummary() {
    setWriting(true);
    setStep(0);
    setInsightError(null);
    try {
      setInsight(await api<InsightOut>(`/api/cxo/people/${id}/insight?${periodQuery(period)}`, { method: "POST", body: {} }));
    } catch (e) {
      setInsightError((e as Error).message);
    } finally {
      setWriting(false);
    }
  }

  // 12 weeks of days, oldest first, so the heatmap lines up with weekdays
  const heat = useMemo(() => {
    const byDate = new Map((data?.activity ?? []).map((a) => [a.date, a.commits + a.completed]));
    return Array.from({ length: 84 }, (_, i) => {
      const date = new Date(now - (83 - i) * 86_400_000).toISOString().slice(0, 10);
      return { date, count: byDate.get(date) ?? 0 };
    });
  }, [data, now]);

  const roleKey = data?.card.person.role ?? null;
  const template = roleKey ? templates.data?.templates.find((t) => t.key === roleKey) : undefined;
  const roleText = roleKey ? (template?.label ?? ROLE_LABEL[roleKey as Role] ?? roleKey) : "No role set";

  const header = (
    <PageHeader
      title={data?.card.person.name ?? "Person"}
      sub={data ? <><Link href="/people" className="underline underline-offset-2">People</Link> · {roleText} · {LEVEL_LABEL[data.card.person.level]} · first interaction {new Date(data.card.person.startDate).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}</> : undefined}
      right={<>{myId && myId !== id && <MyPageLink personId={myId} />}<PeriodPicker value={period} onChange={setPeriod} /></>}
    />
  );
  if (error && !data) return <>{header}<ErrorBox message={error} onRetry={reload} /></>;
  if (!data) return <>{header}<TableSkeleton rows={6} /></>;

  const { card, forecast, breakdown, work, devSignals } = data;
  const m = card.metrics.current;
  const layerParts = Object.entries(breakdown.layers).map(([key, w]) => ({ key, value: w.commits }));
  const range = period ? periodText(period) : "everything on record";
  // the role template decides which sections show and in what order; "summary" always leads with the stat cards
  const order = template ? ["summary", "facts", ...template.sections.filter((s) => s !== "summary")] : DEFAULT_SECTIONS;
  const showCode = template ? template.sections.includes("code") : true;

  const sections: Record<string, ReactNode> = {
    summary: (
      <>
        {/* No status band, coloured ring or verdict about the person: just who they are and the plain facts below. */}
        <div className="glass mb-5 flex flex-wrap items-center gap-5 p-4 sm:p-5">
          <Avatar name={card.person.name} size={62} />
          <div className="min-w-0 flex-1">
            <p className="text-sm text-[var(--muted)]">
              {template ? `${template.label}: ` : ""}{showCode && card.usesCode ? "followed through tasks and GitHub work." : "followed through tasks."} {card.profile.weeksOfHistory} weeks since the first interaction.
            </p>
            {card.notes.length > 0 ? <div className="mt-3"><Notes notes={card.notes} /></div> : <p className="mt-2 text-sm text-[var(--muted)]">Nothing stands out right now.</p>}
          </div>
          <button onClick={writeSummary} disabled={writing} className={`${Btn.primary} self-start`} style={Btn.primaryStyle}>{writing ? "Writing…" : insight ? "Write it again" : "✦ AI summary"}</button>
        </div>

        {(writing || insight || insightError) && (
          <Section title="AI summary" className="mb-5" hint={insight && !writing ? (insight.source === "ai" ? `written by ${insight.engine ?? "AI"}` : "fixed rules") : undefined}>
            {insightError && !writing && <ErrorBox message={insightError} />}
            {writing && (
              <div className="flex items-center gap-3 text-sm text-[var(--muted)]" role="status" aria-live="polite">
                <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full" style={{ background: "var(--violet)" }} aria-hidden />
                <span key={step}>{WORKING_ON_IT[step]}</span>
              </div>
            )}
            {insight && !writing && (
              <div className="space-y-4 text-sm">
                <p className="text-base font-light leading-snug">{insight.insight.headline}</p>
                <div className="grid gap-5 md:grid-cols-3">
                  {[["What they did", insight.insight.doingWell, "var(--teal)"], ["Worth a look", insight.insight.risks, "var(--amber)"], ["Questions to ask", insight.insight.actions, "var(--violet)"]].map(([title, items, color]) => (items as string[]).length > 0 && (
                    <div key={title as string}>
                      <p className="mb-1.5 text-[11px] uppercase tracking-widest text-[var(--muted)]">{title as string}</p>
                      <ul className="space-y-1.5">{(items as string[]).map((t, i) => <li key={i} className="flex gap-2.5"><span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: color as string }} />{t}</li>)}</ul>
                    </div>
                  ))}
                </div>
                <p className="text-[11px] text-[var(--muted)]">{insight.source === "ai" ? "Every number was checked against the data." : "Built from the numbers by fixed rules (the AI was unavailable or gave an unverifiable answer)."}</p>
              </div>
            )}
          </Section>
        )}

        {/* The same totals the task tool shows. Nothing is hidden; the notes say which tasks the pace and on-time figures leave out. */}
        <div className={`grid grid-cols-2 gap-3 sm:gap-4 ${showCode ? "lg:grid-cols-6" : "lg:grid-cols-4"}`}>
          <Kpi icon="tasks" label="Tasks assigned" value={work.tasks.total} accent="#6fb7ff" sub={`in ${work.tasks.byProject.length} project${work.tasks.byProject.length === 1 ? "" : "s"}${work.tasks.subtasks ? ` · includes ${work.tasks.subtasks} subtasks` : ""} · ${range}`} hint="Every task assigned to this person, finished in the period or still open: the same count as the task tool." />
          <Kpi icon="done" label="Finished" value={work.tasks.finished} accent="var(--teal)" sub={work.tasks.notCounted ? `${work.tasks.notCounted} from a bulk import are left out of pace and on-time` : undefined} hint="Every task this person finished in the period. Tasks closed in a bulk import have no real dates, so they are left out of the pace and on-time figures." />
          <Kpi icon="open" label="Open now" value={work.tasks.open} accent="var(--amber)" sub={`${work.tasks.overdue} overdue`} />
          <Kpi icon="target" label="Finished on time" value={m.onTimeRate === null ? null : Math.round(m.onTimeRate * 100)} suffix="%" accent="var(--violet)" sub="of tasks that had a due date" />
          {showCode && <Kpi icon="commit" label="Commits" value={work.code.commits} accent="var(--violet)" sub={work.code.mergeCommits ? `${work.code.mergeCommits} only merge branches` : "on GitHub, merge commits not counted"} />}
          {showCode && <Kpi icon="pr" label="Pull requests merged" value={work.code.prsMerged} accent="var(--amber)" sub={`${work.code.prsOpen} open now`} />}
        </div>

        <Section title="Open work and forecast" className="mt-5">
          {forecast && forecast.openTasks > 0 ? (
            <div className="space-y-3 text-sm">
              <p>{forecast.openTasks} tasks open.{forecast.forecast ? <> At their usual pace they are most likely done by <b>{dateText(forecast.forecast.p50)}</b>, and almost certainly by <b>{dateText(forecast.forecast.p80)}</b>.</> : null}</p>
              {forecast.capacity && <p className="text-[var(--muted)]">Next two weeks they can take on about <b className="text-[var(--fg)]">{Math.round(forecast.capacity.low)}–{Math.round(forecast.capacity.high)}</b> more tasks (most likely {Math.round(forecast.capacity.likely)}).</p>}
              {!forecast.capacity && <p className="rounded-xl bg-[rgb(var(--tint)/0.06)] px-3 py-2 text-xs text-[var(--muted)]">Not enough history to forecast yet: fewer than 5 finished tasks in the last 12 weeks. DigiOrbit only forecasts from a person&apos;s own work, never from their designation.</p>}
              {forecast.capacity?.confidence === "low" && <p className="rounded-xl bg-[rgb(var(--tint)/0.06)] px-3 py-2 text-xs text-[var(--muted)]">Based on only a few weeks of their own work, so treat these dates as rough.</p>}
            </div>
          ) : <p className="text-sm text-[var(--muted)]">Nothing open right now{forecast?.capacity ? `. Capacity for the next two weeks: about ${Math.round(forecast.capacity.low)}–${Math.round(forecast.capacity.high)} tasks.` : "."}</p>}
          <p className="mt-3 text-xs text-[var(--muted)]">The open tasks are listed in the Tasks section.{m.reworkRate === null ? " Reopen counts are not available from ClickUp." : ` ${pctText(m.reworkRate)} of finished tasks were reopened.`}</p>
        </Section>
      </>
    ),
    facts: <PersonFactsBlock personId={id} query={periodQuery(period)} now={now} />,
    recognition: <PersonRecognition personId={id} />,
    activity: (
      <Section title="Activity" hint="commits + tasks finished, last 12 weeks">
        <Heatmap days={heat} />
      </Section>
    ),
    tasks: <PersonTasks tasks={work.tasks} rangeText={range} />,
    code: showCode && (
      <div className="space-y-5">
        {layerParts.length > 0 && (
          <Section title="Frontend and backend" hint={`commits by layer, across all projects · ${range}`}>
            <SplitBar parts={layerParts} />
          </Section>
        )}
        {devSignals && <CodeHabits s={devSignals} rangeText={range} />}
        <PersonCode code={work.code} rangeText={range} />
      </div>
    ),
    projects: (breakdown.projects.length > 0 || breakdown.notInAnyProject.commits > 0) && (
      <Section title="Projects" hint={range}>
        <div className="space-y-6">
          {breakdown.projects.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-sm">
                <thead className="text-left text-[10px] uppercase tracking-widest text-[var(--muted)]"><tr><th className="pb-2 font-normal">Project</th><th className="pb-2 font-normal">Split</th><th className="pb-2 text-right font-normal">Commits</th><th className="pb-2 text-right font-normal">PRs merged</th><th className="pb-2 text-right font-normal">PRs open</th><th className="pb-2 text-right font-normal">Tasks</th></tr></thead>
                <tbody>
                  {breakdown.projects.map((p) => (
                    <tr key={p.projectId} className="border-t border-[var(--glass-border)] align-middle">
                      <td className="py-2.5 pr-3"><Link href={`/projects/${p.projectId}`} className="hover:underline">{p.name}</Link></td>
                      <td className="w-1/3 py-2.5 pr-4"><SplitBar parts={Object.entries(p.byLayer).map(([key, w]) => ({ key, value: w.commits }))} legend={false} height={8} />
                        <p className="mt-1 text-[10px] text-[var(--muted)]">{Object.entries(p.byLayer).map(([k, w]) => `${k} ${w.commits}`).join(" · ")}{Object.keys(p.byPart).filter((k) => k !== "(no part)").length ? ` | ${Object.entries(p.byPart).filter(([k]) => k !== "(no part)").map(([k, w]) => `${k} ${w.commits}`).join(" · ")}` : ""}</p></td>
                      <td className="py-2.5 text-right tabular-nums">{p.work.commits}</td>
                      <td className="py-2.5 text-right tabular-nums">{p.work.prsMerged}</td>
                      <td className="py-2.5 text-right tabular-nums">{p.work.prsOpen}</td>
                      <td className="py-2.5 text-right tabular-nums">{p.tasksDone + p.tasksOpen}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {breakdown.notInAnyProject.commits > 0 && <p className="text-xs text-[var(--muted)]">{breakdown.notInAnyProject.commits} commits are in repositories that are not part of any project. <Link href="/projects" className="underline underline-offset-2">Group them</Link></p>}
        </div>
      </Section>
    ),
  };

  return (
    <>
      {header}
      {myId === id && <MyHomeBlock />}
      {order.map((key, i) => sections[key] ? <div key={key} className={i === 0 ? "" : "mt-5"}>{sections[key]}</div> : null)}
      {loading && <p className="mt-4 text-xs text-[var(--muted)]">Refreshing…</p>}
    </>
  );
}

// ---- How they work on code: plain facts from GitHub, each with how it is counted and links to the evidence. ----
// Counts and medians of this one person's own work. Nothing here is compared with anyone else.

const hoursText = (h: number | null) => (h === null ? "–" : h < 48 ? `${h < 10 ? h.toFixed(1).replace(/\.0$/, "") : Math.round(h)} h` : `${(h / 24).toFixed(1).replace(/\.0$/, "")} days`);
const KIND_LABEL: Record<string, string> = { feature: "feature", fix: "fix", refactor: "refactor", test: "test", docs: "docs", chore: "chore", other: "other" };
const SIZE_LABEL: Record<string, string> = { small: "small", medium: "medium", large: "large", bulk: "bulk (over 100 files)" };
const STATE_LABEL: Record<string, string> = { approved: "approved", changes_requested: "asked for changes", commented: "commented", dismissed: "dismissed" };
const RELEASE_LABEL: Record<string, string> = { promotion: "release merge", revert: "revert", hotfix: "hotfix" };

function HowCounted({ children }: { children: ReactNode }) {
  return (
    <details className="mt-1.5 text-[11px] text-[var(--muted)]">
      <summary className="cursor-pointer select-none underline decoration-dotted underline-offset-2">How counted</summary>
      <p className="mt-1 leading-relaxed">{children}</p>
    </details>
  );
}

function Fact({ label, value, sub, how }: { label: string; value: ReactNode; sub?: ReactNode; how: ReactNode }) {
  return (
    <div className="rounded-xl bg-[rgb(var(--tint)/0.05)] p-3">
      <dt className="text-[10px] uppercase tracking-widest text-[var(--muted)]">{label}</dt>
      <dd className="mt-1 text-2xl font-light tabular-nums">{value}</dd>
      {sub && <p className="mt-0.5 text-[11px] text-[var(--muted)]">{sub}</p>}
      <HowCounted>{how}</HowCounted>
    </div>
  );
}

const Ext = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noreferrer" title="Open on GitHub" className="hover:underline">{children} <span aria-hidden className="text-[var(--muted)]">↗</span></a>
);

function Evidence({ label, items }: { label: string; items: { key: string; url: string; title: ReactNode; meta?: ReactNode }[] }) {
  if (!items.length) return null;
  return (
    <details className="mt-3 text-sm">
      <summary className="cursor-pointer select-none text-xs text-[var(--muted)] underline underline-offset-2">{label} ({items.length}{items.length >= 25 ? ", newest" : ""})</summary>
      <ul className="mt-2 space-y-1.5">
        {items.map((it) => (
          <li key={it.key} className="flex flex-wrap items-baseline gap-x-2">
            <Ext href={it.url}>{it.title}</Ext>
            {it.meta && <span className="text-[11px] text-[var(--muted)]">{it.meta}</span>}
          </li>
        ))}
      </ul>
    </details>
  );
}

const prItem = (p: PrLink, meta?: ReactNode) => ({ key: `${p.repo}#${p.number}`, url: p.url, title: <>{p.title} <span className="text-[var(--muted)]">{p.repo}#{p.number}</span></>, meta });
const breakdownText = (rec: Record<string, number>, labels: Record<string, string>) => Object.entries(rec).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${labels[k] ?? k}`).join(" · ");

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h3 className="mb-2 text-xs font-medium text-[var(--fg)]">{title}</h3>
      {children}
    </div>
  );
}

function CodeHabits({ s, rangeText }: { s: DevSignals; rangeText: string }) {
  if (!s.hasGitHubData) {
    return (
      <Section title="How they work on code" hint={rangeText}>
        <p className="text-sm text-[var(--muted)]">No commits, pull requests or reviews on record for this person. If they do work on code, their GitHub account may not be linked yet (People screen).</p>
      </Section>
    );
  }
  const r = s.reviewsGiven;
  const o = s.ownPrs;
  return (
    <Section title="How they work on code" hint={`${rangeText} · facts from GitHub, with links`}>
      <div className="space-y-6">
        <Group title="What they merged">
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Fact label="Pull requests merged" value={s.prsMerged.total} sub={breakdownText(s.prsMerged.byKind, KIND_LABEL) || "none in the period"} how="Their own pull requests that merged in the period. The kind is read from the title, then the labels, then the branch name. Release steps between long-lived branches are counted under Releases instead." />
            <Fact label="By size" value={s.prsMerged.total} sub={breakdownText(s.prsMerged.bySize, SIZE_LABEL) || "none in the period"} how="Size comes from the files touched, the changes listed in the description and the number of commits. Over 100 files (usually imports, renames or generated files) is kept apart as bulk. Lines of code are never used." />
            <Fact label="Linked to a task" value={o.linkedToTask} sub={`of ${o.merged} merged`} how="Their own merged pull requests with a ClickUp or Jira task id in the title or branch name." />
          </dl>
          <Evidence label="Show the pull requests" items={s.prsMerged.evidence.map((p) => prItem(p, `${KIND_LABEL[p.kind] ?? p.kind} · ${SIZE_LABEL[p.size] ?? p.size} · merged ${dateText(p.mergedAt)}`))} />
          <Evidence label="Show the ones linked to a task" items={o.evidence.linkedToTask.map((p) => prItem(p))} />
        </Group>

        <Group title="Reviews they gave">
          {!r || !s.responsiveness ? (
            <p className="text-sm text-[var(--muted)]">Reviews not synced yet. They are read on the next GitHub sync.</p>
          ) : (
          <>
          {s.reviewsReadFrom !== null && s.reviewsReadFrom > s.from && <p className="mb-2 text-sm text-[var(--muted)]">Reviews were read from {dateText(s.reviewsReadFrom)} only, so these cover part of the period.</p>}
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Fact label="Reviews given" value={r.reviews} sub={`on ${r.prsReviewed} pull request${r.prsReviewed === 1 ? "" : "s"}`} how="Reviews they submitted on other people's pull requests. Reviews of their own pull requests, bot reviews and unsent drafts are left out." />
            <Fact label="What the reviews said" value={r.approvals + r.changesRequested + r.comments} sub={`${r.approvals} approved · ${r.changesRequested} asked for changes · ${r.comments} commented`} how="The state each review was submitted with on GitHub." />
            <Fact label="Authors helped" value={r.authorsHelped} sub={`in ${r.repositories} repositor${r.repositories === 1 ? "y" : "ies"}`} how="How many different people's pull requests they reviewed, including authors not yet matched to anyone in DigiOrbit, and in how many repositories." />
            <Fact label="Cross-team reviews" value={r.crossTeamReviews ?? "–"} sub={r.crossTeamReviews === null ? "no code of their own to compare with" : "outside their usual projects"} how="Reviews in repositories outside the projects where they write code themselves. Without projects set up, repositories are compared instead." />
            <Fact label="Time to first review" value={hoursText(s.responsiveness.medianHoursToFirstReview)} sub={s.responsiveness.prsMeasured ? `median over ${s.responsiveness.prsMeasured} pull request${s.responsiveness.prsMeasured === 1 ? "" : "s"}` : "nothing to measure yet"} how="From a pull request being opened to their first review on it, as the middle value over the pull requests they reviewed." />
          </dl>
          <Evidence label="Show the reviews" items={r.evidence.map((e) => ({ ...prItem(e, `${STATE_LABEL[e.state] ?? e.state} · ${dateText(e.submittedAt)}${e.crossTeam ? " · outside their usual projects" : ""}`), key: `${e.repo}#${e.number}@${e.submittedAt}` }))} />
          </>
          )}
        </Group>

        <Group title="Their own pull requests">
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Fact label="Merged first time" value={o.firstPass} sub={`of ${o.merged} merged`} how="Their own pull requests that were reviewed and merged without anyone asking for changes." />
            <Fact label="Merged without review" value={o.mergedWithoutReview} sub={`of ${o.merged} merged`} how="Their own pull requests that merged with no review on record. Some teams merge small changes this way on purpose." />
            <Fact label="Time to merge" value={hoursText(o.medianHoursToMerge)} sub="median, opened to merged" how="For their own merged pull requests, the middle value of the time from opened to merged." />
          </dl>
          <Evidence label="Show the ones merged first time" items={o.evidence.firstPass.map((p) => prItem(p))} />
        </Group>

        <Group title="Releases and fixes">
          <dl className="grid grid-cols-3 gap-3">
            <Fact label="Release merges" value={s.releases.promotionMerges} how="Pull requests that move one long-lived branch into another (for example develop to staging to main). They carry other people's work too, so they are not counted as features." />
            <Fact label="Reverts" value={s.releases.reverts} how="Pull requests or direct commits that undo an earlier change." />
            <Fact label="Hotfixes" value={s.releases.hotfixes} how="Pull requests or direct commits named as a hotfix." />
          </dl>
          <Evidence label="Show them" items={s.releases.evidence.map((e) => ({ key: `${e.kind}:${e.url}`, url: e.url, title: e.title, meta: `${RELEASE_LABEL[e.kind] ?? e.kind} · ${dateText(e.at)}` }))} />
        </Group>
      </div>
      <p className="mt-4 text-[11px] leading-relaxed text-[var(--muted)]">These are facts about this person&apos;s own work in the period, each with links to what is behind it. Lists show the newest 25 at most. Lines of code are never counted.</p>
    </Section>
  );
}
