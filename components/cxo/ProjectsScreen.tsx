"use client";

import Link from "next/link";
import { useState } from "react";
import { Banner, Button, Card, EmptyState, ErrorBox, fmt, Kpi, KpiGrid, PageHeader, PeriodControl, periodQuery, periodText, Skeleton, SplitBar, useMe, usePeriod } from "@/components/ui";
import { useApi } from "./api";
import { ProjectEditor, type EditorValue, type KnownList, type KnownRepo } from "./ProjectEditor";

type ProjectRow = {
  id: string;
  name: string;
  description: string | null;
  repos: { repo: string; layer: string; part: string | null }[];
  taskLists: string[];
  totals: { commits: number; merges: number; prsMerged: number; prsOpen: number; contributors: number; tasksDone: number; tasksOpen: number };
  layers: { key: string; commits: number }[];
};
type Data = { days: number; projects: ProjectRow[]; repos: KnownRepo[]; taskLists: KnownList[]; suggestions: { name: string; repos: { repo: string; layer: string; part: string | null }[] }[] };

const sum = (list: ProjectRow[], f: (p: ProjectRow) => number) => list.reduce((n, p) => n + f(p), 0);

export function ProjectsScreen() {
  const { canManage } = useMe();
  const [period, setPeriod] = usePeriod();
  const { data, error, loading, reload } = useApi<Data>(`/api/cxo/projects?${periodQuery(period)}`);
  const [editing, setEditing] = useState<EditorValue | null>(null);

  const projects = data ? [...data.projects].sort((a, b) => a.name.localeCompare(b.name)) : [];
  const header = (
    <PageHeader
      title="Projects"
      sub={data ? `${projects.length} ${projects.length === 1 ? "project" : "projects"} · A to Z. Repositories and task lists grouped, so you see the whole picture.` : "Repositories and task lists grouped into projects."}
      right={
        <>
          <PeriodControl value={period} onChange={setPeriod} />
          {canManage && <Button variant="primary" icon="plus" onClick={() => setEditing({ name: "", repos: [], taskLists: [] })}>New project</Button>}
        </>
      }
    />
  );

  if (error && !data) return <>{header}<ErrorBox message={error} onRetry={reload} /></>;
  if (!data) return <>{header}<div className="space-y-6"><Skeleton variant="kpi" rows={4} /><Skeleton variant="card" /></div></>;

  const unassigned = data.repos.filter((r) => r.projects.length === 0);
  const when = periodText(period);
  const done = () => {
    setEditing(null);
    void reload();
  };

  return (
    <>
      {header}
      <div className="space-y-6" aria-busy={loading || undefined}>
        {editing && <ProjectEditor key={editing.id ?? editing.name} initial={editing} repos={data.repos} lists={data.taskLists} onSaved={done} onCancel={() => setEditing(null)} />}

        {projects.length > 0 && unassigned.length > 0 && (
          <Banner
            dismissKey="projects"
            items={[{ key: `unassigned:${unassigned.length}`, tone: "info", text: <><b className="font-medium">{unassigned.length} {unassigned.length === 1 ? "repository is" : "repositories are"}</b> in no project, so their work is not counted in any project</> }]}
            action={canManage ? { label: "See them", href: "#unassigned" } : null}
          />
        )}

        {projects.length === 0 && !editing && (
          <EmptyState
            variant={data.repos.length ? "nothing-in-period" : "not-connected"}
            title="No projects yet"
            body={data.repos.length ? "Group your repositories into projects (for example the web, API and admin repos of one product) to see the work on each part." : "Connect GitHub under Integrations first, then group the repositories it finds into projects."}
            action={canManage ? (data.repos.length ? { label: "New project", onClick: () => setEditing({ name: "", repos: [], taskLists: [] }) } : { label: "Go to Integrations", href: "/integrations" }) : null}
          />
        )}

        {projects.length > 0 && (
          <KpiGrid count={4}>
            <Kpi label="Projects" metric="projects" value={projects.length} period={when} sub={`${sum(projects, (p) => p.repos.length)} repositories grouped`} />
            <Kpi label="Tasks finished" metric="tasksFinished" value={sum(projects, (p) => p.totals.tasksDone)} period={when} sub={`${fmt(sum(projects, (p) => p.totals.tasksOpen))} still open`} />
            <Kpi label="Commits" metric="commits" value={sum(projects, (p) => p.totals.commits)} period={when} />
            <Kpi label="PRs merged" metric="prsMerged" value={sum(projects, (p) => p.totals.prsMerged)} period={when} sub={`${fmt(sum(projects, (p) => p.totals.prsOpen))} open now`} />
          </KpiGrid>
        )}

        {projects.length > 0 && (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {projects.map((p) => (
              <Card key={p.id} as="article" className="flex flex-col">
                <div className="flex items-start justify-between gap-3">
                  <h2 className="min-w-0 text-lead font-medium">
                    <Link href={`/projects/${p.id}`} className="ui-focus rounded-[var(--radius-xs)] hover:underline">{p.name}</Link>
                  </h2>
                  {canManage && (
                    <Button variant="link" size="sm" onClick={() => setEditing({ id: p.id, name: p.name, description: p.description, repos: p.repos, taskLists: p.taskLists })}>
                      Edit
                    </Button>
                  )}
                </div>
                {p.description && <p className="mt-1 text-small text-fg-muted">{p.description}</p>}
                <p className="mt-1 text-small text-fg-muted">{p.repos.length} repositories · {p.taskLists.length} task lists</p>

                <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {([["Commits", p.totals.commits], ["PRs merged", p.totals.prsMerged], ["PRs open", p.totals.prsOpen], ["Tasks done", p.totals.tasksDone]] as const).map(([k, v]) => (
                    <div key={k} className="rounded-control bg-surface-2 px-2 py-2 text-center">
                      <dd className="text-lead font-light tabular-nums">{fmt(v)}</dd>
                      <dt className="text-label text-fg-muted">{k}</dt>
                    </div>
                  ))}
                </dl>
                <div className="mt-4">
                  <SplitBar parts={p.layers.map((l) => ({ key: l.key, value: l.commits }))} empty="No commits in this period." />
                </div>
                <div className="mt-auto pt-4">
                  <Button variant="link" size="sm" iconRight="arrow-right" href={`/projects/${p.id}`}>
                    Open project · {p.totals.contributors} {p.totals.contributors === 1 ? "person" : "people"}
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        )}

        {canManage && data.suggestions.length > 0 && !editing && (
          <Card title="Suggested projects" hint="repositories that look related">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {data.suggestions.map((s) => (
                <div key={s.name} className="rounded-control bg-surface-2 p-4">
                  <p className="text-body font-medium">{s.name}</p>
                  <ul className="mt-2 space-y-0.5 text-small text-fg-muted">
                    {s.repos.map((r) => (
                      <li key={r.repo} className="truncate">{r.repo.split("/").pop()} · {r.layer}{r.part ? ` / ${r.part}` : ""}</li>
                    ))}
                  </ul>
                  <Button variant="secondary" size="sm" className="mt-3" onClick={() => setEditing({ name: s.name, repos: s.repos, taskLists: [] })}>
                    Review and create
                  </Button>
                </div>
              ))}
            </div>
          </Card>
        )}

        {unassigned.length > 0 && (
          <Card id="unassigned" title="Repositories in no project" hint={String(unassigned.length)}>
            <ul className="grid gap-x-8 gap-y-1 text-body sm:grid-cols-2">
              {[...unassigned].sort((a, b) => a.repo.localeCompare(b.repo)).slice(0, 40).map((r) => (
                <li key={r.repo} className="flex justify-between gap-3 border-b border-line py-2">
                  <span className="truncate">{r.repo}</span>
                  <span className="shrink-0 text-small text-fg-muted">{fmt(r.commits)} commits{r.suggestedLayer ? ` · looks like ${r.suggestedLayer}` : ""}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}
        {loading && <p className="text-small text-fg-muted" role="status">Refreshing…</p>}
      </div>
    </>
  );
}
