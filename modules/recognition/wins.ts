import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { audit } from "@/modules/audit";
import { has, type AccessCtx } from "@/modules/identity/access";
import { assertCanViewPerson, reportsOf } from "@/modules/identity/policy";
import { RecognitionError } from "./visibility";
import type { PersonRef, Win, WinAction, WinInput, WinRef, WinStatus } from "./types";

// Wins: things a person logs about their own work. Evidence is REQUIRED and checked here on the server (not only in the form):
// at least one web link, or a reference to a task or pull request that is linked to this person. A win is visible straight
// away to the person and their reporting chain; it reaches the org feed only once a manager acknowledged it AND the person opted in.

export const WIN_CATEGORIES = ["delivery", "quality", "collaboration", "learning", "client", "leadership", "other"] as const;
const MAX_URLS = 10;
const MAX_REFS = 10;
const DAY = 86_400_000;

type Row = {
  id: string; workspace_id: string; person_id: string; title: string; description: string; evidence_urls_json: string; evidence_refs_json: string; occurred_on: string; category: string; status: WinStatus; feed_opt_in: number;
  acknowledged_by_person_id: string | null; acknowledged_at: number | null; question_text: string | null; question_by_person_id: string | null; question_at: number | null; created_at: number;
};

const json = <T,>(s: string, fallback: T): T => {
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
};

function names(workspaceId: string, ids: (string | null)[]) {
  const m = new Map<string, string>();
  const q = db().prepare("SELECT name FROM people WHERE id = ? AND workspace_id = ?");
  for (const id of new Set(ids.filter((x): x is string => !!x))) {
    const r = q.get(id, workspaceId) as { name: string } | undefined;
    if (r) m.set(id, r.name);
  }
  return m;
}
const ref = (m: Map<string, string>, id: string | null): PersonRef | null => (id && m.has(id) ? { id, name: m.get(id)! } : null);

function toWins(workspaceId: string, rows: Row[]): Win[] {
  const nm = names(workspaceId, rows.flatMap((r) => [r.acknowledged_by_person_id, r.question_by_person_id]));
  return rows.map((r) => ({
    id: r.id,
    personId: r.person_id,
    title: r.title,
    description: r.description,
    evidenceUrls: json<string[]>(r.evidence_urls_json, []),
    evidenceRefs: json<WinRef[]>(r.evidence_refs_json, []),
    occurredOn: r.occurred_on,
    category: r.category,
    status: r.status,
    feedOptIn: !!r.feed_opt_in,
    acknowledgedBy: ref(nm, r.acknowledged_by_person_id),
    acknowledgedAt: r.acknowledged_at,
    question: r.question_text,
    questionBy: ref(nm, r.question_by_person_id),
    questionAt: r.question_at,
    createdAt: r.created_at,
  }));
}

const getRow = (workspaceId: string, id: string) => db().prepare("SELECT * FROM wins WHERE id = ? AND workspace_id = ?").get(id, workspaceId) as Row | undefined;

function cleanUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (!s || s.length > 2000) return null;
  try {
    const u = new URL(s);
    return u.protocol === "https:" && u.hostname.includes(".") ? u.toString() : null;
  } catch {
    return null;
  }
}

// A task or pull request reference counts only if it exists in this org AND is linked to this person.
function refIsTheirs(workspaceId: string, personId: string, r: WinRef): boolean {
  const d = db();
  if (r?.kind === "task" && typeof r.source === "string" && typeof r.externalId === "string")
    return !!d.prepare("SELECT 1 FROM tasks t JOIN identities i ON i.id = t.identity_id WHERE t.workspace_id = ? AND t.source = ? AND t.external_id = ? AND i.person_id = ? LIMIT 1").get(workspaceId, r.source, r.externalId, personId);
  if (r?.kind === "pr" && typeof r.repo === "string" && Number.isInteger(r.number))
    return !!d.prepare("SELECT 1 FROM pull_requests p JOIN identities i ON i.id = p.identity_id WHERE p.workspace_id = ? AND lower(p.repo) = lower(?) AND p.number = ? AND i.person_id = ? LIMIT 1").get(workspaceId, r.repo, r.number, personId);
  return false;
}

const validDay = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

// Logs a win for the signed-in person. Throws RecognitionError (400) when the input or the evidence is not acceptable.
export function logWin(ctx: AccessCtx, input: WinInput, now = Date.now()): Win {
  if (!ctx.personId) throw new RecognitionError("Your login is not linked to a person yet, so there is nobody to log a win for.");
  const title = typeof input.title === "string" ? input.title.replace(/\s+/g, " ").trim() : "";
  if (title.length < 3 || title.length > 140) throw new RecognitionError("Give the win a short title (3 to 140 characters).");
  const description = typeof input.description === "string" ? input.description.trim() : "";
  if (description.length > 2000) throw new RecognitionError("The description is too long (at most 2000 characters).");
  if (!validDay(input.occurredOn)) throw new RecognitionError("Say when it happened, as a date (YYYY-MM-DD).");
  if (Date.parse(`${input.occurredOn}T00:00:00Z`) > now + DAY) throw new RecognitionError("A win cannot be dated in the future.");
  const category = input.category === undefined ? "other" : String(input.category);
  if (!(WIN_CATEGORIES as readonly string[]).includes(category)) throw new RecognitionError(`Unknown category. Use one of: ${WIN_CATEGORIES.join(", ")}.`);

  const rawUrls = Array.isArray(input.evidenceUrls) ? input.evidenceUrls : [];
  const rawRefs = Array.isArray(input.evidenceRefs) ? input.evidenceRefs : [];
  if (rawUrls.length > MAX_URLS || rawRefs.length > MAX_REFS) throw new RecognitionError("Too many pieces of evidence.");
  const urls: string[] = [];
  for (const u of rawUrls) {
    const c = cleanUrl(u);
    if (!c) throw new RecognitionError(`"${String(u).slice(0, 60)}" is not a web link (it must start with https://).`);
    if (!urls.includes(c)) urls.push(c);
  }
  const refs: WinRef[] = [];
  for (const r of rawRefs) {
    if (!refIsTheirs(ctx.workspaceId, ctx.personId, r)) throw new RecognitionError("A linked task or pull request was not found among your own work. Check the reference, or paste a link instead.");
    refs.push(r.kind === "task" ? { kind: "task", source: r.source, externalId: r.externalId } : { kind: "pr", repo: r.repo, number: r.number });
  }
  if (!urls.length && !refs.length) throw new RecognitionError("Add evidence: a link to the work, or a task or pull request of yours. A win without evidence cannot be saved.");

  const id = randomUUID();
  db()
    .prepare("INSERT INTO wins (id, workspace_id, person_id, title, description, evidence_urls_json, evidence_refs_json, occurred_on, category, status, feed_opt_in, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'logged', ?, ?)")
    .run(id, ctx.workspaceId, ctx.personId, title, description, JSON.stringify(urls), JSON.stringify(refs), input.occurredOn, category, input.feedOptIn ? 1 : 0, now);
  audit(ctx.workspaceId, ctx.userId, "win.create", { kind: "win", id }, { person: ctx.personId, category, evidence: urls.length + refs.length }, now);
  return toWins(ctx.workspaceId, [getRow(ctx.workspaceId, id)!])[0];
}

// A person's wins that this login may read (themself, their chain, HR, leadership, admins).
export function winsFor(ctx: AccessCtx, personId: string): Win[] {
  assertCanViewPerson(ctx, personId);
  return toWins(ctx.workspaceId, db().prepare("SELECT * FROM wins WHERE workspace_id = ? AND person_id = ? ORDER BY occurred_on DESC, created_at DESC, id").all(ctx.workspaceId, personId) as Row[]);
}

// Wins from the people this manager leads that have no decision yet (not acknowledged), oldest first.
export function winsToAcknowledge(ctx: AccessCtx): Win[] {
  if (!ctx.personId || !has(ctx, "manager")) return [];
  const mine = reportsOf(ctx.workspaceId, ctx.personId);
  const rows = (db().prepare("SELECT * FROM wins WHERE workspace_id = ? AND status IN ('logged', 'question') ORDER BY created_at, id").all(ctx.workspaceId) as Row[]).filter((r) => mine.has(r.person_id));
  return toWins(ctx.workspaceId, rows);
}

// Acknowledged wins whose person opted in: the only wins the org feed may show. Newest first.
export function feedWins(workspaceId: string, limit = 50): Win[] {
  return toWins(workspaceId, db().prepare("SELECT * FROM wins WHERE workspace_id = ? AND status = 'acknowledged' AND feed_opt_in = 1 ORDER BY acknowledged_at DESC, id LIMIT ?").all(workspaceId, Math.min(limit, 200)) as Row[]);
}

export function actOnWin(ctx: AccessCtx, id: string, input: WinAction, now = Date.now()): Win {
  const w = getRow(ctx.workspaceId, id);
  if (!w) throw new RecognitionError("Win not found.", 404);
  try {
    assertCanViewPerson(ctx, w.person_id);
  } catch {
    throw new RecognitionError("Win not found.", 404);
  }
  const subject = { kind: "win", id };
  const d = db();
  if (input.action === "feed") {
    if (ctx.personId !== w.person_id) throw new RecognitionError("Only the person who logged a win can choose whether it goes to the feed.", 403);
    d.prepare("UPDATE wins SET feed_opt_in = ? WHERE id = ?").run(input.feedOptIn ? 1 : 0, id);
    audit(ctx.workspaceId, ctx.userId, "win.feed", subject, { optIn: !!input.feedOptIn }, now);
  } else if (input.action === "acknowledge" || input.action === "question") {
    // the person's own manager chain decides; nobody acknowledges their own win, and HR / leadership only read
    const isManager = !!ctx.personId && ctx.personId !== w.person_id && has(ctx, "manager") && reportsOf(ctx.workspaceId, ctx.personId).has(w.person_id);
    if (!isManager) throw new RecognitionError("Only the person's manager can acknowledge a win or ask about it.", 403);
    if (input.action === "acknowledge") {
      d.prepare("UPDATE wins SET status = 'acknowledged', acknowledged_by_person_id = ?, acknowledged_at = ? WHERE id = ?").run(ctx.personId, now, id);
      audit(ctx.workspaceId, ctx.userId, "win.acknowledge", subject, { person: w.person_id }, now);
    } else {
      const q = typeof input.text === "string" ? input.text.replace(/\s+/g, " ").trim() : "";
      if (q.length < 3 || q.length > 500) throw new RecognitionError("Write your question (3 to 500 characters).");
      d.prepare("UPDATE wins SET status = 'question', question_text = ?, question_by_person_id = ?, question_at = ? WHERE id = ?").run(q, ctx.personId, now, id);
      audit(ctx.workspaceId, ctx.userId, "win.question", subject, { person: w.person_id }, now);
    }
  } else {
    throw new RecognitionError("Unknown action. Use acknowledge, question or feed.");
  }
  return toWins(ctx.workspaceId, [getRow(ctx.workspaceId, id)!])[0];
}
