import { vi } from "vitest";

// A small org for the kudos, nomination, HR and digest tests (not a test file itself).
//   Org A chart:  Mona (skip-level manager) <- Mike (manager) <- Ella, Pete.   Mona <- Dan (another team).   Zoe reports to no one.
//   Hana is HR, Lea is leadership, Ada is an admin, Ian is inactive. Org B has Bob.
export const NOW = Date.UTC(2026, 10, 30, 10); // Monday 30 Nov 2026, 10:00 UTC
export const DAY = 86_400_000;

export type Who = "mona" | "mike" | "ella" | "pete" | "dan" | "zoe" | "hana" | "lea" | "ada" | "ian" | "bob";
const PEOPLE: Record<Who, { name: string; access: string; role?: string; active?: boolean; ws?: "B" }> = {
  mona: { name: "Mona Skip", access: "employee,manager", role: "manager" },
  mike: { name: "Mike Direct", access: "employee,manager", role: "tl" },
  ella: { name: "Ella Self", access: "employee", role: "developer" },
  pete: { name: "Pete Peer", access: "employee", role: "developer" },
  dan: { name: "Dan Elsewhere", access: "employee", role: "developer" },
  zoe: { name: "Zoe Outside", access: "employee", role: "bde" },
  hana: { name: "Hana Hr", access: "employee,hr", role: "hr" },
  lea: { name: "Lea Lead", access: "employee,leadership", role: "manager" },
  ada: { name: "Ada Admin", access: "employee,org_admin", role: "manager" },
  ian: { name: "Ian Inactive", access: "employee", role: "developer", active: false },
  bob: { name: "Bob Otherorg", access: "employee,org_admin", role: "developer", ws: "B" },
};

type Handler = (req: Request, ctx?: { params: Promise<Record<string, string>> }) => Promise<Response> | Response;

export async function world() {
  vi.resetModules();
  process.env.PLATFORM_DB = ":memory:";
  process.env.KV_BACKEND = "memory";
  process.env.DIGIORBIT_WORKER = "off";
  delete process.env.AUTH_SECRET;
  delete process.env.DATA_KEY;
  delete (globalThis as any).__platformDb;
  delete (globalThis as any).__jobHandlers;
  const store = await import("@/lib/integrations/store");
  const { db } = await import("@/lib/db");
  const { setManager } = await import("@/modules/people/org");
  const auth = await import("@/lib/platform/auth");
  const ws = store.ensureWorkspace("ws_a", "Org A");
  const wsB = store.ensureWorkspace("ws_b", "Org B");

  const P = {} as Record<Who, string>;
  const cookie = {} as Record<Who, string>;
  const ctxs = {} as Record<Who, { userId: string; workspaceId: string; personId: string; access: any[] }>;
  for (const [key, p] of Object.entries(PEOPLE) as [Who, (typeof PEOPLE)[Who]][]) {
    const w = p.ws === "B" ? wsB : ws;
    const id = `p_${key}`;
    P[key] = id;
    db().prepare("INSERT INTO people (id, workspace_id, name, email, level, start_date, active, created_at, role) VALUES (?, ?, ?, ?, 'mid', ?, ?, ?, ?)").run(id, w, p.name, `${key}@x.com`, NOW - 400 * DAY, p.active === false ? 0 : 1, NOW - 400 * DAY, p.role ?? null);
    const userId = `u_${key}`;
    db().prepare("INSERT INTO users (id, email, name, created_at) VALUES (?, ?, ?, ?)").run(userId, `${key}@x.com`, p.name, NOW);
    db().prepare("INSERT INTO memberships (user_id, workspace_id, role, created_at, person_id, access) VALUES (?, ?, 'developer', ?, ?, ?)").run(userId, w, NOW, id, p.access);
    cookie[key] = `px_session=${auth.createSession(userId, w).token}`;
    ctxs[key] = { userId, workspaceId: w, personId: id, access: p.access.split(",") };
  }
  setManager(ws, P.mike, P.mona);
  setManager(ws, P.dan, P.mona);
  setManager(ws, P.ella, P.mike);
  setManager(ws, P.pete, P.mike);

  const route = async (p: string) => (await import(/* @vite-ignore */ `../app/api/${p}/route`)) as Record<string, Handler>;
  async function call(h: Handler, who: Who, opts: { method?: string; body?: unknown; params?: Record<string, string>; query?: string } = {}) {
    const req = new Request(`http://localhost/api/x${opts.query ? `?${opts.query}` : ""}`, {
      method: opts.method ?? "GET",
      headers: { cookie: cookie[who], host: "localhost", ...(opts.body !== undefined ? { "content-type": "application/json" } : {}) },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const res = await h(req, opts.params ? { params: Promise.resolve(opts.params) } : undefined);
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {}
    return { status: res.status, json, text, headers: res.headers };
  }

  const mods = {
    kudos: await import("@/modules/kudos/kudos"),
    cycles: await import("@/modules/kudos/cycles"),
    hr: await import("@/modules/kudos/hr"),
    appraisal: await import("@/modules/kudos/appraisal"),
    audit: await import("@/modules/audit"),
  };

  // recognition rows (the tables belong to modules/recognition; these helpers fill every required column)
  const addHighlight = (o: { id: string; person: Who; status?: string; text?: string; createdAt?: number; reviewedAt?: number | null; reviewer?: Who | null }) =>
    db()
      .prepare(
        "INSERT INTO highlights (id, workspace_id, person_id, rule_key, dedupe_key, status, draft_text, final_text, occurred_at, reviewer_person_id, clock_start, reviewed_at, created_at) VALUES (?, ?, ?, 'off_hours_fix', ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(o.id, ws, P[o.person], o.id, o.status ?? "pending", o.text ?? "Fixed it", o.status === "confirmed" ? (o.text ?? "Fixed it") : null, o.createdAt ?? NOW, o.reviewer ? P[o.reviewer] : null, o.createdAt ?? NOW, o.reviewedAt ?? null, o.createdAt ?? NOW);
  const addWin = (o: { id: string; person: Who; title?: string; occurredOn: string; status?: string }) =>
    db().prepare("INSERT INTO wins (id, workspace_id, person_id, title, description, evidence_urls_json, occurred_on, status, created_at) VALUES (?, ?, ?, ?, '', '[\"https://example.com/e\"]', ?, ?, ?)").run(o.id, ws, P[o.person], o.title ?? "A win", o.occurredOn, o.status ?? "logged", NOW);

  // a linked tool account with finished tasks / merged PRs, so the person has "work data"
  const addWork = (person: Who, o: { tasksDone?: number[]; prsMerged?: number[] } = {}) => {
    const ident = `i_${person}`;
    if (!db().prepare("SELECT 1 FROM identities WHERE id = ?").get(ident)) db().prepare("INSERT INTO identities (id, workspace_id, provider, external_id, display_name, person_id) VALUES (?, ?, 'clickup', ?, ?, ?)").run(ident, ws, `ext_${person}`, person, P[person]);
    (o.tasksDone ?? []).forEach((at, i) => db().prepare("INSERT INTO tasks (id, workspace_id, source, external_id, identity_id, project, title, priority, stage, created_at, done_at, updated_at) VALUES (?, ?, 'clickup', ?, ?, 'Proj', 'A task', 'normal', 'done', ?, ?, ?)").run(`t_${person}_${at}_${i}`, ws, `task_${person}_${at}_${i}`, ident, at - DAY, at, at));
    (o.prsMerged ?? []).forEach((at, i) => db().prepare("INSERT INTO pull_requests (workspace_id, repo, number, identity_id, title, opened_at, merged_at, additions, deletions) VALUES (?, 'acme/app', ?, ?, 'A PR', ?, ?, 0, 0)").run(ws, Math.floor(at / 1000) + i, ident, at - DAY, at));
  };

  return { ws, wsB, P, cookie, ctx: (w: Who) => ctxs[w], db, route, call, mods, addHighlight, addWin, addWork };
}

export type World = Awaited<ReturnType<typeof world>>;
