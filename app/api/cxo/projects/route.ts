import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { activeWorkspaceId } from "@/lib/platform/workspace";
import { periodParam } from "@/lib/platform/params";
import { knownRepos, knownTaskLists, listProjectDefs, ProjectInput, saveProject } from "@/lib/platform/projects";
import { loadDataset } from "@/lib/analytics/load";
import { projectReport, suggestLayer, suggestPart, suggestProjects } from "@/lib/analytics/projects";
import { currentCtx, scopeDataset } from "@/modules/identity/scope";
import { seesEveryone } from "@/modules/identity/access";
import type { Dataset } from "@/lib/analytics/types";

// Repo and task-list counts from the scoped dataset, for logins that do not see everyone: names stay (to recognise
// them) but the numbers cover only the people this login may see.
function scopedCounts(ds: Dataset, repos: { repo: string }[], lists: { name: string; source: string }[]) {
  const key = (s: string) => s.toLowerCase();
  const commits = new Map<string, number>();
  const prs = new Map<string, number>();
  for (const c of ds.commits) commits.set(key(c.repo), (commits.get(key(c.repo)) ?? 0) + 1);
  for (const p of ds.prs) prs.set(key(p.repo), (prs.get(key(p.repo)) ?? 0) + 1);
  const tasks = new Map<string, Set<string>>();
  for (const t of ds.tasks) {
    const k = `${t.source ?? ""}|${t.project}`;
    tasks.set(k, (tasks.get(k) ?? new Set()).add(t.id));
  }
  return {
    repos: repos.map((r) => ({ repo: r.repo, commits: commits.get(key(r.repo)) ?? 0, prs: prs.get(key(r.repo)) ?? 0 })),
    taskLists: lists.map((l) => ({ name: l.name, source: l.source, tasks: tasks.get(`${l.source}|${l.name}`)?.size ?? 0 })),
  };
}

// Everything the Projects screen needs: each project with its headline numbers, every repo and task list that exists
// (and which project holds it), and suggested groupings for the repos nobody has assigned yet.
async function list(req: Request) {
  await connection();
  const ws = activeWorkspaceId();
  const period = periodParam(req);
  const days = period.days;
  const ds = scopeDataset(loadDataset(ws));
  const defs = listProjectDefs(ws);

  const projects = defs.map((p) => {
    const r = projectReport(ds, p, period.now, days);
    return { ...p, totals: r.totals, layers: r.layers.map((l) => ({ key: l.key, commits: l.work.commits })) };
  });

  const inProject = new Map<string, string[]>();
  for (const p of defs) for (const r of p.repos) inProject.set(r.repo.toLowerCase(), [...(inProject.get(r.repo.toLowerCase()) ?? []), p.name]);
  const listIn = new Map<string, string[]>();
  for (const p of defs) for (const l of p.taskLists) listIn.set(l.toLowerCase(), [...(listIn.get(l.toLowerCase()) ?? []), p.name]);

  let known = { repos: knownRepos(ws), taskLists: knownTaskLists(ws) };
  if (!seesEveryone(currentCtx())) known = scopedCounts(ds, known.repos, known.taskLists);
  const repos = known.repos.map((r) => ({ ...r, projects: inProject.get(r.repo.toLowerCase()) ?? [], suggestedLayer: suggestLayer(r.repo), suggestedPart: suggestPart(r.repo) }));
  const taskLists = known.taskLists.map((l) => ({ ...l, projects: listIn.get(l.name.toLowerCase()) ?? [] }));
  return Response.json({ days, projects, repos, taskLists, suggestions: suggestProjects(repos.filter((r) => r.projects.length === 0).map((r) => r.repo)) });
}

async function create(req: Request) {
  await connection();
  const parsed = ProjectInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message ?? "Invalid project" }, { status: 400 });
  try {
    const id = saveProject(activeWorkspaceId(), parsed.data);
    return Response.json({ id }, { status: 201 });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 409 });
  }
}

export const GET = withPlatform(list, { team: true });
export const POST = withPlatform(create, { write: true });
