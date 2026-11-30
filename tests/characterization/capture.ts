// Characterization capture: every number the CXO screens and the CXO chat can show, for one workspace, at one fixed moment.
// It calls the real API route handlers (what the screens fetch) and the real AI tools (what the chat reads), so a later
// refactor that changes any figure, by accident or on purpose, shows up as a difference against the saved baseline.
// Callers must point PLATFORM_DB at the database and freeze Date.now() before importing anything from the app.

type Json = unknown;
type RouteCtx = { params: Promise<Record<string, string>> };
type Handler = (req: Request, ctx?: RouteCtx) => Promise<Response> | Response;

const DAY = 86_400_000;
const ROLES = ["developer", "designer", "client_success", "manager"] as const;

// Every way a screen can ask for a period: everything, the quick ranges, and one chosen start/end range.
export function periods(now: number): string[] {
  return ["", "days=7", "days=30", "days=90", "days=365", `from=${now - 45 * DAY}&to=${now - 15 * DAY}`];
}

async function call(handler: Handler, cookie: string, path: string, query: string, params?: Record<string, string>): Promise<Json> {
  const req = new Request(`http://localhost${path}${query ? `?${query}` : ""}`, { headers: { cookie, host: "localhost" } });
  const res = await handler(req, params ? { params: Promise.resolve(params) } : undefined);
  const body = await res.json();
  return res.status === 200 ? body : { status: res.status, body };
}

async function runTool(make: () => { tools: { name: string; run: (a: unknown) => Promise<unknown> }[]; charts: unknown[] }, name: string, args: unknown): Promise<Json> {
  const { tools, charts } = make(); // a fresh set per call, so each output carries only its own charts
  const tool = tools.find((t) => t.name === name);
  if (!tool) return { missingTool: name };
  try {
    return { output: await tool.run(args), charts };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function captureAll(opts: { workspaceId: string; cookie: string; now: number }): Promise<Record<string, Json>> {
  const { workspaceId: ws, cookie, now } = opts;
  const P = periods(now);
  const out: Record<string, Json> = {};

  // --- what the screens fetch ---
  const overview = (await import("@/app/api/cxo/overview/route")).GET as Handler;
  const people = (await import("@/app/api/cxo/people/route")).GET as Handler;
  const person = (await import("@/app/api/cxo/people/[id]/route")).GET as Handler;
  const projects = (await import("@/app/api/cxo/projects/route")).GET as Handler;
  const project = (await import("@/app/api/cxo/projects/[id]/route")).GET as Handler;
  const repos = (await import("@/app/api/cxo/repos/route")).GET as Handler;
  const integrations = (await import("@/app/api/cxo/integrations/route")).GET as Handler;

  for (const q of P) out[`screen/overview?${q}`] = await call(overview, cookie, "/api/cxo/overview", q);
  for (const role of ROLES) for (const q of ["", "days=30"]) out[`screen/overview?role=${role}&${q}`] = await call(overview, cookie, "/api/cxo/overview", `role=${role}${q ? `&${q}` : ""}`);
  for (const q of P) out[`screen/people?${q}`] = await call(people, cookie, "/api/cxo/people", q);
  for (const q of P) out[`screen/projects?${q}`] = await call(projects, cookie, "/api/cxo/projects", q);
  for (const q of P) out[`screen/repos?${q}`] = await call(repos, cookie, "/api/cxo/repos", q);
  out["screen/integrations"] = await call(integrations, cookie, "/api/cxo/integrations", "");

  const { db } = await import("@/lib/db");
  const personIds = (db().prepare("SELECT id FROM people WHERE workspace_id = ? AND active = 1 ORDER BY id").all(ws) as { id: string }[]).map((r) => r.id);
  const projectIds = (db().prepare("SELECT id FROM projects WHERE workspace_id = ? ORDER BY id").all(ws) as { id: string }[]).map((r) => r.id);
  for (const id of personIds) for (const q of ["", "days=30", P[5]]) out[`screen/person/${id}?${q}`] = await call(person, cookie, `/api/cxo/people/${id}`, q, { id });
  for (const id of projectIds) for (const q of ["", "days=30", P[5]]) out[`screen/project/${id}?${q}`] = await call(project, cookie, `/api/cxo/projects/${id}`, q, { id });

  // --- what the CXO chat can read (compare_people is left out: it is being removed in Stage 0) ---
  const { cxoTools } = await import("@/lib/analytics/cxoTools");
  const { loadDataset } = await import("@/lib/analytics/load");
  const make = () => cxoTools(ws, now) as unknown as ReturnType<Parameters<typeof runTool>[0]>;
  out["ai/tool-names"] = make().tools.map((t) => t.name);
  const names = loadDataset(ws).people.map((p) => p.name).sort();
  for (const days of [7, 30, 0]) out[`ai/get_team_overview?days=${days}`] = await runTool(make, "get_team_overview", { days });
  for (const role of ROLES) out[`ai/get_team_overview?role=${role}`] = await runTool(make, "get_team_overview", { days: 30, role });
  for (const n of names) for (const days of [30, 0]) out[`ai/get_person_report/${n}?days=${days}`] = await runTool(make, "get_person_report", { person: n, days });
  for (const n of names) out[`ai/forecast_tasks/${n}`] = await runTool(make, "forecast_tasks", { person: n, tasks: 5 });
  out["ai/list_projects"] = await runTool(make, "list_projects", {});
  const { listProjectDefs } = await import("@/lib/platform/projects");
  for (const p of listProjectDefs(ws)) for (const days of [30, 0]) out[`ai/get_project_report/${p.name}?days=${days}`] = await runTool(make, "get_project_report", { project: p.name, days });
  for (const days of [30, 0]) out[`ai/get_repo_activity?days=${days}`] = await runTool(make, "get_repo_activity", { days });
  out["ai/find_unlinked_accounts"] = await runTool(make, "find_unlinked_accounts", {});

  // --- the numbers handed to the AI summary, and the rule-based summary used when no model answers ---
  // (the summary route itself is not called: it would contact an AI provider)
  const { analyzeTeam } = await import("@/lib/analytics/capability");
  const { personWork } = await import("@/lib/analytics/personWork");
  const { buildInsightInput, ruleBasedInsight } = await import("@/lib/analytics/insights");
  const { ALL_DAYS } = await import("@/lib/analytics/types");
  const ds = loadDataset(ws);
  const defs = listProjectDefs(ws);
  for (const [label, days, scoreDays] of [["all", 0, ALL_DAYS], ["30", 30, 30]] as const) {
    for (const card of analyzeTeam(ds, now, scoreDays)) {
      const w = personWork(ds, card.person.id, defs, now, days).tasks;
      const input = buildInsightInput(card, ds.people.length, now, { finished: w.finished, fromImport: w.notCounted, open: w.open });
      out[`ai/insight/${card.person.id}?days=${label}`] = { input, rules: ruleBasedInsight(input) };
    }
  }
  return out;
}

// The first differences between two JSON values, as readable paths, so a failing run says WHAT changed.
export function diffPaths(a: Json, b: Json, path = "", found: string[] = [], max = 40): string[] {
  if (found.length >= max) return found;
  if (Object.is(a, b)) return found;
  const isObj = (v: Json): v is Record<string, Json> => typeof v === "object" && v !== null;
  if (!isObj(a) || !isObj(b) || Array.isArray(a) !== Array.isArray(b)) {
    found.push(`${path || "(root)"}: ${JSON.stringify(a)?.slice(0, 120)} -> ${JSON.stringify(b)?.slice(0, 120)}`);
    return found;
  }
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (!(k in b)) found.push(`${path}/${k}: removed`);
    else if (!(k in a)) found.push(`${path}/${k}: added`);
    else diffPaths(a[k], b[k], `${path}/${k}`, found, max);
    if (found.length >= max) break;
  }
  return found;
}
