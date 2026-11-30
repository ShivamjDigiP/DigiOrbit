import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { loadDataset } from "@/lib/analytics/load";
import { listProjectDefs } from "@/lib/platform/projects";
import { audit } from "@/modules/audit";
import type { AccessCtx } from "@/modules/identity/access";
import { enqueue, registerHandler, type Job } from "@/modules/jobs";
import { listRoleTemplates } from "@/modules/people/templates";
import { DEFAULT_HOURS, detectPerson, type WorkHours, type WorkloadCandidate } from "./detectors";
import { addMeetingDetections, meetingRulesApply } from "./detectors-meetings";
import { polishDraft } from "./draft";
import { createHighlight, highlightExists, managerOf, runEscalations } from "./highlights";
import { RULE_KEYS, type Evidence, type PersonRef, type RunSummary, type WorkloadNote } from "./types";

// The detector job: for each person, find candidates from their own work, de-duplicate, draft, and file them as PENDING for
// their reviewer. Then escalate what has waited. Safe to run any number of times: the same event never makes two highlights.

export const DETECT_JOB = "recognition.detect";
const DEFAULT_DAYS = 30;

export const orgHours = (): WorkHours => ({ ...DEFAULT_HOURS, timeZone: process.env.DIGIORBIT_TZ || DEFAULT_HOURS.timeZone });

export type RunOpts = { personIds?: ReadonlySet<string> | null; days?: number; now?: number; hours?: WorkHours };

export async function runDetectors(workspaceId: string, opts: RunOpts = {}): Promise<RunSummary> {
  const now = opts.now ?? Date.now();
  const days = opts.days && opts.days > 0 ? Math.min(opts.days, 365) : DEFAULT_DAYS;
  const ds = loadDataset(workspaceId);
  const projects = listProjectDefs(workspaceId);
  const templates = new Map(listRoleTemplates(workspaceId).map((t) => [t.key, new Set(t.highlightRules)]));
  const summary: RunSummary = { people: 0, created: 0, alreadyHad: 0, workloadNotes: 0, escalated: 0, stale: 0 };

  for (const p of ds.people) {
    if (opts.personIds && !opts.personIds.has(p.id)) continue;
    const rules = templates.get(p.role ?? "developer") ?? new Set<string>(RULE_KEYS); // no role set yet: treated as a developer
    if (!rules.size && !meetingRulesApply(p.role, rules)) continue;
    summary.people++;
    const found = detectPerson(ds, p.id, now, days, { rules, hours: opts.hours ?? orgHours(), projects });
    addMeetingDetections(found, workspaceId, p, rules, now, days, opts.hours ?? orgHours());
    for (const c of found.candidates) {
      if (highlightExists(workspaceId, p.id, c.dedupeKey)) {
        summary.alreadyHad++; // no AI call for something already filed
        continue;
      }
      const polished = await polishDraft(workspaceId, c);
      const r = createHighlight(workspaceId, p.id, c, { text: polished.text, aiRunId: polished.runId, now });
      if (r.created) summary.created++;
      else summary.alreadyHad++;
    }
    for (const n of found.workloadNotes) if (saveWorkloadNote(workspaceId, p.id, n, now)) summary.workloadNotes++;
  }

  const esc = runEscalations(workspaceId, now);
  summary.escalated = esc.escalated;
  summary.stale = esc.stale;
  audit(workspaceId, null, "recognition.run", null, { ...summary, days }, now);
  return summary;
}

// A repeated off-hours pattern goes to the person's direct manager only. No manager, no note (nobody else may see it).
function saveWorkloadNote(workspaceId: string, personId: string, n: WorkloadCandidate, now: number): boolean {
  const manager = managerOf(workspaceId, personId);
  if (!manager) return false;
  const res = db()
    .prepare("INSERT OR IGNORE INTO workload_notes (id, workspace_id, person_id, manager_person_id, rule_key, dedupe_key, summary, evidence_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(randomUUID(), workspaceId, personId, manager, n.ruleKey, n.dedupeKey, n.summary, JSON.stringify(n.evidence), now);
  return Number(res.changes) > 0;
}

// Private notes for the signed-in manager about their direct reports. Nobody else reads these: not the person, not HR.
export function workloadNotesFor(ctx: AccessCtx): WorkloadNote[] {
  if (!ctx.personId) return [];
  const rows = db().prepare("SELECT n.*, p.name FROM workload_notes n JOIN people p ON p.id = n.person_id WHERE n.workspace_id = ? AND n.manager_person_id = ? ORDER BY n.created_at DESC, n.id").all(ctx.workspaceId, ctx.personId) as { id: string; person_id: string; name: string; summary: string; evidence_json: string; created_at: number; seen_at: number | null }[];
  return rows.map((r) => {
    const person: PersonRef = { id: r.person_id, name: r.name };
    let evidence: Evidence = { items: [], facts: {} };
    try {
      evidence = JSON.parse(r.evidence_json);
    } catch {
      // keep the empty evidence
    }
    return { id: r.id, person, summary: r.summary, evidence, createdAt: r.created_at, seenAt: r.seen_at };
  });
}

registerHandler(DETECT_JOB, async (job: Job) => {
  const days = typeof job.payload.days === "number" ? job.payload.days : undefined;
  const personIds = Array.isArray(job.payload.personIds) ? new Set(job.payload.personIds as string[]) : null;
  return runDetectors(job.workspaceId, { days, personIds });
});

export const detectDedupeKey = (now: number) => `recognition:${new Date(now).toISOString().slice(0, 10)}`;

// Queues the nightly run for every org (once per day per org). The jobs worker calls this on its schedule tick.
export function scheduleRecognition(now = Date.now()): string[] {
  const queued: string[] = [];
  const dayStart = Date.parse(`${new Date(now).toISOString().slice(0, 10)}T00:00:00Z`);
  for (const w of db().prepare("SELECT id FROM workspaces").all() as { id: string }[]) {
    if (db().prepare("SELECT 1 FROM jobs WHERE workspace_id = ? AND kind = ? AND created_at >= ? LIMIT 1").get(w.id, DETECT_JOB, dayStart)) continue; // already queued or run today
    const j = enqueue(w.id, DETECT_JOB, {}, { dedupeKey: detectDedupeKey(now), maxAttempts: 2, now });
    if (!j.deduped) queued.push(j.id);
  }
  return queued;
}
