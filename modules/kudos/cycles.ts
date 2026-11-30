import { createHash, randomUUID } from "node:crypto";
import { db, tx } from "@/lib/db";
import { audit } from "@/modules/audit";
import type { AccessCtx } from "@/modules/identity/access";
import { Forbidden, assertCanViewPerson, canViewPerson } from "@/modules/identity/policy";
import { seesTeam } from "@/modules/identity/policy";
import { canManageCycles } from "./cycle-access";
import { KudosError, cleanUrls, safeJson } from "./errors";
import { activePerson, personNames } from "./org";
import type {
  BlindNomination, CycleDetailResponse, CycleKind, CycleListResponse, CycleStatus, CycleView, NominatedByEntry, NominatedByResponse, NominationOutcome, OwnNomination, RevealedNomination,
} from "./types";

// Nomination cycles: open -> closed -> shortlisted -> decided.
//   open         managers nominate (at most max_per_nominator each)
//   closed       nominations stop; the panel reads them BLIND (no nominee, no nominator) and picks a shortlist
//   shortlisted  the shortlist is final; names are revealed to HR and the panel; HR records outcomes
//   decided      outcomes announced: every nominee now has a "Nominated by" entry on their page, whatever the outcome
type Viewer = Pick<AccessCtx, "workspaceId" | "personId" | "access" | "userId">;
type CycleRow = {
  id: string; kind: CycleKind; title: string; period_label: string | null; status: CycleStatus; max_per_nominator: number; opens_at: number; closes_at: number | null;
  created_by: string | null; created_at: number; closed_at: number | null; shortlisted_at: number | null; decided_at: number | null;
};
type NomRow = {
  id: string; cycle_id: string; nominee_person_id: string; nominator_person_id: string; citation: string; evidence_json: string; shortlisted: number;
  outcome: NominationOutcome | null; outcome_note: string | null; decided_by: string | null; decided_at: number | null; created_at: number;
};

const KINDS: CycleKind[] = ["spotlight", "orbit"];
const OUTCOMES: NominationOutcome[] = ["selected", "special_mention", "not_selected"];
export const DEFAULT_MAX_PER_NOMINATOR = 2;

function cycleRow(ws: string, id: string): CycleRow {
  const r = db().prepare("SELECT * FROM cycles WHERE id = ? AND workspace_id = ?").get(id, ws) as CycleRow | undefined;
  if (!r) throw new KudosError("No such nomination cycle.", 404);
  return r;
}

const isPanelMember = (ws: string, cycleId: string, personId: string | null) => !!personId && !!db().prepare("SELECT 1 FROM cycle_panel WHERE cycle_id = ? AND workspace_id = ? AND person_id = ?").get(cycleId, ws, personId);

// A cycle past its closing time stops taking nominations even before someone presses close.
const acceptsNominations = (c: CycleRow, now: number) => c.status === "open" && (c.closes_at === null || now <= c.closes_at);

function viewOf(v: Viewer, c: CycleRow, now: number): CycleView {
  const ws = v.workspaceId;
  const manage = canManageCycles(v);
  const panel = isPanelMember(ws, c.id, v.personId);
  const canNominate = !!v.personId && seesTeam(v as AccessCtx);
  const made = v.personId ? (db().prepare("SELECT COUNT(*) AS n FROM nominations WHERE cycle_id = ? AND nominator_person_id = ?").get(c.id, v.personId) as { n: number }).n : 0;
  const count = manage || panel ? (db().prepare("SELECT COUNT(*) AS n FROM nominations WHERE cycle_id = ?").get(c.id) as { n: number }).n : null;
  return {
    id: c.id, kind: c.kind, title: c.title, periodLabel: c.period_label, status: c.status, maxPerNominator: c.max_per_nominator, opensAt: c.opens_at, closesAt: c.closes_at,
    closedAt: c.closed_at, shortlistedAt: c.shortlisted_at, decidedAt: c.decided_at, canManage: manage, isPanel: panel,
    mine: canNominate ? { made, remaining: Math.max(0, c.max_per_nominator - made), canNominate: acceptsNominations(c, now) && made < c.max_per_nominator } : null,
    nominationCount: count,
  };
}

export function listCycles(v: Viewer, now = Date.now()): CycleListResponse {
  const rows = db().prepare("SELECT * FROM cycles WHERE workspace_id = ? ORDER BY created_at DESC, id DESC").all(v.workspaceId) as CycleRow[];
  return { cycles: rows.map((c) => viewOf(v, c, now)), canManage: canManageCycles(v) };
}

export function createCycle(ctx: AccessCtx, input: { kind?: unknown; title?: unknown; periodLabel?: unknown; closesAt?: unknown; maxPerNominator?: unknown; panelPersonIds?: unknown }, now = Date.now()): CycleView {
  if (!canManageCycles(ctx)) throw new Forbidden("Only HR, leadership and admins can open a nomination cycle.");
  const kind = input.kind as CycleKind;
  if (!KINDS.includes(kind)) throw new KudosError("The kind must be spotlight (monthly) or orbit (quarterly).");
  const title = typeof input.title === "string" ? input.title.trim() : "";
  if (!title || title.length > 120) throw new KudosError("Give the cycle a title of up to 120 characters.");
  const period = typeof input.periodLabel === "string" && input.periodLabel.trim() ? input.periodLabel.trim().slice(0, 60) : null;
  let closesAt: number | null = null;
  if (input.closesAt !== undefined && input.closesAt !== null && input.closesAt !== "") {
    closesAt = typeof input.closesAt === "number" ? input.closesAt : Date.parse(String(input.closesAt));
    if (!Number.isFinite(closesAt) || closesAt <= now) throw new KudosError("The closing time must be in the future.");
  }
  const max = input.maxPerNominator === undefined ? DEFAULT_MAX_PER_NOMINATOR : Number(input.maxPerNominator);
  if (!Number.isInteger(max) || max < 1 || max > 20) throw new KudosError("Nominations per manager must be a whole number from 1 to 20.");
  const id = randomUUID();
  tx(() => {
    db().prepare("INSERT INTO cycles (id, workspace_id, kind, title, period_label, status, max_per_nominator, opens_at, closes_at, created_by, created_at) VALUES (?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?)").run(id, ctx.workspaceId, kind, title, period, max, now, closesAt, ctx.userId, now);
    if (input.panelPersonIds !== undefined) writePanel(ctx.workspaceId, id, input.panelPersonIds);
  });
  audit(ctx.workspaceId, ctx.userId, "cycle.open", { kind: "cycle", id }, { kind, title }, now);
  return viewOf(ctx, cycleRow(ctx.workspaceId, id), now);
}

function writePanel(ws: string, cycleId: string, raw: unknown) {
  if (!Array.isArray(raw) || raw.some((x) => typeof x !== "string")) throw new KudosError("The panel is a list of person ids.");
  const ids = [...new Set(raw as string[])];
  if (ids.length > 20) throw new KudosError("A panel has at most 20 members.");
  for (const id of ids) if (!activePerson(ws, id)) throw new KudosError("A panel member is not in this org.", 404);
  db().prepare("DELETE FROM cycle_panel WHERE cycle_id = ?").run(cycleId);
  for (const id of ids) db().prepare("INSERT INTO cycle_panel (cycle_id, workspace_id, person_id) VALUES (?, ?, ?)").run(cycleId, ws, id);
}

export function setPanel(ctx: AccessCtx, cycleId: string, personIds: unknown, now = Date.now()): CycleView {
  if (!canManageCycles(ctx)) throw new Forbidden("Only HR, leadership and admins can choose the panel.");
  const c = cycleRow(ctx.workspaceId, cycleId);
  if (c.status === "decided") throw new KudosError("This cycle is finished.", 409, "cycle_decided");
  tx(() => writePanel(ctx.workspaceId, cycleId, personIds));
  audit(ctx.workspaceId, ctx.userId, "cycle.panel", { kind: "cycle", id: cycleId }, { members: (personIds as string[]).length }, now);
  return viewOf(ctx, c, now);
}

export function closeCycle(ctx: AccessCtx, cycleId: string, now = Date.now()): CycleView {
  if (!canManageCycles(ctx)) throw new Forbidden("Only HR, leadership and admins can close a nomination cycle.");
  const c = cycleRow(ctx.workspaceId, cycleId);
  if (c.status !== "open") throw new KudosError("Only an open cycle can be closed.", 409, "not_open");
  db().prepare("UPDATE cycles SET status = 'closed', closed_at = ? WHERE id = ?").run(now, cycleId);
  audit(ctx.workspaceId, ctx.userId, "cycle.close", { kind: "cycle", id: cycleId }, undefined, now);
  return viewOf(ctx, cycleRow(ctx.workspaceId, cycleId), now);
}

// ---- nominating ----
export function nominate(ctx: AccessCtx, cycleId: string, input: { nomineePersonId?: unknown; citation?: unknown; evidenceUrls?: unknown }, now = Date.now()): OwnNomination {
  const ws = ctx.workspaceId;
  const me = ctx.personId;
  if (!me) throw new Forbidden("Your login is not linked to a person yet.");
  if (!seesTeam(ctx)) throw new Forbidden("Nominations are made by managers, HR and leadership.");
  const c = cycleRow(ws, cycleId);
  if (!acceptsNominations(c, now)) throw new KudosError("This cycle is not taking nominations.", 409, "cycle_closed");
  const nominee = typeof input.nomineePersonId === "string" ? input.nomineePersonId : "";
  if (!nominee) throw new KudosError("Choose who you are nominating.");
  if (nominee === me) throw new KudosError("You cannot nominate yourself.", 400, "self_nomination");
  if (!activePerson(ws, nominee) || !canViewPerson(ctx, nominee)) throw new Forbidden("You can nominate people in your own team (HR and leadership: anyone).");
  const citation = typeof input.citation === "string" ? input.citation.trim() : "";
  if (!citation) throw new KudosError("Write a citation: what did they do and why does it deserve recognition?", 400, "citation_required");
  if (citation.length > 1500) throw new KudosError("Keep the citation to 1500 characters or fewer.");
  const urls = cleanUrls(input.evidenceUrls, 8);
  const id = randomUUID();
  tx(() => {
    const d = db();
    const made = (d.prepare("SELECT COUNT(*) AS n FROM nominations WHERE cycle_id = ? AND nominator_person_id = ?").get(cycleId, me) as { n: number }).n;
    if (made >= c.max_per_nominator) throw new KudosError(`You can make at most ${c.max_per_nominator} nominations in this cycle.`, 429, "nomination_limit");
    if (d.prepare("SELECT 1 FROM nominations WHERE cycle_id = ? AND nominee_person_id = ? AND nominator_person_id = ?").get(cycleId, nominee, me)) throw new KudosError("You have already nominated this person in this cycle.", 409, "duplicate_nomination");
    d.prepare("INSERT INTO nominations (id, workspace_id, cycle_id, nominee_person_id, nominator_person_id, citation, evidence_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(id, ws, cycleId, nominee, me, citation, JSON.stringify(urls), now);
  });
  audit(ws, ctx.userId, "nomination.create", { kind: "cycle", id: cycleId }, { nominationId: id }, now); // never the citation text
  const n = db().prepare("SELECT * FROM nominations WHERE id = ?").get(id) as NomRow;
  return ownOf(n, personNames(ws, [nominee]), c);
}

const ownOf = (n: NomRow, names: Map<string, string>, c: CycleRow): OwnNomination => ({
  own: true, id: n.id, nomineePersonId: n.nominee_person_id, nomineeName: names.get(n.nominee_person_id) ?? "Someone", citation: n.citation, evidenceUrls: safeJson<string[]>(n.evidence_json, []),
  shortlisted: c.status === "shortlisted" || c.status === "decided" ? !!n.shortlisted : false, outcome: c.status === "decided" ? n.outcome : null,
});

// Blind order: stable, but unrelated to who nominated first or to names.
const blindKey = (cycleId: string, id: string) => createHash("sha256").update(`${cycleId}:${id}`).digest("hex");

export function cycleDetail(v: Viewer, cycleId: string, now = Date.now()): CycleDetailResponse {
  const ws = v.workspaceId;
  const c = cycleRow(ws, cycleId);
  const view = viewOf(v, c, now);
  const runs = view.canManage || view.isPanel;
  const all = db().prepare("SELECT * FROM nominations WHERE cycle_id = ?").all(cycleId) as NomRow[];
  const revealed = c.status === "shortlisted" || c.status === "decided";
  let nominations: CycleDetailResponse["nominations"] = [];
  if (runs && c.status === "closed") {
    nominations = [...all]
      .sort((a, b) => blindKey(cycleId, a.id).localeCompare(blindKey(cycleId, b.id)))
      .map((n, i): BlindNomination => ({ blind: true, id: n.id, label: `Nomination ${i + 1}`, citation: n.citation, evidenceUrls: safeJson<string[]>(n.evidence_json, []), shortlisted: !!n.shortlisted }));
  } else if (runs && revealed) {
    const names = personNames(ws, all.flatMap((n) => [n.nominee_person_id, n.nominator_person_id]));
    nominations = all
      .map((n) => ({ n, nominee: names.get(n.nominee_person_id) ?? "Someone" }))
      .sort((a, b) => a.nominee.localeCompare(b.nominee, undefined, { sensitivity: "base" }))
      .map(({ n, nominee }): RevealedNomination => ({
        blind: false, id: n.id, nomineePersonId: n.nominee_person_id, nomineeName: nominee, nominatedByPersonId: n.nominator_person_id, nominatedByName: names.get(n.nominator_person_id) ?? "Someone",
        citation: n.citation, evidenceUrls: safeJson<string[]>(n.evidence_json, []), shortlisted: !!n.shortlisted, outcome: n.outcome, outcomeNote: n.outcome_note,
      }));
  }
  const mineRows = v.personId ? all.filter((n) => n.nominator_person_id === v.personId) : [];
  const names2 = personNames(ws, mineRows.map((n) => n.nominee_person_id));
  const panelRows = runs ? (db().prepare("SELECT person_id FROM cycle_panel WHERE cycle_id = ?").all(cycleId) as { person_id: string }[]) : null;
  const pn = panelRows ? personNames(ws, panelRows.map((r) => r.person_id)) : null;
  return {
    cycle: view,
    panel: panelRows ? panelRows.map((r) => ({ personId: r.person_id, name: pn!.get(r.person_id) ?? "Someone" })).sort((a, b) => a.name.localeCompare(b.name)) : null,
    nominations,
    mine: mineRows.map((n) => ownOf(n, names2, c)),
  };
}

// ---- shortlist and decide ----
export function shortlist(ctx: AccessCtx, cycleId: string, input: { nominationIds?: unknown; finalize?: unknown }, now = Date.now()): CycleDetailResponse {
  const ws = ctx.workspaceId;
  const c = cycleRow(ws, cycleId);
  const manage = canManageCycles(ctx);
  if (!manage && !isPanelMember(ws, cycleId, ctx.personId)) throw new Forbidden("Only the panel, HR, leadership and admins can shortlist.");
  if (c.status !== "closed") throw new KudosError(c.status === "open" ? "Close the cycle before shortlisting." : "The shortlist is already final.", 409, c.status === "open" ? "still_open" : "shortlist_final");
  const ids = input.nominationIds;
  if (!Array.isArray(ids) || ids.some((x) => typeof x !== "string")) throw new KudosError("Send the nominations to shortlist as a list of ids.");
  const picks = [...new Set(ids as string[])];
  const known = new Set((db().prepare("SELECT id FROM nominations WHERE cycle_id = ?").all(cycleId) as { id: string }[]).map((r) => r.id));
  if (picks.some((id) => !known.has(id))) throw new KudosError("A nomination in the list is not in this cycle.", 404);
  const finalize = input.finalize === true;
  if (finalize && !manage) throw new Forbidden("Only HR, leadership and admins can make the shortlist final and reveal the names.");
  if (finalize && !picks.length) throw new KudosError("Shortlist at least one nomination before making the list final.", 400, "empty_shortlist");
  tx(() => {
    const d = db();
    d.prepare("UPDATE nominations SET shortlisted = 0 WHERE cycle_id = ?").run(cycleId);
    for (const id of picks) d.prepare("UPDATE nominations SET shortlisted = 1 WHERE id = ? AND cycle_id = ?").run(id, cycleId);
    if (finalize) d.prepare("UPDATE cycles SET status = 'shortlisted', shortlisted_at = ? WHERE id = ?").run(now, cycleId);
  });
  audit(ws, ctx.userId, finalize ? "cycle.shortlist_final" : "cycle.shortlist", { kind: "cycle", id: cycleId }, { picked: picks.length }, now);
  return cycleDetail(ctx, cycleId, now);
}

export type DecisionInput = { nominationId?: unknown; outcome?: unknown; note?: unknown };

// Records the outcome of every shortlisted nomination (all must be covered) and announces the cycle. Nominations that were not
// shortlisted are recorded as "not_selected": they keep their "Nominated by" entry like every other nomination.
export function decide(ctx: AccessCtx, cycleId: string, outcomes: unknown, now = Date.now()): CycleDetailResponse {
  const ws = ctx.workspaceId;
  if (!canManageCycles(ctx)) throw new Forbidden("Only HR, leadership and admins can decide a cycle.");
  const c = cycleRow(ws, cycleId);
  if (c.status !== "shortlisted") throw new KudosError(c.status === "decided" ? "This cycle is already decided." : "Make the shortlist final before deciding.", 409, c.status === "decided" ? "already_decided" : "not_shortlisted");
  if (!Array.isArray(outcomes)) throw new KudosError("Send the outcomes as a list.");
  const all = db().prepare("SELECT * FROM nominations WHERE cycle_id = ?").all(cycleId) as NomRow[];
  const byId = new Map(all.map((n) => [n.id, n]));
  const chosen = new Map<string, { outcome: NominationOutcome; note: string | null }>();
  for (const o of outcomes as DecisionInput[]) {
    const nid = typeof o?.nominationId === "string" ? o.nominationId : "";
    const n = byId.get(nid);
    if (!n) throw new KudosError("An outcome refers to a nomination that is not in this cycle.", 404);
    if (!n.shortlisted) throw new KudosError("Only shortlisted nominations get an outcome; the others are recorded as not selected.", 400, "not_shortlisted_nomination");
    if (!OUTCOMES.includes(o.outcome as NominationOutcome)) throw new KudosError("The outcome must be selected, special_mention or not_selected.");
    const note = typeof o.note === "string" && o.note.trim() ? o.note.trim().slice(0, 1000) : null;
    chosen.set(nid, { outcome: o.outcome as NominationOutcome, note });
  }
  const missing = all.filter((n) => n.shortlisted && !chosen.has(n.id));
  if (missing.length) throw new KudosError(`${missing.length} shortlisted nomination${missing.length === 1 ? " has" : "s have"} no outcome yet.`, 400, "outcomes_missing");
  tx(() => {
    const d = db();
    for (const n of all) {
      const o = chosen.get(n.id) ?? { outcome: "not_selected" as const, note: null };
      d.prepare("UPDATE nominations SET outcome = ?, outcome_note = ?, decided_by = ?, decided_at = ? WHERE id = ?").run(o.outcome, o.note, ctx.userId, now, n.id);
    }
    d.prepare("UPDATE cycles SET status = 'decided', decided_at = ? WHERE id = ?").run(now, cycleId);
  });
  const tally = { selected: 0, special_mention: 0, not_selected: 0 };
  for (const n of all) tally[chosen.get(n.id)?.outcome ?? "not_selected"]++;
  audit(ws, ctx.userId, "cycle.decide", { kind: "cycle", id: cycleId }, tally, now);
  return cycleDetail(ctx, cycleId, now);
}

// ---- "Nominated by" entries on a person ----
// Visible to the people who may view the person (assertCanViewPerson), once the cycle's names are revealed:
//   the person, their chain and HR/leadership/admins: after the outcome is announced (decided)
//   HR, leadership and admins also from the moment the shortlist is final
// A nominator always sees their own. Entries are kept whatever the outcome.
export function nominatedBy(ctx: AccessCtx, personId: string, range?: { from: number; to: number }): NominatedByEntry[] {
  assertCanViewPerson(ctx, personId);
  const ws = ctx.workspaceId;
  const rows = db()
    .prepare(
      `SELECT n.*, c.title, c.kind, c.period_label, c.status FROM nominations n JOIN cycles c ON c.id = n.cycle_id
       WHERE n.workspace_id = ? AND n.nominee_person_id = ? ORDER BY COALESCE(n.decided_at, n.created_at) DESC, n.id`,
    )
    .all(ws, personId) as (NomRow & { title: string; kind: CycleKind; period_label: string | null; status: CycleStatus })[];
  const hr = canManageCycles(ctx);
  const names = personNames(ws, rows.map((r) => r.nominator_person_id));
  return rows
    .filter((r) => {
      const t = r.decided_at ?? r.created_at;
      if (range && (t < range.from || t > range.to)) return false;
      if (r.status === "decided") return true;
      if (r.status === "shortlisted" && hr) return true;
      return r.nominator_person_id === ctx.personId;
    })
    .map((r) => ({
      nominationId: r.id, cycleId: r.cycle_id, cycleTitle: r.title, cycleKind: r.kind, periodLabel: r.period_label,
      nominatedByPersonId: r.nominator_person_id, nominatedByName: names.get(r.nominator_person_id) ?? "Someone", citation: r.citation, evidenceUrls: safeJson<string[]>(r.evidence_json, []),
      outcome: r.status === "decided" ? r.outcome : null, outcomeNote: r.status === "decided" ? r.outcome_note : null, decidedAt: r.decided_at,
    }));
}

export const nominatedByResponse = (ctx: AccessCtx, personId: string): NominatedByResponse => ({ personId, entries: nominatedBy(ctx, personId) });
