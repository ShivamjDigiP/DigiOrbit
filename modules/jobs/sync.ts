import { db } from "@/lib/db";
import { integrationsDueForSync } from "@/lib/integrations/store";
import { syncIntegration, type SyncResult } from "@/lib/integrations/sync";
import { enqueue, registerHandler, type Job } from "./index";

// "sync" jobs: refresh one connected tool. Payload: { integrationId, full }.
export const SYNC = "sync";
const HOUR = 3_600_000;

registerHandler(SYNC, async (job: Job) => {
  const { integrationId, full } = job.payload as { integrationId: string; full?: boolean };
  const r = await syncIntegration(job.workspaceId, integrationId, { full: !!full });
  if (!r.ok) throw new Error(r.error); // recorded as the job's error; retried if attempts remain
  return r;
});

export const syncDedupeKey = (integrationId: string, full = false) => `sync:${integrationId}${full ? ":full" : ""}`;

// Queues a sync for one integration. A click while the same sync is still queued or running returns that job.
export function enqueueSync(workspaceId: string, integrationId: string, opts: { full?: boolean; maxAttempts?: number; now?: number } = {}) {
  return enqueue(workspaceId, SYNC, { integrationId, full: !!opts.full }, { dedupeKey: syncDedupeKey(integrationId, opts.full), maxAttempts: opts.maxAttempts ?? 1, now: opts.now });
}

// The job's outcome in the shape the screens already know (the old synchronous response).
export function syncOutcome(job: Job | null): SyncResult & { pending?: boolean } {
  if (!job) return { ok: false, error: "The sync job was not found." };
  if (job.status === "done") return job.result as SyncResult;
  if (job.status === "failed") return { ok: false, error: job.lastError ?? "The sync failed." };
  return { ok: false, pending: true, error: "Still syncing in the background. Check back in a minute." };
}

// SYNC_EVERY_HOURS (default 6, 0 turns scheduled syncs off).
export function syncEveryHours(): number {
  const raw = process.env.SYNC_EVERY_HOURS;
  const n = raw === undefined || raw.trim() === "" ? 6 : Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 6;
}

// Queues a sync for every integration not synced within SYNC_EVERY_HOURS. An integration that already had a sync job in
// that window (for example one that keeps failing) is skipped, so a broken token is not retried every few minutes.
export function scheduleDueSyncs(now = Date.now()): string[] {
  const hours = syncEveryHours();
  if (!hours) return [];
  const window = hours * HOUR;
  const recent = db().prepare("SELECT 1 FROM jobs WHERE workspace_id = ? AND kind = ? AND json_extract(payload_json, '$.integrationId') = ? AND created_at > ? LIMIT 1");
  const queued: string[] = [];
  for (const i of integrationsDueForSync(now, window)) {
    if (recent.get(i.workspaceId, SYNC, i.id, now - window)) continue;
    const j = enqueueSync(i.workspaceId, i.id, { maxAttempts: 3, now });
    if (!j.deduped) queued.push(j.id);
  }
  return queued;
}
