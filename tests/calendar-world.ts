import { vi } from "vitest";

// A small org for the calendar tests (not a test file). Org A: Mona (skip-level manager) <- Mike (manager) <- Bea (BDE), Pete (developer, Mike's report),
// Hana (HR), Ada (admin). Org B: Bob. Date is faked to NOW; no network and no AI are ever used.
export const NOW = Date.UTC(2026, 10, 27, 12); // Friday 27 Nov 2026
export const DAY = 86_400_000;

export const URLS = {
  client: "https://calendar.example.com/ical/SECRETTOKEN-client/basic.ics",
  own: "https://calendar.example.com/ical/SECRETTOKEN-own/basic.ics",
  late: "https://calendar.example.com/ical/SECRETTOKEN-late/basic.ics",
};

export type Viewer = "bea" | "mike" | "pete" | "hana" | "ada" | "bob";

export async function calendarWorld() {
  vi.resetModules();
  process.env.PLATFORM_DB = ":memory:";
  process.env.KV_BACKEND = "memory";
  process.env.DIGIORBIT_WORKER = "off";
  process.env.AI_PROVIDER = "none";
  delete process.env.AUTH_SECRET;
  process.env.DATA_KEY = Buffer.alloc(32, 7).toString("base64"); // addresses are sealed with it, as in production
  delete process.env.GOOGLE_CAL_CLIENT_ID;
  delete process.env.GOOGLE_CAL_CLIENT_SECRET;
  delete process.env.CALENDAR_SYNC_EVERY_HOURS;
  delete process.env.DIGIORBIT_TZ;
  delete (globalThis as any).__platformDb;
  delete (globalThis as any).__jobHandlers;
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  const store = await import("../lib/integrations/store");
  const { saveBatch } = await import("../lib/integrations/sync");
  const { db } = await import("../lib/db");
  const { setManager } = await import("../modules/people/org");
  const auth = await import("../lib/platform/auth");
  const { nc } = await import("./helpers");

  const wsA = store.ensureWorkspace("ws_a", "Org A");
  const wsB = store.ensureWorkspace("ws_b", "Org B");
  const names = ["Mona Skip", "Mike Manager", "Bea Seller", "Pete Dev", "Hana Hr", "Ada Admin"];
  const emails: Record<string, string> = { "Mona Skip": "mona@digi.com", "Mike Manager": "mike@digi.com", "Bea Seller": "bea@digi.com", "Pete Dev": "pete@digi.com", "Hana Hr": "hana@digi.com", "Ada Admin": "ada@digi.com" };
  const gh = (n: string) => ({ provider: "github" as const, externalId: `gh-${n}`, login: `gh-${n}`, name: n });
  const batch = (list: string[]) => ({
    people: list.map((n) => ({ provider: "clickup" as const, externalId: `cu-${n}`, name: n, email: emails[n] })),
    notes: [], tasks: [], prs: [],
    commits: list.map((n, i) => nc({ repo: "o/r", sha: `sha-${n}`, author: gh(n), at: NOW - (i + 1) * DAY })),
  });
  saveBatch(wsA, batch(names), NOW);
  saveBatch(wsB, { ...batch(["Bob Other"]), people: [{ provider: "clickup" as const, externalId: "cu-bob", name: "Bob Other", email: "bob@other.com" }] }, NOW);
  const id = (ws: string, n: string) => (db().prepare("SELECT id FROM people WHERE workspace_id = ? AND name = ?").get(ws, n) as { id: string }).id;
  const P = { mona: id(wsA, "Mona Skip"), mike: id(wsA, "Mike Manager"), bea: id(wsA, "Bea Seller"), pete: id(wsA, "Pete Dev"), hana: id(wsA, "Hana Hr"), ada: id(wsA, "Ada Admin"), bob: id(wsB, "Bob Other") };
  for (const [n, e] of Object.entries(emails)) db().prepare("UPDATE people SET email = ? WHERE workspace_id = ? AND name = ?").run(e, wsA, n);
  db().prepare("UPDATE people SET role = 'bde' WHERE id = ?").run(P.bea);
  db().prepare("UPDATE people SET role = 'manager' WHERE id = ?").run(P.mike);
  db().prepare("UPDATE people SET role = 'developer' WHERE id = ?").run(P.pete);
  setManager(wsA, P.mike, P.mona);
  setManager(wsA, P.bea, P.mike);
  setManager(wsA, P.pete, P.mona); // Pete is NOT Mike's report

  const login = (ws: string, userId: string, email: string, access: string, personId: string) => {
    db().prepare("INSERT INTO users (id, email, name, created_at) VALUES (?, ?, ?, ?)").run(userId, email, userId, NOW);
    db().prepare("INSERT INTO memberships (user_id, workspace_id, role, created_at, person_id, access) VALUES (?, ?, 'developer', ?, ?, ?)").run(userId, ws, NOW, personId, access);
    return `px_session=${auth.createSession(userId, ws).token}`;
  };
  const cookie: Record<Viewer, string> = {
    bea: login(wsA, "u_bea", "bea@digi.com", "employee", P.bea),
    mike: login(wsA, "u_mike", "mike@digi.com", "employee,manager", P.mike),
    pete: login(wsA, "u_pete", "pete@digi.com", "employee", P.pete),
    hana: login(wsA, "u_hana", "hana@digi.com", "employee,hr", P.hana),
    ada: login(wsA, "u_ada", "ada@digi.com", "employee,org_admin", P.ada),
    bob: login(wsB, "u_bob", "bob@other.com", "employee,org_admin", P.bob),
  };
  const ctxOf = (who: Viewer) => auth.resolveSession(cookie[who].split("=")[1])!;

  const cal = await import("../modules/calendar");
  const jobs = await import("../modules/jobs");
  const audit = await import("../modules/audit");

  // what the "network" serves, by address
  const served = new Map<string, string>();
  cal.setCalendarFetch(async (url) => {
    const body = served.get(url);
    if (body === undefined) throw new cal.CalendarNetError("The calendar address no longer works. Make a new secret address and reconnect.");
    return body;
  });

  type Handler = (req: Request, ctx?: { params: Promise<Record<string, string>> }) => Promise<Response> | Response;
  const route = async (p: string) => (await import(/* @vite-ignore */ `../app/api/calendar/${p}/route`)) as Record<string, Handler>;
  const R = {
    sources: await route("sources"), source: await route("sources/[id]"), sync: await route("sources/[id]/sync"), meetings: await route("meetings"), clients: await route("clients"), client: await route("clients/[id]"),
    clientMeetings: await route("clients/[id]/meetings"), projectMeetings: await route("projects/[id]/meetings"), tags: await route("tags"), tag: await route("tags/[id]"), settings: await route("settings"), health: await route("health"),
  };
  async function call(h: Handler, who: Viewer, opts: { method?: string; body?: unknown; params?: Record<string, string>; query?: string } = {}) {
    const req = new Request(`http://localhost/api/calendar/x${opts.query ? `?${opts.query}` : ""}`, {
      method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
      headers: { cookie: cookie[who], host: "localhost", ...(opts.body !== undefined ? { "content-type": "application/json" } : {}) },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const res = await h(req, opts.params ? { params: Promise.resolve(opts.params) } : undefined);
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {}
    return { status: res.status, json, text };
  }

  // a source for Bea, created straight through the module (the API is exercised separately)
  const link = (kind: "ics" | "mirror", url: string, clientId: string | null = null, label = "") => cal.createSource({ workspaceId: wsA, personId: P.bea, userId: "u_bea" }, { kind, url, clientId, label });
  const countMeetings = (where = "1=1") => Number((db().prepare(`SELECT COUNT(*) AS n FROM meetings WHERE ${where}`).get() as { n: number }).n);
  // every value of every table, as one string: used to prove a secret never reached the database
  const dumpDb = () => {
    const tables = (db().prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name);
    return tables.map((t) => JSON.stringify(db().prepare(`SELECT * FROM "${t}"`).all())).join("\n");
  };
  return { wsA, wsB, P, cookie, ctxOf, cal, jobs, audit, db: db(), served, R, call, link, countMeetings, dumpDb, auth };
}
