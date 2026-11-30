"use client";

import Link from "next/link";
import { useState } from "react";
import { AvatarStack, Card, EmptyState, ErrorBox, fmt, Kpi, KpiGrid, PageHeader, PeriodControl, periodQuery, periodText, Pill, Skeleton, Table, useMe, usePeriod, type Column } from "@/components/ui";
import { useApi } from "./api";

type Work = { commits: number; merges: number; prsMerged: number; prsOpen: number };
type Repo = Work & { repo: string; contributors: { personId: string; name: string; work: Work }[]; projects: { project: string; layer: string; part: string | null }[] };

const COLUMNS: Column<Repo>[] = [
  { key: "repo", header: "Repository", mobile: "title", sortValue: (r) => r.repo, cell: (r) => <span className="font-medium">{r.repo}</span> },
  {
    key: "project",
    header: "Project",
    mobile: "subtitle",
    sortValue: (r) => r.projects[0]?.project ?? "",
    cell: (r) =>
      r.projects.length ? (
        <span className="flex flex-wrap gap-1">
          {r.projects.map((p) => <Pill key={p.project} tone="neutral">{p.project} · {p.layer}{p.part ? `/${p.part}` : ""}</Pill>)}
        </span>
      ) : (
        <Link href="/projects" className="ui-focus rounded-[var(--radius-xs)] text-small text-accent underline-offset-2 hover:underline">Not in a project</Link>
      ),
  },
  { key: "commits", header: "Commits", numeric: true, sortValue: (r) => r.commits, cell: (r) => fmt(r.commits) },
  { key: "merged", header: "PRs merged", numeric: true, sortValue: (r) => r.prsMerged, cell: (r) => fmt(r.prsMerged) },
  { key: "open", header: "PRs open", numeric: true, sortValue: (r) => r.prsOpen, cell: (r) => fmt(r.prsOpen) },
  {
    key: "people",
    header: "People",
    cell: (r) => (r.contributors.length ? <AvatarStack people={r.contributors.map((c) => ({ id: c.personId, name: c.name }))} size={26} hrefFor={(id) => `/people/${id}`} /> : <span className="text-fg-muted">–</span>),
  },
];

export function ReposScreen() {
  const { canManage } = useMe();
  const [period, setPeriod] = usePeriod();
  const [filter, setFilter] = useState("");
  const { data, error, loading, reload } = useApi<{ repos: Repo[] }>(`/api/cxo/repos?${periodQuery(period)}`);

  const header = <PageHeader title="Repositories" sub="Commits and pull requests per repository, and who worked in each." right={<PeriodControl value={period} onChange={setPeriod} />} />;
  if (error && !data) return <>{header}<ErrorBox message={error} onRetry={reload} /></>;
  if (!data) return <>{header}<div className="space-y-6"><Skeleton variant="kpi" rows={4} /><Skeleton variant="table" /></div></>;
  if (!data.repos.length) {
    return (
      <>
        {header}
        <EmptyState
          variant="nothing-in-period"
          title="No repository activity in this period"
          body="Connect GitHub and run a sync, or choose a longer period. Only commits from people matched on the People screen are counted."
          action={period !== null ? { label: "Show all", onClick: () => setPeriod(null) } : canManage ? { label: "Go to Integrations", href: "/integrations" } : null}
        />
      </>
    );
  }

  const when = periodText(period);
  const rows = data.repos.filter((r) => r.repo.toLowerCase().includes(filter.toLowerCase()));
  const sum = (k: keyof Work) => data.repos.reduce((n, r) => n + r[k], 0);
  const contributors = new Set(data.repos.flatMap((r) => r.contributors.map((c) => c.personId))).size;

  return (
    <>
      {header}
      <div className="space-y-6" aria-busy={loading || undefined}>
        <KpiGrid count={4}>
          <Kpi label="Repositories" metric="repos" value={data.repos.length} period={when} sub={`${data.repos.filter((r) => r.projects.length === 0).length} in no project`} />
          <Kpi label="Commits" metric="commits" value={sum("commits")} period={when} sub={sum("merges") ? `${fmt(sum("merges"))} only merge branches` : undefined} />
          <Kpi label="PRs merged" metric="prsMerged" value={sum("prsMerged")} period={when} sub={`${fmt(sum("prsOpen"))} open now`} />
          <Kpi label="People" metric="people" value={contributors} period={when} sub="with commits or PRs" />
        </KpiGrid>
        <Card
          title="By repository"
          hint={`${rows.length} of ${data.repos.length}`}
          actions={
            <label className="relative">
              <span className="sr-only">Filter repositories</span>
              <input
                className="ui-focus h-9 w-48 rounded-full border border-line-control bg-surface-2 px-3 text-body text-fg placeholder:text-fg-subtle"
                placeholder="Filter repositories…"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            </label>
          }
          padding="none"
        >
          <Table
            caption="Repositories"
            columns={COLUMNS}
            rows={rows}
            rowKey={(r) => r.repo}
            defaultSort={{ key: "repo", dir: "asc" }}
            minWidth={720}
            empty={<div className="px-5 pb-5"><EmptyState variant="no-matches" action={{ label: "Clear filters", onClick: () => setFilter("") }} /></div>}
          />
        </Card>
        {loading && <p className="text-small text-fg-muted" role="status">Refreshing…</p>}
      </div>
    </>
  );
}
