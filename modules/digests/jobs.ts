import { db } from "@/lib/db";
import { enqueue, registerHandler, type Job } from "@/modules/jobs";
import { DAY } from "@/modules/kudos/org";
import { weekStart } from "./build";
import { buildAndStore } from "./store";
import type { DigestKind } from "./types";

// The digest job: builds the stored digests for everyone in one org who has a login linked to a person.
//   "digests.build" payload { kinds?: DigestKind[], now?: number }
// scheduleDigestJobs(now) is meant to be called from the worker's scheduling tick (see modules/jobs/worker.ts): it queues each kind once
// per week when it is due, and never twice (a stored digest for that week means it is done). Delivery is in-app only: email is out of scope,
// and the existing push subscriptions are keyed by ClickUp user, not by person, so they are not used here.
export const DIGEST_JOB = "digests.build";
const KINDS: DigestKind[] = ["employee_week", "manager_monday"];

export type DigestJobResult = { employee: number; manager: number };

export function runDigestBuild(ws: string, kinds: DigestKind[] = KINDS, now = Date.now()): DigestJobResult {
  const people = db().prepare("SELECT DISTINCT m.person_id AS id FROM memberships m JOIN people p ON p.id = m.person_id AND p.workspace_id = m.workspace_id AND p.active = 1 WHERE m.workspace_id = ? AND m.person_id IS NOT NULL").all(ws) as { id: string }[];
  const out = { employee: 0, manager: 0 };
  for (const { id } of people) {
    if (kinds.includes("employee_week") && buildAndStore(ws, id, "employee_week", now)) out.employee++;
    if (kinds.includes("manager_monday") && buildAndStore(ws, id, "manager_monday", now)) out.manager++; // null for people with no reports
  }
  return out;
}

export function registerDigestJobs() {
  registerHandler(DIGEST_JOB, async (job: Job) => {
    const kinds = Array.isArray(job.payload.kinds) ? (job.payload.kinds as DigestKind[]).filter((k) => KINDS.includes(k)) : KINDS;
    return runDigestBuild(job.workspaceId, kinds, typeof job.payload.now === "number" ? job.payload.now : Date.now());
  });
}

// Due times (UTC): "Your week" from Friday 15:00; the manager Monday digest from Monday 06:00 (and later in the week if it was missed).
export function dueKinds(now: number): DigestKind[] {
  const d = new Date(now);
  const day = d.getUTCDay(); // 0 Sun .. 6 Sat
  const hour = d.getUTCHours();
  const out: DigestKind[] = [];
  if (day === 5 ? hour >= 15 : day === 6 || day === 0) out.push("employee_week");
  if (day === 1 ? hour >= 6 : day >= 2 && day <= 5) out.push("manager_monday");
  return out;
}

export function scheduleDigestJobs(now = Date.now()): number {
  const start = weekStart(now);
  let queued = 0;
  for (const { id } of db().prepare("SELECT id FROM workspaces").all() as { id: string }[]) {
    for (const kind of dueKinds(now)) {
      const periodStart = kind === "employee_week" ? start : start - 7 * DAY;
      const key = `digests:${kind}:${periodStart}`;
      // done = a digest of this kind and week exists, or the job for it already finished (an org with no managers has no manager digests to find)
      const done = db().prepare("SELECT 1 FROM digests WHERE workspace_id = ? AND kind = ? AND period_start = ? LIMIT 1").get(id, kind, periodStart) || db().prepare("SELECT 1 FROM jobs WHERE dedupe_key = ? AND status = 'done' LIMIT 1").get(`${id}|${key}`);
      if (done) continue;
      const j = enqueue(id, DIGEST_JOB, { kinds: [kind], now }, { dedupeKey: key, now });
      if (!j.deduped) queued++;
    }
  }
  return queued;
}
