import { db } from "@/lib/db";
import { loadDataset } from "@/lib/analytics/load";
import { RANGES } from "@/lib/platform/params";
import { ALL_DAYS } from "@/lib/analytics/types";
import type { AccessCtx } from "@/modules/identity/access";
import { getPersonFacts, type PersonFacts } from "@/modules/signals/facts";

// What DigiOrbit collects, in plain words, and the caller's own data as a download. The "never" lines are promises the
// privacy tests check (tests/privacy-*.test.ts): no message text, no lines of code, no private repository contents.

export type CollectedSource = { source: string; provider: string; connected: boolean; stores: string[]; neverStores: string[] };

const SOURCES: { provider: string; source: string; stores: string[]; never: string[] }[] = [
  {
    provider: "clickup",
    source: "ClickUp (tasks)",
    stores: ["Task titles, links, status, priority, assignees and the dates it was created, started, due and finished", "The ClickUp user's name and email, to match them to a person"],
    never: ["Task descriptions and comments", "Attachments and files", "Chat messages"],
  },
  {
    provider: "jira",
    source: "Jira (tasks)",
    stores: ["Issue titles, links, status, priority, assignee and the dates it was created, started, due and finished", "The Jira user's name and email, to match them to a person"],
    never: ["Issue descriptions and comments", "Attachments and files"],
  },
  {
    provider: "github",
    source: "GitHub (code activity)",
    stores: ["Commit message, time and author, and how many files it touched", "Pull request title, branches, state, review rounds, approvals and the time to first review and to merge", "Who reviewed a pull request and when, and the review verdict"],
    never: ["Lines of code or any code content", "The text of review comments", "Private repository contents: only the activity list of repositories you connect is read", "Diffs and file contents"],
  },
];

const ALWAYS_NEVER = ["Message text from any chat tool", "Lines of code anywhere", "Screen, keystroke or location tracking", "Scores, ratings or rankings of people"];

export function whatWeCollect(workspaceId: string): { sources: CollectedSource[]; inDigiOrbit: { what: string; stores: string[] }[]; never: string[] } {
  const connected = new Set((db().prepare("SELECT DISTINCT provider FROM integrations WHERE workspace_id = ?").all(workspaceId) as { provider: string }[]).map((r) => r.provider));
  return {
    sources: SOURCES.map((s) => ({ source: s.source, provider: s.provider, connected: connected.has(s.provider), stores: s.stores, neverStores: s.never })),
    inDigiOrbit: [
      { what: "Your profile", stores: ["Your name, work email, role, designation, start date and who you report to"] },
      { what: "What you write here", stores: ["Wins you log, kudos you give or receive and nominations you make, each with the evidence links you add"] },
      { what: "Accounts", stores: ["Your sign-in, and a log of important changes made to settings and decisions on highlights"] },
    ],
    never: ALWAYS_NEVER,
  };
}

const tableExists = (name: string) => !!db().prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
const colsOf = (t: string) => new Set((db().prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name));

// Rows of an optional table that belong to the person, if the table and the columns are there yet.
// Moderation internals (who hid a kudos and the moderator's note) are never exported.
const NOT_EXPORTED = new Set(["hidden_by", "hidden_reason"]);
function ownRows(table: string, workspaceId: string, personColumns: string[], personId: string): Record<string, unknown>[] | null {
  if (!tableExists(table)) return null;
  const cols = colsOf(table);
  const mine = personColumns.filter((c) => cols.has(c));
  if (!mine.length || !cols.has("workspace_id")) return null;
  return db().prepare(`SELECT ${[...cols].filter((c) => !NOT_EXPORTED.has(c)).join(", ")} FROM ${table} WHERE workspace_id = ? AND (${mine.map((c) => `${c} = ?`).join(" OR ")})`).all(workspaceId, ...mine.map(() => personId)) as Record<string, unknown>[];
}

export type MyData = {
  exportedAt: number;
  person: { id: string; name: string; email: string | null; role: string | null; level: string; startDate: number; team: string | null } | null;
  identities: { provider: string; externalId: string; displayName: string | null; email: string | null; login: string | null }[];
  reportsTo: string | null;
  facts: { period: string; facts: PersonFacts }[];
  wins: Record<string, unknown>[] | null; // null = that part of DigiOrbit is not set up yet
  kudosGiven: Record<string, unknown>[] | null;
  kudosReceived: Record<string, unknown>[] | null;
  whatWeCollect: ReturnType<typeof whatWeCollect>;
};

// Everything stored about the caller's OWN person, as JSON. Only ever the caller: the person comes from their login.
export function exportMyData(ctx: AccessCtx, now = Date.now()): MyData {
  const ws = ctx.workspaceId;
  const personId = ctx.personId;
  const out: MyData = { exportedAt: now, person: null, identities: [], reportsTo: null, facts: [], wins: null, kudosGiven: null, kudosReceived: null, whatWeCollect: whatWeCollect(ws) };
  if (!personId) return out; // a login not linked to a person has no work data
  const p = db().prepare("SELECT id, name, email, role, level, start_date, team FROM people WHERE id = ? AND workspace_id = ?").get(personId, ws) as { id: string; name: string; email: string | null; role: string | null; level: string; start_date: number; team: string | null } | undefined;
  if (!p) return out;
  out.person = { id: p.id, name: p.name, email: p.email, role: p.role, level: p.level, startDate: p.start_date, team: p.team };
  out.identities = (db().prepare("SELECT provider, external_id, display_name, email, login FROM identities WHERE workspace_id = ? AND person_id = ?").all(ws, personId) as { provider: string; external_id: string; display_name: string | null; email: string | null; login: string | null }[]).map((i) => ({ provider: i.provider, externalId: i.external_id, displayName: i.display_name, email: i.email, login: i.login }));
  const mgr = db().prepare("SELECT m.name FROM reporting_lines r JOIN people m ON m.id = r.manager_person_id WHERE r.workspace_id = ? AND r.person_id = ? AND r.valid_to IS NULL").get(ws, personId) as { name: string } | undefined;
  out.reportsTo = mgr?.name ?? null;

  const ds = loadDataset(ws);
  for (const days of RANGES) {
    const period = { now, days, scoreDays: days === 0 ? ALL_DAYS : days, from: null, to: null };
    try {
      out.facts.push({ period: days === 0 ? "all" : `${days}d`, facts: getPersonFacts(ctx, personId, period, ds) });
    } catch {
      // an inactive person has no page and so no facts; the rest of the export still works
    }
  }
  out.wins = ownRows("wins", ws, ["person_id"], personId);
  out.kudosGiven = ownRows("kudos", ws, ["from_person_id"], personId);
  out.kudosReceived = ownRows("kudos", ws, ["to_person_id"], personId);
  return out;
}
