"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { LEVEL_LABEL, ROLE_LABEL, type Level, type Role } from "@/lib/analytics/types";
import {
  ago,
  Avatar,
  Banner,
  Button,
  Card,
  ColumnChart,
  dateText,
  EmptyState,
  ErrorBox,
  fmt,
  groupFacts,
  Kpi,
  KpiGrid,
  PageHeader,
  PeriodControl,
  periodQuery,
  periodText,
  PersonRow,
  pctText,
  Select,
  SegmentedControl,
  Skeleton,
  Sparkline,
  syncLabel,
  Table,
  NameCell,
  Tile,
  useMe,
  usePeriod,
  useSync,
  type BannerItem,
  type Column,
  type Note,
} from "@/components/ui";
import { api, useApi } from "./api";
import { ManagerHomeBlock } from "@/components/recognition/HomeBlocks";

type CardRow = {
  person: { id: string; name: string; level: Level; role?: Role };
  usesCode: boolean;
  notes: Note[];
  completedDelta: number;
  weekly: number[];
  metrics: { current: { completed: number; assigned: number; openNow: number; overdueOpen: number; onTimeRate: number | null; commits: number; mergeCommits: number; prsMerged: number; prsOpenNow: number }; previous: { completed: number } };
};
type Integration = { id: string; provider: string; label: string; status: string; lastSyncAt: number | null; lastError: string | null; partialNote: string | null };
type Overview = {
  days: number;
  hasData: boolean;
  totals: { people: number; assigned: number; completed: number; completedPrev: number; openNow: number; overdueOpen: number; onTimeRate: number | null; commits: number; mergeCommits: number; prsMerged: number; prsOpenNow: number };
  pulse: { active7d: number; withOverdue: number; withOpenPrs: number };
  quality: { importedTasks: number; importDays: string[] };
  cards: CardRow[];
  risks: { personId: string; name: string; kind: string; message: string }[];
  weekly: { weekStart: number; completed: number; commits: number }[];
  integrations: Integration[];
  unlinked: { id: string; externalId: string; commits: number; prs: number }[];
};

const WORTH_A_LOOK_MAX = 8;

// The combined data notes: failed or partial syncs, bulk-import exclusions, unmatched accounts. One banner, one action.
export function overviewNotes(d: Pick<Overview, "integrations" | "quality" | "unlinked">): { items: BannerItem[]; action: { label: string; href: string } | null } {
  const items: BannerItem[] = [];
  const failing = d.integrations.filter((i) => i.status === "error");
  const partial = d.integrations.filter((i) => i.status === "partial");
  const unmatched = d.unlinked.filter((u) => u.commits + u.prs > 0).length;
  for (const i of failing) items.push({ key: `fail:${i.id}`, tone: "critical", text: <><b className="font-medium">{i.label}</b> could not sync{i.lastError ? `: ${i.lastError}` : ""}</> });
  for (const i of partial) items.push({ key: `partial:${i.id}`, tone: "attention", text: <><b className="font-medium">{i.label}</b> was only partly read, so counts may be incomplete{i.partialNote ? ` (${i.partialNote})` : ""}</> });
  if (d.quality.importedTasks > 0) items.push({ key: "import", tone: "info", text: <><b className="font-medium">{fmt(d.quality.importedTasks)} tasks</b> from bulk data import{d.quality.importDays.length ? ` on ${d.quality.importDays.join(", ")}` : ""} left out of delivery numbers</> });
  if (unmatched > 0) items.push({ key: "unmatched", tone: "attention", text: <><b className="font-medium">{unmatched} GitHub {unmatched === 1 ? "account" : "accounts"}</b> not matched to a person yet, so their commits are missing</> });
  const action = failing.length || partial.length ? { label: "See Integrations", href: "/integrations" } : unmatched ? { label: "Match people", href: "/people" } : null;
  return { items, action };
}

export function OverviewScreen() {
  const { me, seesTeam, canManage } = useMe();
  const blocked = !!me && !seesTeam;
  const [period, setPeriod] = usePeriod();
  const [role, setRole] = useState<Role | "">("");
  const { data, error, loading, reload } = useApi<Overview>(blocked ? null : `/api/cxo/overview?${periodQuery(period)}${role ? `&role=${role}` : ""}`);
  const sync = useSync(api, () => void reload());
  const [showAll, setShowAll] = useState(false);
  const [order, setOrder] = useState<"active" | "az">("active");

  const worth = useMemo(() => groupFacts((data?.risks ?? []).map((r) => ({ personId: r.personId, name: r.name, text: r.message.startsWith(`${r.name}: `) ? r.message.slice(r.name.length + 2) : r.message }))), [data]);

  const header = (
    <PageHeader
      title="Team overview"
      sub={role ? `${ROLE_LABEL[role]}s only. People are listed by activity, or A to Z.` : "What the team has been doing. People are listed by activity, or A to Z."}
      right={
        blocked ? undefined : (
          <>
            <Select
              label="Show people with this role"
              value={role}
              onChange={setRole}
              options={[{ value: "" as const, label: "Everyone" }, ...(Object.keys(ROLE_LABEL) as Role[]).map((r) => ({ value: r, label: `${ROLE_LABEL[r]}s` }))]}
            />
            <PeriodControl value={period} onChange={setPeriod} />
            {canManage && !!data?.integrations.length && (
              <Button variant="ghost" icon="refresh" loading={sync.busy} onClick={() => void sync.start("/api/cxo/sync")}>
                {syncLabel(sync.busy, sync.progress)}
              </Button>
            )}
          </>
        )
      }
    />
  );

  if (blocked) {
    return (
      <>
        {header}
        <EmptyState
          variant="no-access"
          body="Team pages are for managers, HR and leadership. Your own page shows exactly what your manager sees."
          action={me?.personId ? { label: "Open my page", href: `/people/${me.personId}` } : null}
        />
      </>
    );
  }
  if (error && !data) return <>{header}<ErrorBox message={error} onRetry={reload} /></>;
  if (!data) return <>{header}<div className="space-y-6"><Skeleton variant="kpi" rows={6} /><Skeleton variant="card" /></div></>;
  if (!data.integrations.length) {
    return (
      <>
        {header}
        <EmptyState
          variant="not-connected"
          title="Connect your tools to see your team"
          body={canManage ? "Connect ClickUp, GitHub or Jira once and this page fills in with tasks, commits and pull requests. You will not have to connect again." : "Ask your admin to connect ClickUp, GitHub or Jira. This page fills in once they do."}
          action={canManage ? { label: "Go to Integrations", href: "/integrations" } : null}
        />
      </>
    );
  }

  const t = data.totals;
  const when = periodText(period);
  const lastSync = Math.max(0, ...data.integrations.map((i) => i.lastSyncAt ?? 0));
  const notes = overviewNotes(data);
  const syncFailures = (sync.progress?.outcomes ?? []).filter((o) => !o.ok);
  const peopleWithPrs = data.cards.filter((c) => c.metrics.current.prsMerged > 0).length;
  const unmatched = data.unlinked.filter((u) => u.commits + u.prs > 0).length;

  // "Most active" counts what was done in the period: tasks finished + commits + pull requests merged. Ties keep A to Z.
  const byActivity = (cs: CardRow[]) => {
    const n = (c: CardRow) => c.metrics.current.completed + c.metrics.current.commits + c.metrics.current.prsMerged;
    return [...cs].sort((a, b) => n(b) - n(a) || a.person.name.localeCompare(b.person.name));
  };

  const columns: Column<CardRow>[] = [
    {
      key: "name",
      header: "Name",
      mobile: "title",
      sortValue: (c) => c.person.name,
      cell: (c) => <NameCell href={`/people/${c.person.id}`} name={c.person.name} sub={`${c.person.role ? ROLE_LABEL[c.person.role] : "No role set"} · ${LEVEL_LABEL[c.person.level]}`} avatar={<Avatar name={c.person.name} id={c.person.id} size={32} />} />,
    },
    {
      key: "notes",
      header: "What is going on",
      mobile: "subtitle",
      cell: (c) => {
        const list = c.notes.filter((n) => n.tone === "attention").slice(0, 2);
        return list.length ? <span className="block max-w-[320px] text-small text-fg-muted">{list.map((n) => <span key={n.key} className="block">{n.text}</span>)}</span> : <span className="text-small text-fg-muted">–</span>;
      },
    },
    { key: "done", header: "Finished", numeric: true, cell: (c) => fmt(c.metrics.current.completed) },
    { key: "ontime", header: "On time", numeric: true, cell: (c) => pctText(c.metrics.current.onTimeRate) },
    { key: "commits", header: "Commits", numeric: true, cell: (c) => fmt(c.metrics.current.commits) },
    { key: "prs", header: "PRs merged", numeric: true, cell: (c) => fmt(c.metrics.current.prsMerged) },
    { key: "weeks", header: "12 weeks", mobile: "hidden", hideBelow: "md", cell: (c) => <Sparkline values={c.weekly} color="var(--accent)" label={`${c.person.name}, weekly activity over 12 weeks`} /> },
  ];

  return (
    <>
      {header}
      <ManagerHomeBlock />
      <div className="space-y-6" aria-busy={loading || undefined}>
        {(sync.error || syncFailures.length > 0) && (
          <ErrorBox message={sync.error ?? `Some tools could not sync: ${syncFailures.map((f) => data.integrations.find((i) => i.id === f.integrationId)?.label ?? "a tool").join(", ")}. ${syncFailures[0]?.error ?? ""}`} />
        )}
        {!sync.busy && sync.progress && sync.progress.total > 0 && syncFailures.length === 0 && !sync.error && (
          <p role="status" className="text-small text-fg-muted">Sync finished. The numbers below are up to date.</p>
        )}
        <Banner items={notes.items} action={notes.action} dismissKey="overview" />

        <KpiGrid count={6}>
          <Kpi
            label="Tasks finished"
            metric="tasksFinished"
            value={t.completed}
            period={when}
            visual={{ kind: "spark", values: data.weekly.map((w) => w.completed) }}
            sub={period === null ? "in all" : undefined}
            delta={period === null ? null : { now: t.completed, before: t.completedPrev, unit: "tasks" }}
          />
          <Kpi
            label="Finished on time"
            metric="onTime"
            format="percent"
            value={t.onTimeRate === null ? null : Math.round(t.onTimeRate * 100)}
            period={when}
            visual={t.onTimeRate === null ? null : { kind: "ring", ratio: t.onTimeRate }}
            sub={t.onTimeRate === null ? "No due dates in this period" : "of tasks that had a due date"}
          />
          <Kpi
            label="Open now"
            metric="openNow"
            value={t.openNow}
            period="right now"
            pill={t.overdueOpen > 0 ? { text: `${fmt(t.overdueOpen)} overdue`, tone: "attention" } : null}
            sub={t.overdueOpen > 0 ? undefined : "none past due"}
          />
          <Kpi
            label="Commits"
            metric="commits"
            value={t.commits}
            period={when}
            visual={{ kind: "spark", values: data.weekly.map((w) => w.commits) }}
            sub={t.mergeCommits ? `${fmt(t.mergeCommits)} only merge branches` : undefined}
            howCounted={{
              counts: "Commits on GitHub in this period by people matched on the People screen.",
              leavesOut: "Merge commits, unless the GitHub integration says to count them, and commits from accounts not matched to a person.",
              source: "GitHub, from the repositories chosen under Integrations.",
            }}
          />
          <Kpi label="PRs merged" metric="prsMerged" value={t.prsMerged} period={when} sub={`by ${peopleWithPrs} ${peopleWithPrs === 1 ? "person" : "people"}`} />
          <Kpi
            label="PRs open now"
            metric="prsOpen"
            value={t.prsOpenNow}
            period="right now"
            sub="waiting to be merged"
            howCounted={{ counts: "Pull requests that are open on GitHub right now.", leavesOut: "Drafts closed without merging, and release merges between long-lived branches.", source: "GitHub, from the repositories chosen under Integrations." }}
          />
        </KpiGrid>

        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="What is going on" hint="right now">
            <div className="grid grid-cols-2 gap-3">
              <Tile label="Active this week" value={data.pulse.active7d} sub={`of ${t.people} people finished a task or committed`} />
              <Tile label="With overdue tasks" value={data.pulse.withOverdue} sub="have open tasks past their due date" />
              <Tile label="With open PRs" value={data.pulse.withOpenPrs} sub="have code waiting to be merged" />
              {canManage ? (
                <Tile label="Not matched" value={unmatched} sub={unmatched === 1 ? "GitHub account without a person" : "GitHub accounts without a person"} href="/people" />
              ) : (
                <Tile label="People" value={t.people} sub="you can see" />
              )}
            </div>
          </Card>
          <Card title="Worth a look" hint={worth.length ? String(worth.length) : undefined}>
            {worth.length === 0 ? (
              <p className="text-body text-fg-muted">Nothing is standing out right now.</p>
            ) : (
              <>
                <ul className="space-y-3">
                  {(showAll ? worth : worth.slice(0, WORTH_A_LOOK_MAX)).map((p) => (
                    <PersonRow key={p.personId} person={p} href={`/people/${p.personId}`} />
                  ))}
                </ul>
                {worth.length > WORTH_A_LOOK_MAX && (
                  <Button variant="link" className="mt-4" onClick={() => setShowAll((v) => !v)}>
                    {showAll ? "Show fewer" : `Show all (${worth.length})`}
                  </Button>
                )}
              </>
            )}
          </Card>
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Tasks finished per week" hint="last 12 weeks · team total">
            <ColumnChart label="Tasks finished per week" unit="tasks" data={data.weekly.map((w) => ({ label: dateText(w.weekStart), value: w.completed }))} color="var(--teal)" />
          </Card>
          <Card title="Commits per week" hint="last 12 weeks · team total">
            <ColumnChart label="Commits per week" unit="commits" data={data.weekly.map((w) => ({ label: dateText(w.weekStart), value: w.commits }))} color="var(--accent)" />
          </Card>
        </div>

        <Card
          title="People"
          hint={`${t.people} · ${order === "active" ? "most active first" : "A to Z"}`}
          padding="none"
          actions={<SegmentedControl label="Order people" value={order} onChange={setOrder} options={[{ value: "active", label: "Most active" }, { value: "az", label: "A to Z" }]} />}
        >
          <Table
            key={order}
            caption={order === "active" ? "People, most active first" : "People, A to Z"}
            columns={columns}
            presorted={order === "active"}
            rows={order === "active" ? byActivity(data.cards) : data.cards}
            rowKey={(c) => c.person.id}
            rowsArePeople
            minWidth={760}
            empty={<div className="px-5 pb-5"><EmptyState variant="no-matches" body="Nobody with this role is in the people you can see." action={role ? { label: "Clear filters", onClick: () => setRole("") } : null} /></div>}
          />
        </Card>

        <p className="text-small text-fg-muted">
          {loading ? "Refreshing…" : `Synced ${ago(lastSync || null)}`} · Manage sources in{" "}
          <Link href="/integrations" className="ui-focus rounded-[var(--radius-xs)] text-accent underline-offset-2 hover:underline">Integrations</Link>
        </p>
      </div>
    </>
  );
}
