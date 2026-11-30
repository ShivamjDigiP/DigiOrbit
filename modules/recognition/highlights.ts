import { randomUUID } from "node:crypto";
import { db, tx } from "@/lib/db";
import { audit } from "@/modules/audit";
import type { AccessCtx } from "@/modules/identity/access";
import { assertCanViewPerson } from "@/modules/identity/policy";
import type { Candidate } from "./detectors";
import { assertHr, canReviewHighlight, filterVisible, highlightVisibility, RecognitionError } from "./visibility";
import { RULE_LABEL, type ConfirmedHighlight, type Evidence, type HighlightRow, type PersonRef, type QueueHighlight, type ReviewAction, type RuleKey } from "./types";

const DAY = 86_400_000;
export const ESCALATE_AFTER_DAYS = 7;
export const STALE_AFTER_DAYS = 14;
const MAX_TEXT = 400;
const MAX_REASON = 300;
// Judging words never go into a highlight a person will read (same rule as the screens: no scores, ranks, streaks).
const JUDGING = /\b(scores?|scored|scoring|rank|ranks|ranked|ranking|rankings|rating|ratings|rated|leaderboard|least active|top performers?|best performers?|worst performers?|streaks?|impact points)\b/i;

const emptyEvidence: Evidence = { items: [], facts: {} };
const parseEvidence = (s: string): Evidence => {
  try {
    const v = JSON.parse(s) as Partial<Evidence>;
    return { items: Array.isArray(v.items) ? v.items : [], facts: v.facts && typeof v.facts === "object" ? v.facts : {} };
  } catch {
    return emptyEvidence;
  }
};

// ---------------------------------------------------------------- who reviews

// The Team Lead if the person has one (a 'lead' line), otherwise the direct manager. Null when they have neither.
export function reviewerFor(workspaceId: string, personId: string): string | null {
  const r = db()
    .prepare("SELECT manager_person_id FROM reporting_lines WHERE workspace_id = ? AND person_id = ? AND valid_to IS NULL AND kind IN ('lead', 'line') ORDER BY CASE kind WHEN 'lead' THEN 0 ELSE 1 END LIMIT 1")
    .get(workspaceId, personId) as { manager_person_id: string } | undefined;
  return r?.manager_person_id ?? null;
}

// The next manager up from someone: their direct manager.
export function managerOf(workspaceId: string, personId: string): string | null {
  const r = db().prepare("SELECT manager_person_id FROM reporting_lines WHERE workspace_id = ? AND person_id = ? AND valid_to IS NULL AND kind = 'line' LIMIT 1").get(workspaceId, personId) as { manager_person_id: string } | undefined;
  return r?.manager_person_id ?? null;
}

// ---------------------------------------------------------------- escalation (pure core, unit-tested with injected time)

export type EscalationState = { status: HighlightRow["status"]; clockStart: number; snoozedUntil: number | null; escalationLevel: number; staleAt: number | null };
export type EscalationStep = "escalate" | "stale";

// What is due for an open highlight at `now`: after 7 days with no decision it goes to the next manager up; after 14 days
// it is listed as stale for HR. Never auto-publishes. A snooze pauses the clock (clockStart moves to the snooze end).
export function escalationSteps(s: EscalationState, now: number): EscalationStep[] {
  if (s.status === "confirmed" || s.status === "dismissed") return [];
  if (s.status === "snoozed" && s.snoozedUntil !== null && s.snoozedUntil > now) return [];
  const age = now - s.clockStart;
  const steps: EscalationStep[] = [];
  if (age >= ESCALATE_AFTER_DAYS * DAY && s.escalationLevel < 1) steps.push("escalate");
  if (age >= STALE_AFTER_DAYS * DAY && s.staleAt === null) steps.push("stale");
  return steps;
}

export function runEscalations(workspaceId: string, now = Date.now()): { escalated: number; stale: number } {
  const open = db().prepare("SELECT * FROM highlights WHERE workspace_id = ? AND status IN ('pending', 'snoozed')").all(workspaceId) as HighlightRow[];
  let escalated = 0;
  let stale = 0;
  for (const h of open) {
    // The reviewer is the person's CURRENT manager until it escalates: a changed manager (or a manager added later) takes over the open highlight.
    if (h.escalation_level === 0) {
      const current = reviewerFor(workspaceId, h.person_id);
      if (current && current !== h.reviewer_person_id && current !== h.person_id) {
        db().prepare("UPDATE highlights SET reviewer_person_id = ?, original_reviewer_person_id = ? WHERE id = ?").run(current, current, h.id);
        audit(workspaceId, null, "highlight.reassign", { kind: "highlight", id: h.id }, { rule: h.rule_key, from: h.reviewer_person_id, to: current }, now);
        h.reviewer_person_id = current;
      }
    }
    const steps = escalationSteps({ status: h.status, clockStart: h.clock_start, snoozedUntil: h.snoozed_until, escalationLevel: h.escalation_level, staleAt: h.stale_at }, now);
    for (const step of steps) {
      if (step === "escalate") {
        // A team lead's highlights go to the person's direct manager; a manager's go to their own manager. At the top of the chart it stays put.
        const next = [managerOf(workspaceId, h.person_id), h.reviewer_person_id ? managerOf(workspaceId, h.reviewer_person_id) : null].find((m) => m && m !== h.reviewer_person_id && m !== h.person_id) ?? null;
        const target = next ?? h.reviewer_person_id;
        db().prepare("UPDATE highlights SET reviewer_person_id = ?, escalation_level = 1, escalated_at = ? WHERE id = ?").run(target, now, h.id);
        audit(workspaceId, null, "highlight.escalate", { kind: "highlight", id: h.id }, { rule: h.rule_key, from: h.reviewer_person_id, to: target }, now);
        escalated++;
      } else {
        db().prepare("UPDATE highlights SET stale_at = ? WHERE id = ?").run(now, h.id);
        audit(workspaceId, null, "highlight.stale", { kind: "highlight", id: h.id }, { rule: h.rule_key }, now);
        stale++;
      }
    }
  }
  return { escalated, stale };
}

// ---------------------------------------------------------------- creating

export type CreateResult = { created: boolean; id: string };

// Inserts a candidate as a PENDING highlight for the person's reviewer. The same event (same dedupe key) is never inserted twice.
export function createHighlight(workspaceId: string, personId: string, c: Candidate, opts: { text?: string; aiRunId?: string | null; now?: number } = {}): CreateResult {
  const d = db();
  const now = opts.now ?? Date.now();
  const existing = d.prepare("SELECT id FROM highlights WHERE workspace_id = ? AND person_id = ? AND dedupe_key = ?").get(workspaceId, personId, c.dedupeKey) as { id: string } | undefined;
  if (existing) return { created: false, id: existing.id };
  const reviewer = reviewerFor(workspaceId, personId);
  const id = randomUUID();
  const res = d
    .prepare(
      `INSERT OR IGNORE INTO highlights (id, workspace_id, person_id, rule_key, dedupe_key, status, evidence_json, draft_text, occurred_at, reviewer_person_id, original_reviewer_person_id, clock_start, ai_run_id, created_at)
       VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(id, workspaceId, personId, c.ruleKey, c.dedupeKey, JSON.stringify(c.evidence), opts.text ?? c.draftText, c.occurredAt, reviewer, reviewer, now, opts.aiRunId ?? null, now);
  if (!Number(res.changes)) {
    const again = d.prepare("SELECT id FROM highlights WHERE workspace_id = ? AND person_id = ? AND dedupe_key = ?").get(workspaceId, personId, c.dedupeKey) as { id: string };
    return { created: false, id: again.id };
  }
  return { created: true, id };
}

export const highlightExists = (workspaceId: string, personId: string, dedupeKey: string) => !!db().prepare("SELECT 1 FROM highlights WHERE workspace_id = ? AND person_id = ? AND dedupe_key = ?").get(workspaceId, personId, dedupeKey);

// ---------------------------------------------------------------- reading

function names(workspaceId: string, ids: (string | null)[]): Map<string, string> {
  const uniq = [...new Set(ids.filter((x): x is string => !!x))];
  const m = new Map<string, string>();
  const q = db().prepare("SELECT id, name FROM people WHERE id = ? AND workspace_id = ?");
  for (const id of uniq) {
    const r = q.get(id, workspaceId) as { id: string; name: string } | undefined;
    if (r) m.set(r.id, r.name);
  }
  return m;
}
const ref = (m: Map<string, string>, id: string | null): PersonRef | null => (id && m.has(id) ? { id, name: m.get(id)! } : null);

// Snoozed highlights whose time has passed are open again.
const effectiveStatus = (h: HighlightRow, now: number): HighlightRow["status"] => (h.status === "snoozed" && h.snoozed_until !== null && h.snoozed_until <= now ? "pending" : h.status);

function toQueue(ctx: AccessCtx, rows: HighlightRow[], now: number): QueueHighlight[] {
  const nm = names(ctx.workspaceId, rows.flatMap((r) => [r.person_id, r.reviewer_person_id]));
  const hr = ctx.access.includes("hr");
  return rows.map((h) => ({
    id: h.id,
    person: ref(nm, h.person_id) ?? { id: h.person_id, name: "Unknown" },
    ruleKey: h.rule_key,
    ruleLabel: RULE_LABEL[h.rule_key] ?? h.rule_key,
    status: effectiveStatus(h, now),
    draftText: h.draft_text,
    finalText: h.final_text,
    evidence: parseEvidence(h.evidence_json),
    occurredAt: h.occurred_at,
    createdAt: h.created_at,
    snoozedUntil: h.status === "snoozed" ? h.snoozed_until : null,
    escalatedAt: h.escalated_at,
    stale: h.stale_at !== null && (h.status === "pending" || h.status === "snoozed"),
    reviewer: ref(nm, h.reviewer_person_id),
    dismissReason: hr ? h.dismiss_reason : null,
    aiDrafted: h.ai_run_id !== null,
  }));
}

const getRow = (workspaceId: string, id: string) => db().prepare("SELECT * FROM highlights WHERE id = ? AND workspace_id = ?").get(id, workspaceId) as HighlightRow | undefined;

// The reviewer's queue: open highlights sent to this login (or escalated to them), oldest first.
export function reviewQueue(ctx: AccessCtx, now = Date.now()): QueueHighlight[] {
  if (!ctx.personId) return [];
  const rows = db()
    .prepare("SELECT * FROM highlights WHERE workspace_id = ? AND status IN ('pending', 'snoozed') AND (reviewer_person_id = ? OR original_reviewer_person_id = ?) ORDER BY created_at, id")
    .all(ctx.workspaceId, ctx.personId, ctx.personId) as HighlightRow[];
  return toQueue(ctx, filterVisible(ctx, rows), now);
}

// Confirmed highlights of one person that this login may read. The ONLY way another person's highlights reach a page or the AI.
export function confirmedFor(ctx: AccessCtx, personId: string): ConfirmedHighlight[] {
  assertCanViewPerson(ctx, personId);
  const rows = db().prepare("SELECT * FROM highlights WHERE workspace_id = ? AND person_id = ? AND status = 'confirmed' ORDER BY occurred_at DESC, id").all(ctx.workspaceId, personId) as HighlightRow[];
  const visible = filterVisible(ctx, rows);
  const nm = names(ctx.workspaceId, visible.map((r) => r.reviewed_by_person_id));
  return visible.map((h) => ({
    id: h.id,
    personId: h.person_id,
    ruleKey: h.rule_key,
    ruleLabel: RULE_LABEL[h.rule_key] ?? h.rule_key,
    text: h.final_text ?? h.draft_text,
    evidence: parseEvidence(h.evidence_json),
    occurredAt: h.occurred_at,
    confirmedAt: h.reviewed_at ?? h.created_at,
    confirmedBy: ref(nm, h.reviewed_by_person_id),
  }));
}

// Confirmed highlights in a date range for one person (appraisal export, digests). Same visibility as confirmedFor.
export const confirmedBetween = (ctx: AccessCtx, personId: string, from: number, to: number) => confirmedFor(ctx, personId).filter((h) => h.occurredAt >= from && h.occurredAt <= to);

// HR audit: every highlight of every status, newest first. HR only.
export function hrAudit(ctx: AccessCtx, opts: { status?: HighlightRow["status"]; limit?: number } = {}, now = Date.now()): QueueHighlight[] {
  assertHr(ctx);
  const rows = (opts.status
    ? db().prepare("SELECT * FROM highlights WHERE workspace_id = ? AND status = ? ORDER BY created_at DESC, id LIMIT ?").all(ctx.workspaceId, opts.status, Math.min(opts.limit ?? 200, 500))
    : db().prepare("SELECT * FROM highlights WHERE workspace_id = ? ORDER BY created_at DESC, id LIMIT ?").all(ctx.workspaceId, Math.min(opts.limit ?? 200, 500))) as HighlightRow[];
  return toQueue(ctx, filterVisible(ctx, rows), now);
}

// HR's stale list: open for 14 days or more with no decision.
export function staleHighlights(ctx: AccessCtx, now = Date.now()): QueueHighlight[] {
  assertHr(ctx);
  const rows = db().prepare("SELECT * FROM highlights WHERE workspace_id = ? AND stale_at IS NOT NULL AND status IN ('pending', 'snoozed') ORDER BY created_at, id").all(ctx.workspaceId) as HighlightRow[];
  return toQueue(ctx, filterVisible(ctx, rows), now);
}

// HR: how often each rule's suggestions are dismissed and why, so rules can be tuned.
export function dismissReasonCounts(ctx: AccessCtx): { ruleKey: RuleKey; reason: string; count: number }[] {
  assertHr(ctx);
  return (db().prepare("SELECT rule_key, dismiss_reason AS reason, COUNT(*) AS n FROM highlights WHERE workspace_id = ? AND status = 'dismissed' GROUP BY rule_key, dismiss_reason ORDER BY rule_key, n DESC").all(ctx.workspaceId) as { rule_key: RuleKey; reason: string; n: number }[]).map((r) => ({ ruleKey: r.rule_key, reason: r.reason ?? "", count: Number(r.n) }));
}

// ---------------------------------------------------------------- deciding

function cleanText(raw: unknown, what: string, max: number): string {
  const t = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
  if (t.length < 3) throw new RecognitionError(`Please write the ${what}.`);
  if (t.length > max) throw new RecognitionError(`The ${what} is too long (at most ${max} characters).`);
  if (JUDGING.test(t)) throw new RecognitionError(`The ${what} cannot score, rank or rate people. Describe what they did.`);
  return t;
}

export function reviewHighlight(ctx: AccessCtx, id: string, input: ReviewAction, now = Date.now()): QueueHighlight {
  const h = getRow(ctx.workspaceId, id);
  // a highlight you may not see does not exist as far as you can tell
  if (!h || !highlightVisibility(ctx)(h)) throw new RecognitionError("Highlight not found.", 404);
  if (h.status === "confirmed" || h.status === "dismissed") throw new RecognitionError("This highlight has already been decided.");
  if (!canReviewHighlight(ctx, h)) throw new RecognitionError("Only the reviewer can decide this highlight.", 403);
  const subject = { kind: "highlight", id };
  const d = db();
  const detail = { rule: h.rule_key, person: h.person_id, escalated: h.escalation_level > 0 };

  tx(() => {
    switch (input.action) {
      case "confirm": {
        d.prepare("UPDATE highlights SET status = 'confirmed', final_text = COALESCE(final_text, draft_text), reviewed_at = ?, reviewed_by_person_id = ?, snoozed_until = NULL, stale_at = NULL WHERE id = ?").run(now, ctx.personId, id);
        audit(ctx.workspaceId, ctx.userId, "highlight.confirm", subject, detail, now);
        break;
      }
      case "edit": {
        const text = cleanText(input.text, "highlight text", MAX_TEXT);
        const confirm = input.confirm !== false;
        if (confirm) d.prepare("UPDATE highlights SET status = 'confirmed', final_text = ?, reviewed_at = ?, reviewed_by_person_id = ?, snoozed_until = NULL, stale_at = NULL WHERE id = ?").run(text, now, ctx.personId, id);
        else d.prepare("UPDATE highlights SET final_text = ? WHERE id = ?").run(text, id);
        audit(ctx.workspaceId, ctx.userId, "highlight.edit", subject, { ...detail, confirmed: confirm, characters: text.length }, now);
        break;
      }
      case "dismiss": {
        const reason = cleanText(input.reason, "reason", MAX_REASON);
        d.prepare("UPDATE highlights SET status = 'dismissed', dismiss_reason = ?, reviewed_at = ?, reviewed_by_person_id = ?, snoozed_until = NULL WHERE id = ?").run(reason, now, ctx.personId, id);
        audit(ctx.workspaceId, ctx.userId, "highlight.dismiss", subject, { ...detail, reason }, now);
        break;
      }
      case "snooze": {
        const days = Math.min(30, Math.max(1, Math.floor(Number(input.days ?? 7)) || 7));
        const until = now + days * DAY;
        d.prepare("UPDATE highlights SET status = 'snoozed', snoozed_until = ?, clock_start = ?, stale_at = NULL WHERE id = ?").run(until, until, id);
        audit(ctx.workspaceId, ctx.userId, "highlight.snooze", subject, { ...detail, days }, now);
        break;
      }
      default:
        throw new RecognitionError("Unknown action. Use confirm, edit, dismiss or snooze.");
    }
  });
  return toQueue(ctx, [getRow(ctx.workspaceId, id)!], now)[0];
}
