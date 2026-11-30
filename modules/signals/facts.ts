import { Lookups, canSeeKudos } from "@/modules/kudos/kudos";
import { db } from "@/lib/db";
import { analyzeTeam } from "@/lib/analytics/capability";
import { loadDataset } from "@/lib/analytics/load";
import { personWork } from "@/lib/analytics/personWork";
import { ALL_DAYS, type Dataset } from "@/lib/analytics/types";
import type { Period } from "@/lib/platform/params";
import { listProjectDefs } from "@/lib/platform/projects";
import { assertCanViewPerson } from "@/modules/identity/policy";
import type { AccessCtx } from "@/modules/identity/access";
import { listRoleTemplates, signalLabelFor, SIGNALS, type SectionKey, type SignalKey } from "@/modules/people/templates";
import { devSignals } from "./dev";
import { clientMeetingsFact, meetingFacts, meetingsApply, type MeetingFacts } from "./facts-meetings";

// The facts behind a person page, as ONE contract. Every fact is a plain count of real work with its evidence, never a
// score. The numbers are produced by the same functions the person page uses (personWork, devSignals, analyzeTeam), so
// they are equal to what the page shows. null = "not collected yet" (a source is not connected or not synced), never 0.

export type FactEvidence = { label: string; url: string };
export type FactExclusion = { label: string; count: number };

export type Fact = {
  key: SignalKey;
  label: string; // the role template's own name for it (or the default)
  value: number | null; // null = not collected yet
  unit: string; // "tasks", "commits", "pull requests", "reviews", "meetings", "versions", "wins", "kudos"
  howCounted: string; // one plain sentence
  evidence: FactEvidence[]; // newest first, capped; links to the task, pull request or commit
  exclusions: FactExclusion[]; // what was left out of the number, labelled, never silently hidden
  syncedAt: number | null; // when the source last synced (ms); null when there is no source yet
};

export type PersonFacts = {
  personId: string;
  name: string;
  roleKey: string | null;
  roleLabel: string | null;
  period: { from: number | null; to: number; days: number }; // days: 0 = everything on record
  facts: Fact[]; // in the role template's order; thin-data roles are never omitted
  sections: SectionKey[]; // the role template's person-page sections, in order
  thinData: boolean; // true = the tools say little about this role: wins and kudos tell the story
  logYourWinsHint: boolean; // true = suggest "log your wins" (BDE, HR, or nothing collected from the tools yet)
  syncedAt: number | null; // the most recent sync of any source behind these facts
  meetings?: MeetingFacts | null; // calendar figures, only for roles that carry them (BDE, client success, manager); null = no calendar synced yet
};

export class NotFound extends Error {
  status = 404;
  constructor(message = "Person not found.") {
    super(message);
  }
}

const MAX_EVIDENCE = 25;
// Signals that come from connected tools (as against wins and kudos, which people log in DigiOrbit itself).
const TOOL_SIGNALS: SignalKey[] = ["tasks.finished", "tasks.on_time", "tasks.open", "code.commits", "code.prs_merged", "code.reviews", "meetings.client", "design.versions"];
const THIN_ROLES = new Set(["bde", "hr"]);

// ---- sources ------------------------------------------------------------------------------------------------------
const hasTable = (name: string) => !!db().prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
const columnsOf = (table: string) => new Set((db().prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name));
const toMs = (v: unknown): number | null => {
  if (typeof v === "number") return v;
  if (typeof v === "string" && v) {
    const t = Date.parse(v);
    return Number.isNaN(t) ? null : t;
  }
  return null;
};
const urlsOf = (v: unknown): string[] => {
  try {
    const a = typeof v === "string" ? JSON.parse(v) : [];
    return Array.isArray(a) ? a.filter((u): u is string => typeof u === "string" && /^https?:\/\//.test(u)) : [];
  } catch {
    return [];
  }
};

// When each kind of source last synced.
function syncTimes(workspaceId: string) {
  const rows = db().prepare("SELECT provider, last_sync_at FROM integrations WHERE workspace_id = ? AND last_sync_at IS NOT NULL").all(workspaceId) as { provider: string; last_sync_at: number }[];
  const latest = (providers: string[]) => {
    const ts = rows.filter((r) => providers.includes(r.provider)).map((r) => r.last_sync_at);
    return ts.length ? Math.max(...ts) : null;
  };
  const connected = (providers: string[]) => !!db().prepare(`SELECT 1 FROM integrations WHERE workspace_id = ? AND provider IN (${providers.map(() => "?").join(",")}) LIMIT 1`).get(workspaceId, ...providers);
  return { tasks: latest(["clickup", "jira"]), code: latest(["github"]), tasksConnected: connected(["clickup", "jira"]), codeConnected: connected(["github"]) };
}

type Rec = { count: number; evidence: FactEvidence[] } | null;

// Wins and kudos arrive with the recognition and kudos modules. Until their tables exist the answer is null (not collected yet).
function winsFor(workspaceId: string, personId: string, from: number | null, to: number): Rec {
  if (!hasTable("wins")) return null;
  const cols = columnsOf("wins");
  if (!cols.has("person_id") || !cols.has("workspace_id")) return null;
  const rows = db().prepare("SELECT * FROM wins WHERE workspace_id = ? AND person_id = ?").all(workspaceId, personId) as Record<string, unknown>[];
  const inRange = rows.filter((r) => {
    const at = toMs(r.occurred_on) ?? toMs(r.created_at);
    return at === null || ((from === null || at >= from) && at <= to);
  });
  return {
    count: inRange.length,
    evidence: inRange.slice(0, MAX_EVIDENCE).flatMap((r) => {
      const url = urlsOf(r.evidence_urls_json)[0];
      return url ? [{ label: String(r.title ?? "Win"), url }] : [];
    }),
  };
}

function kudosFor(ctx: AccessCtx, workspaceId: string, personId: string, from: number | null, to: number): Rec {
  if (!hasTable("kudos")) return null;
  const cols = columnsOf("kudos");
  const who = cols.has("to_person_id") ? "to_person_id" : null;
  if (!who || !cols.has("workspace_id")) return null;
  const rows = db().prepare(`SELECT * FROM kudos WHERE workspace_id = ? AND ${who} = ?`).all(workspaceId, personId) as Record<string, unknown>[];
  // only the kudos THIS viewer may read (org / team / private rules); a hidden one is out of every feed
  const lookups = new Lookups(workspaceId);
  const visible = rows.filter((r) => !r.hidden_at && canSeeKudos(ctx, r as never, lookups));
  const inRange = visible.filter((r) => {
    const at = toMs(r.created_at);
    return at === null || ((from === null || at >= from) && at <= to);
  });
  return { count: inRange.length, evidence: inRange.slice(0, MAX_EVIDENCE).flatMap((r) => urlsOf(r.evidence_urls_json).slice(0, 1).map((url) => ({ label: String(r.message ?? "Kudos").slice(0, 80), url }))) };
}

// ---- the service --------------------------------------------------------------------------------------------------
// Default order for a person without a role set: what we can see of them.
const DEFAULT_SIGNALS: SignalKey[] = ["tasks.finished", "tasks.on_time", "tasks.open", "wins.logged", "kudos.received"];
const DEFAULT_CODE: SignalKey[] = ["code.commits", "code.prs_merged", "code.reviews"];

export function getPersonFacts(ctx: AccessCtx, personId: string, period: Period, preloaded?: Dataset): PersonFacts {
  assertCanViewPerson(ctx, personId); // self, their manager chain, HR, leadership. Throws 403.
  const ws = ctx.workspaceId;
  const ds = preloaded ?? loadDataset(ws);
  const card = analyzeTeam(ds, period.now, period.scoreDays).find((c) => c.person.id === personId);
  if (!card) throw new NotFound(); // inactive people have no page
  const projects = listProjectDefs(ws);
  const work = personWork(ds, personId, projects, period.now, period.days);
  const dev = devSignals(ds, personId, period.now, period.days, projects);
  const m = card.metrics.current;
  const times = syncTimes(ws);

  const role = card.person.role ?? null;
  const templates = listRoleTemplates(ws);
  const template = role ? templates.find((t) => t.key === role) ?? null : null;
  const keys: SignalKey[] = template ? template.signals : card.usesCode ? [...DEFAULT_SIGNALS.slice(0, 3), ...DEFAULT_CODE, ...DEFAULT_SIGNALS.slice(3)] : DEFAULT_SIGNALS;
  const labelOf = (k: SignalKey) => (template ? signalLabelFor(template, k) : SIGNALS[k]);

  const from = period.from ?? (period.days > 0 ? period.now - period.days * 86_400_000 : null);
  const taskEvidence = (done: boolean): FactEvidence[] =>
    work.tasks.items
      .filter((t) => (done ? t.doneAt !== undefined : t.doneAt === undefined) && t.url)
      .slice(0, MAX_EVIDENCE)
      .map((t) => ({ label: t.title, url: t.url! }));
  const noTasks = !times.tasksConnected && work.tasks.total === 0;
  const noCode = !dev.hasGitHubData && !times.codeConnected;
  const bulk = work.tasks.notCounted;

  const build = (k: SignalKey): Fact => {
    const base = { key: k, label: labelOf(k), evidence: [] as FactEvidence[], exclusions: [] as FactExclusion[] };
    switch (k) {
      case "tasks.finished":
        return { ...base, value: noTasks ? null : work.tasks.finished, unit: "tasks", howCounted: "Tasks assigned to this person that were finished in the period, as the task tool shows them.", evidence: taskEvidence(true), exclusions: bulk ? [{ label: "Closed by a bulk import: counted here, left out of on-time", count: bulk }] : [], syncedAt: times.tasks };
      case "tasks.on_time": {
        const onTime = m.onTimeRate === null ? null : Math.round(m.onTimeRate * m.withDueDate);
        return {
          ...base,
          value: noTasks ? null : onTime ?? 0,
          unit: "tasks",
          howCounted: `Finished tasks that had a due date and were done within a day of it${m.withDueDate ? `, out of ${m.withDueDate} that had a due date` : ""}.`,
          evidence: work.tasks.items.filter((t) => t.deadline === "on_time" && t.url).slice(0, MAX_EVIDENCE).map((t) => ({ label: t.title, url: t.url! })),
          exclusions: bulk ? [{ label: "Closed by a bulk import: their dates are not real", count: bulk }] : [],
          syncedAt: times.tasks,
        };
      }
      case "tasks.open":
        return { ...base, value: noTasks ? null : work.tasks.open, unit: "tasks", howCounted: "Tasks assigned to this person that are not finished right now.", evidence: taskEvidence(false), exclusions: [], syncedAt: times.tasks };
      case "code.commits":
        return { ...base, value: noCode ? null : work.code.commits, unit: "commits", howCounted: "Commits on GitHub attributed to this person in the period. Only the commit message and file count are stored, never the code.", evidence: work.code.commitItems.slice(0, MAX_EVIDENCE).map((c) => ({ label: c.message.split("\n")[0] || c.shortSha, url: c.url })), exclusions: work.code.mergeCommits ? [{ label: "Merge commits that only join branches (included above)", count: work.code.mergeCommits }] : [], syncedAt: times.code };
      case "code.prs_merged":
        return {
          ...base,
          value: noCode ? null : work.code.prsMerged,
          unit: "pull requests",
          howCounted: "Pull requests of their own work merged in the period.",
          evidence: dev.prsMerged.evidence.map((p) => ({ label: p.title, url: p.url })),
          exclusions: work.code.releaseMerges ? [{ label: "Release steps between long-lived branches (listed, not counted as their own)", count: work.code.releaseMerges }] : [],
          syncedAt: times.code,
        };
      case "code.reviews":
        return { ...base, value: noCode || !dev.reviewsGiven ? null : dev.reviewsGiven.reviews, unit: "reviews", howCounted: "Reviews submitted on other people's pull requests in the period.", evidence: (dev.reviewsGiven?.evidence ?? []).map((r) => ({ label: r.title, url: r.url })), exclusions: [], syncedAt: times.code };
      case "meetings.client":
        return { ...base, ...clientMeetingsFact(ws, personId, from, period.now) };
      case "design.versions":
        return { ...base, value: null, unit: "versions", howCounted: "Versions saved in connected design files. Only the version list is read, never the design contents.", syncedAt: null };
      case "wins.logged": {
        const r = winsFor(ws, personId, from, period.now);
        return { ...base, value: r ? r.count : null, unit: "wins", howCounted: "Wins this person logged themselves, each with evidence.", evidence: r?.evidence ?? [], syncedAt: null };
      }
      case "kudos.received": {
        const r = kudosFor(ctx, ws, personId, from, period.now);
        return { ...base, value: r ? r.count : null, unit: "kudos", howCounted: "Kudos from colleagues that you may read. Kudos a moderator hid are not counted.", evidence: r?.evidence ?? [], syncedAt: null };
      }
    }
  };

  const facts = keys.map(build);
  const toolFacts = facts.filter((f) => TOOL_SIGNALS.includes(f.key));
  const toolsSayLittle = toolFacts.length === 0 || toolFacts.every((f) => !f.value);
  const thin = !!role && THIN_ROLES.has(role);
  const syncedAt = [times.tasks, times.code].filter((t): t is number => t !== null);
  return {
    personId,
    name: card.person.name,
    roleKey: role,
    roleLabel: template?.label ?? null,
    period: { from: period.from ?? (period.days > 0 ? period.now - period.days * 86_400_000 : null), to: period.now, days: period.scoreDays >= ALL_DAYS ? 0 : period.days },
    facts,
    sections: template ? template.sections : ["summary", "tasks", "code", "projects", "activity", "recognition"],
    thinData: thin || toolsSayLittle,
    logYourWinsHint: thin || toolsSayLittle,
    syncedAt: syncedAt.length ? Math.max(...syncedAt) : null,
    ...(meetingsApply(role, keys) ? { meetings: meetingFacts(ws, personId, from, period.now) } : {}),
  };
}
