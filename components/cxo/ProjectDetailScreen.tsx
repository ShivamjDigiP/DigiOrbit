"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import {
  AvatarStack,
  Button,
  Card,
  ColumnChart,
  dateText,
  ErrorBox,
  fmt,
  Kpi,
  KpiGrid,
  PageHeader,
  PeriodControl,
  periodQuery,
  periodText,
  Pill,
  Skeleton,
  sortPeople,
  SplitBar,
  Table,
  useMe,
  usePeriod,
} from "@/components/ui";
import { useApi } from "./api";
import { ProjectEditor, type EditorValue, type KnownList, type KnownRepo } from "./ProjectEditor";

type Work = { commits: number; merges: number; prsMerged: number; prsOpen: number };
type Breakdown = { key: string; repos: string[]; work: Work; contributors: number };
type ListWork = { source: string; name: string; done: number; open: number };
// Only who worked on the project is used here: per-person counts are never shown on a project page (design-system §5.4).
type Person = { personId: string; name: string };
type Report = {
  project: { id: string; name: string; description: string | null; repos: { repo: string; layer: string; part: string | null }[]; taskLists: string[] };
  days: number;
  totals: Work & { contributors: number; tasksDone: number; tasksOpen: number; tasksAssigned: number; reviewed: number; firstPass: number };
  layers: Breakdown[];
  parts: Breakdown[];
  repos: { repo: string; layer: string; part: string | null; work: Work; contributors: number }[];
  lists: (ListWork & { people: number })[];
  statuses: { status: string; stage: string; count: number }[];
  sources: string[];
  people: Person[];
  weekly: { weekStart: number; commits: number; tasksDone: number }[];
};
type Lists = { repos: KnownRepo[]; taskLists: KnownList[] };

const SOURCE_LABEL: Record<string, string> = { clickup: "ClickUp", jira: "Jira", tasks: "Tasks" };

export function ProjectDetailScreen() {
  const { id } = useParams<{ id: string }>();
  const { canManage } = useMe();
  const [period, setPeriod] = usePeriod();
  const [editing, setEditing] = useState<EditorValue | null>(null);
  const { data, error, loading, reload } = useApi<Report>(`/api/cxo/projects/${id}?${periodQuery(period)}`);
  const lists = useApi<Lists>(editing ? "/api/cxo/projects" : null);

  const header = (
    <PageHeader
      title={data?.project.name ?? "Project"}
      sub={data ? `${data.project.repos.length} repositories · ${data.project.taskLists.length} task lists${data.project.description ? ` · ${data.project.description}` : ""}` : undefined}
      right={
        <>
          <PeriodControl value={period} onChange={setPeriod} />
          {data && canManage && (
            <Button variant="ghost" onClick={() => setEditing({ id: data.project.id, name: data.project.name, description: data.project.description, repos: data.project.repos, taskLists: data.project.taskLists })}>
              Edit
            </Button>
          )}
        </>
      }
    />
  );

  if (error && !data) return <>{header}<ErrorBox message={error} onRetry={reload} /></>;
  if (!data) return <>{header}<div className="space-y-6"><Skeleton variant="kpi" rows={5} /><Skeleton variant="card" /></div></>;

  const t = data.totals;
  const when = periodText(period);
  const hasParts = data.parts.some((p) => p.key !== "(no part)");
  const team = sortPeople(data.people.map((p) => ({ id: p.personId, name: p.name })));

  return (
    <>
      {header}
      <div className="space-y-6" aria-busy={loading || undefined}>
        <p className="text-small">
          <Link href="/projects" className="ui-focus rounded-[var(--radius-xs)] text-accent underline-offset-2 hover:underline">All projects</Link>
        </p>
        {editing && lists.data && (
          <ProjectEditor key={editing.id} initial={editing} repos={lists.data.repos} lists={lists.data.taskLists} onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); void reload(); }} />
        )}

        <KpiGrid count={5}>
          <Kpi label="Tasks finished" metric="tasksFinished" value={t.tasksDone} period={when} sub={`${fmt(t.tasksOpen)} still open${data.sources.length ? ` · ${data.sources.map((s) => SOURCE_LABEL[s] ?? s).join(" + ")}` : ""}`} />
          <Kpi label="Commits" metric="commits" value={t.commits} period={when} visual={{ kind: "spark", values: data.weekly.slice(-12).map((w) => w.commits) }} sub={t.merges ? `${fmt(t.merges)} only merge branches` : undefined} />
          <Kpi label="PRs merged" metric="prsMerged" value={t.prsMerged} period={when} />
          <Kpi label="PRs open now" metric="prsOpen" value={t.prsOpen} period="right now" sub="waiting to be merged" />
          <Kpi label="People" metric="people" value={t.contributors} period={when} sub={`${data.repos.filter((r) => r.work.commits).length} of ${data.project.repos.length} repositories active`} />
        </KpiGrid>

        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Frontend and backend" hint="this project only">
            <div className="space-y-5">
              <div><p className="mb-2 text-small text-fg-muted">Commits by layer</p><SplitBar parts={data.layers.map((l) => ({ key: l.key, value: l.work.commits }))} /></div>
              <div><p className="mb-2 text-small text-fg-muted">Pull requests merged by layer</p><SplitBar parts={data.layers.map((l) => ({ key: l.key, value: l.work.prsMerged }))} /></div>
              {hasParts && <div><p className="mb-2 text-small text-fg-muted">Commits by part (admin, user, …)</p><SplitBar parts={data.parts.map((p) => ({ key: p.key, value: p.work.commits }))} /></div>}
            </div>
          </Card>
          <Card title="Tasks by status" hint={`${fmt(data.statuses.reduce((n, s) => n + s.count, 0))} tasks`}>
            {data.statuses.length ? (
              <SplitBar parts={data.statuses.map((s) => ({ key: s.status, value: s.count }))} />
            ) : (
              <p className="text-body text-fg-muted">This project has no task lists yet{canManage ? ": edit it to add the ClickUp lists or Jira projects it uses" : ""}.</p>
            )}
            <p className="mt-3 text-small text-fg-muted">Statuses are the words your team uses in ClickUp or Jira.</p>
          </Card>
          <Card title="Activity by week" hint="last 12 weeks · project total">
            <div className="grid gap-4 sm:grid-cols-2">
              <ColumnChart label="Commits per week" unit="commits" data={data.weekly.slice(-12).map((w) => ({ label: dateText(w.weekStart), value: w.commits }))} color="var(--accent)" height={110} />
              <ColumnChart label="Tasks finished per week" unit="tasks" data={data.weekly.slice(-12).map((w) => ({ label: dateText(w.weekStart), value: w.tasksDone }))} color="var(--teal)" height={110} />
            </div>
          </Card>
          <Card title="People on this project" hint={`${team.length} · A to Z`}>
            {team.length === 0 ? (
              <p className="text-body text-fg-muted">Nobody has worked on this project in this period.</p>
            ) : (
              <>
                <AvatarStack people={team} hrefFor={(pid) => `/people/${pid}`} />
                <ul className="mt-4 flex flex-wrap gap-x-4 gap-y-1.5 text-body">
                  {team.map((p) => (
                    <li key={p.id}>
                      <Link href={`/people/${p.id}`} className="ui-focus rounded-[var(--radius-xs)] hover:underline">{p.name}</Link>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Card>
        </div>

        <Card title="Repositories" hint={String(data.repos.length)} padding="none">
          <Table
            caption="Repositories in this project"
            columns={[
              {
                key: "repo",
                header: "Repository",
                mobile: "title",
                sortValue: (r) => r.repo,
                cell: (r) => r.repo,
              },
              { key: "layer", header: "Layer", sortValue: (r) => r.layer, cell: (r) => <Pill tone="neutral"><span className="capitalize">{r.layer}</span></Pill> },
              { key: "part", header: "Part", sortValue: (r) => r.part ?? "", cell: (r) => <span className="text-fg-muted">{r.part ?? "–"}</span> },
              { key: "commits", header: "Commits", numeric: true, sortValue: (r) => r.work.commits, cell: (r) => fmt(r.work.commits) },
              { key: "merged", header: "PRs merged", numeric: true, sortValue: (r) => r.work.prsMerged, cell: (r) => fmt(r.work.prsMerged) },
              { key: "open", header: "PRs open", numeric: true, sortValue: (r) => r.work.prsOpen, cell: (r) => fmt(r.work.prsOpen) },
              { key: "people", header: "People", numeric: true, sortValue: (r) => r.contributors, cell: (r) => fmt(r.contributors) },
            ]}
            rows={data.repos}
            rowKey={(r) => r.repo}
            defaultSort={{ key: "repo", dir: "asc" }}
            empty={<p className="px-5 pb-5 text-body text-fg-muted">This project has no repositories yet.</p>}
          />
        </Card>
        {loading && <p className="text-small text-fg-muted" role="status">Refreshing…</p>}
      </div>
    </>
  );
}
