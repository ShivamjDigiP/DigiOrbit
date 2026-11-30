import { db } from "@/lib/db";
import type { AccessCtx } from "@/modules/identity/access";
import { DAY, personNames, requireHr, requireHrView } from "./org";
import { confirmedHighlights, hasHighlights, hasWins, pendingHighlights, reviewerCounts, winsOf } from "./recognition-read";
import type { CoveragePerson, CoverageReasonCode, CoverageResponse, CoverageSource, ReviewerRow, ReviewersResponse, StaleResponse } from "./types";

// The HR views. Coverage is read by HR, leadership and admins (requireHrView); the stale queue and reviewer audit by HR only (requireHr). They are lists and plain counts for follow-up:
// coverage is A to Z and lists EVERY active person; nothing here orders people by how much recognition they have.
export const STALE_DAYS = 14;
// roles whose work shows little in the tools (README Stage 2): they are listed as "thin data", never left out
const THIN_ROLES = new Set(["bde", "hr", "ba", "manager"]);
const REASON_TEXT: Record<CoverageReasonCode, string> = {
  review_waiting: "A highlight for this person is waiting for review.",
  thin_data_role: "Thin-data role: the tools show little of this work, so logged wins and kudos tell the story.",
  no_data: "No work data is linked to this person yet.",
  nothing_confirmed_yet: "Nothing has been confirmed, logged or sent for this person in this period.",
};

export type Last = { at: number; source: CoverageSource };

// The most recent recognition per person, from every source (confirmed highlight, acknowledged win, kudos received, nomination).
export function lastRecognitions(ws: string): Map<string, Last> {
  const d = db();
  const last = new Map<string, Last>();
  const bump = (id: string, at: number | null, source: CoverageSource) => {
    if (at === null) return;
    const cur = last.get(id);
    if (!cur || at > cur.at) last.set(id, { at, source });
  };
  for (const h of confirmedHighlights(ws)) bump(h.personId, h.at, "highlight");
  for (const w of winsOf(ws, { acknowledgedOnly: true })) bump(w.personId, w.at, "win");
  for (const k of d.prepare("SELECT to_person_id AS id, MAX(created_at) AS at FROM kudos WHERE workspace_id = ? AND hidden_at IS NULL GROUP BY to_person_id").all(ws) as { id: string; at: number }[]) bump(k.id, k.at, "kudos");
  // nominations are blind: they count only once their cycle is decided, and from the decision date
  for (const n of d.prepare("SELECT n.nominee_person_id AS id, MAX(COALESCE(n.decided_at, c.decided_at)) AS at FROM nominations n JOIN cycles c ON c.id = n.cycle_id WHERE n.workspace_id = ? AND c.status = 'decided' AND COALESCE(n.decided_at, c.decided_at) IS NOT NULL GROUP BY n.nominee_person_id").all(ws) as { id: string; at: number }[]) bump(n.id, n.at, "nomination");

  return last;
}

export function coverage(ctx: AccessCtx, now = Date.now()): CoverageResponse {
  requireHrView(ctx);
  const ws = ctx.workspaceId;
  const d = db();
  const people = d.prepare("SELECT id, name, role, team FROM people WHERE workspace_id = ? AND active = 1").all(ws) as { id: string; name: string; role: string | null; team: string | null }[];

  const last = lastRecognitions(ws);

  const waiting = new Set(pendingHighlights(ws, now).map((h) => h.personId));
  const withData = new Set(
    (
      d
        .prepare(
          `SELECT DISTINCT i.person_id AS id FROM identities i WHERE i.workspace_id = ? AND i.person_id IS NOT NULL AND (
             EXISTS (SELECT 1 FROM tasks t WHERE t.identity_id = i.id) OR EXISTS (SELECT 1 FROM commits c WHERE c.identity_id = i.id) OR EXISTS (SELECT 1 FROM pull_requests p WHERE p.identity_id = i.id))`,
        )
        .all(ws) as { id: string }[]
    ).map((r) => r.id),
  );

  const rows: CoveragePerson[] = people
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.id.localeCompare(b.id))
    .map((p) => {
      const l = last.get(p.id) ?? null;
      const age = l ? now - l.at : Infinity;
      const nothingIn: CoveragePerson["nothingIn"] = age > 90 * DAY ? 90 : age > 60 * DAY ? 60 : age > 30 * DAY ? 30 : null;
      let code: CoverageReasonCode | null = null;
      if (nothingIn !== null) {
        code = waiting.has(p.id) ? "review_waiting" : p.role && THIN_ROLES.has(p.role) ? "thin_data_role" : !withData.has(p.id) ? "no_data" : "nothing_confirmed_yet";
      }
      return { personId: p.id, name: p.name, role: p.role, team: p.team, lastRecognisedAt: l?.at ?? null, lastSource: l?.source ?? null, nothingIn, reason: code ? { code, text: REASON_TEXT[code] } : null };
    });
  // "nothing in 60 days" includes everyone who also has nothing in 90; the summary counts people per window
  const nothing = (days: 30 | 60 | 90) => rows.filter((r) => r.lastRecognisedAt === null || now - r.lastRecognisedAt > days * DAY).length;
  return { people: rows, summary: { activePeople: rows.length, nothingIn30: nothing(30), nothingIn60: nothing(60), nothingIn90: nothing(90) }, recognitionAvailable: hasHighlights() || hasWins(), asOf: now };
}

// Highlights still pending after 14 days: HR follows these up with the reviewer. Oldest first, because it is a work queue.
export function staleQueue(ctx: AccessCtx, now = Date.now()): StaleResponse {
  requireHr(ctx); // pending highlight text is for the reviewer and the HR audit only (D11)
  const ws = ctx.workspaceId;
  const stale = pendingHighlights(ws, now)
    .filter((h) => now - h.createdAt >= STALE_DAYS * DAY)
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  const names = personNames(ws, stale.flatMap((h) => [h.personId, ...(h.reviewerPersonId ? [h.reviewerPersonId] : [])]));
  return {
    items: stale.map((h) => ({
      highlightId: h.id, personId: h.personId, personName: names.get(h.personId) ?? "Someone", reviewerPersonId: h.reviewerPersonId, reviewerName: h.reviewerPersonId ? names.get(h.reviewerPersonId) ?? null : null,
      text: h.text, createdAt: h.createdAt, ageDays: Math.floor((now - h.createdAt) / DAY), escalatedAt: h.escalatedAt,
    })),
    thresholdDays: STALE_DAYS,
    recognitionAvailable: hasHighlights(),
    asOf: now,
  };
}

// Who is reviewing what: counts per reviewer, A to Z. Includes managers who have no highlights yet, so an empty queue is visible too.
export function reviewerSpread(ctx: AccessCtx, now = Date.now()): ReviewersResponse {
  requireHr(ctx); // dismissed counts are HR audit only (D11)
  const ws = ctx.workspaceId;
  const by = new Map<string, ReviewerRow>();
  const row = (id: string): ReviewerRow => by.get(id) ?? by.set(id, { personId: id, name: "", pending: 0, confirmed: 0, dismissed: 0, snoozed: 0, decided: 0 }).get(id)!;
  for (const c of reviewerCounts(ws, now)) {
    const r = row(c.reviewer);
    if (c.status === "pending") r.pending += c.n;
    else if (c.status === "snoozed") r.snoozed += c.n;
    else if (c.status === "confirmed") r.confirmed += c.n;
    else if (c.status === "dismissed") r.dismissed += c.n;
  }
  if (hasHighlights()) for (const m of db().prepare("SELECT DISTINCT r.manager_person_id AS id FROM reporting_lines r JOIN people p ON p.id = r.manager_person_id AND p.active = 1 WHERE r.workspace_id = ? AND r.valid_to IS NULL").all(ws) as { id: string }[]) row(m.id);
  const names = personNames(ws, [...by.keys()]);
  const reviewers = [...by.values()]
    .map((r) => ({ ...r, name: names.get(r.personId) ?? "Someone", decided: r.confirmed + r.dismissed }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.personId.localeCompare(b.personId));
  return { reviewers, recognitionAvailable: hasHighlights(), asOf: now };
}
