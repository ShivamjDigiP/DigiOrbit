import { randomUUID } from "node:crypto";
import { db, tx } from "@/lib/db";
import { audit } from "@/modules/audit";

// Background jobs: a small queue in the jobs table (migration 9), run one at a time by the in-process worker (worker.ts).
// A job is claimed with a lease; if the process dies mid-run the lease runs out and the job is picked up again.
export type JobStatus = "queued" | "running" | "done" | "failed";
export type Job = {
  id: string;
  workspaceId: string;
  kind: string;
  payload: Record<string, unknown>;
  dedupeKey: string | null;
  status: JobStatus;
  runAt: number;
  attempts: number;
  maxAttempts: number;
  leaseUntil: number | null;
  lastError: string | null;
  result: unknown;
  createdAt: number;
  finishedAt: number | null;
};

export type Handler = (job: Job) => Promise<unknown>;
export const LEASE_MS = 10 * 60_000;
const BACKOFF_BASE_MS = 30_000;
const BACKOFF_MAX_MS = 60 * 60_000;

// Handlers by kind. Kept on globalThis so dev hot reloads keep the same registry.
const g = globalThis as unknown as { __jobHandlers?: Map<string, Handler> };
const handlers = (g.__jobHandlers ??= new Map());
export const registerHandler = (kind: string, fn: Handler) => void handlers.set(kind, fn);
export const hasHandler = (kind: string) => handlers.has(kind);

// The dedupe index is global, so keys are stored with the workspace in front and shown without it.
const dk = (ws: string, key: string) => `${ws}|${key}`;

type Row = {
  id: string; workspace_id: string; kind: string; payload_json: string; dedupe_key: string | null; status: JobStatus; run_at: number; attempts: number;
  max_attempts: number; lease_until: number | null; last_error: string | null; result_json: string | null; created_at: number; finished_at: number | null;
};
const rowOf = (r: Row): Job => ({
  id: r.id,
  workspaceId: r.workspace_id,
  kind: r.kind,
  payload: JSON.parse(r.payload_json || "{}"),
  dedupeKey: r.dedupe_key ? r.dedupe_key.slice(r.workspace_id.length + 1) : null,
  status: r.status,
  runAt: r.run_at,
  attempts: r.attempts,
  maxAttempts: r.max_attempts,
  leaseUntil: r.lease_until,
  lastError: r.last_error,
  result: r.result_json ? JSON.parse(r.result_json) : null,
  createdAt: r.created_at,
  finishedAt: r.finished_at,
});

export type EnqueueOpts = { runAt?: number; dedupeKey?: string; maxAttempts?: number; now?: number };

// Adds a job. With a dedupeKey, a job with the same key that is still queued or running is returned instead (deduped: true).
export function enqueue(workspaceId: string, kind: string, payload: Record<string, unknown> = {}, opts: EnqueueOpts = {}): Job & { deduped: boolean } {
  const now = opts.now ?? Date.now();
  const key = opts.dedupeKey ? dk(workspaceId, opts.dedupeKey) : null;
  return tx(() => {
    const d = db();
    if (key) {
      const existing = d.prepare("SELECT * FROM jobs WHERE dedupe_key = ? AND status IN ('queued', 'running')").get(key) as Row | undefined;
      if (existing) return { ...rowOf(existing), deduped: true };
    }
    const id = randomUUID();
    d.prepare("INSERT INTO jobs (id, workspace_id, kind, payload_json, dedupe_key, status, run_at, max_attempts, created_at) VALUES (?, ?, ?, ?, ?, 'queued', ?, ?, ?)").run(
      id, workspaceId, kind, JSON.stringify(payload), key, opts.runAt ?? now, Math.max(1, opts.maxAttempts ?? 3), now,
    );
    return { ...rowOf(d.prepare("SELECT * FROM jobs WHERE id = ?").get(id) as Row), deduped: false };
  });
}

// Always scoped to a workspace: a job id from another org reads as "not found".
export function getJob(workspaceId: string, id: string): Job | null {
  const r = db().prepare("SELECT * FROM jobs WHERE id = ? AND workspace_id = ?").get(id, workspaceId) as Row | undefined;
  return r ? rowOf(r) : null;
}

// Takes the next due job (or one given job) and leases it. Returns null when nothing is due.
export function claim(opts: { now?: number; leaseMs?: number; id?: string } = {}): Job | null {
  const now = opts.now ?? Date.now();
  const lease = now + (opts.leaseMs ?? LEASE_MS);
  const pick = opts.id
    ? "SELECT id FROM jobs WHERE id = ? AND status = 'queued' AND run_at <= ?"
    : "SELECT id FROM jobs WHERE status = 'queued' AND run_at <= ? ORDER BY run_at, created_at LIMIT 1";
  const args = opts.id ? [opts.id, now] : [now];
  const r = db()
    .prepare(`UPDATE jobs SET status = 'running', attempts = attempts + 1, lease_until = ? WHERE id = (${pick}) AND status = 'queued' RETURNING *`)
    .get(lease, ...args) as Row | undefined;
  return r ? rowOf(r) : null;
}

export const extendLease = (id: string, until: number) => void db().prepare("UPDATE jobs SET lease_until = ? WHERE id = ? AND status = 'running'").run(until, id);

export function complete(id: string, result: unknown, now = Date.now()) {
  db().prepare("UPDATE jobs SET status = 'done', result_json = ?, last_error = NULL, lease_until = NULL, finished_at = ? WHERE id = ?").run(JSON.stringify(result ?? null), now, id);
}

export const backoffMs = (attempts: number) => Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, attempts - 1));

// A failed attempt goes back in the queue with exponential backoff, until it runs out of attempts.
export function fail(id: string, error: string, now = Date.now()): JobStatus {
  const r = db().prepare("SELECT attempts, max_attempts FROM jobs WHERE id = ?").get(id) as { attempts: number; max_attempts: number } | undefined;
  if (!r) return "failed";
  if (r.attempts < r.max_attempts) {
    db().prepare("UPDATE jobs SET status = 'queued', run_at = ?, last_error = ?, lease_until = NULL WHERE id = ?").run(now + backoffMs(r.attempts), error, id);
    return "queued";
  }
  db().prepare("UPDATE jobs SET status = 'failed', last_error = ?, lease_until = NULL, finished_at = ? WHERE id = ?").run(error, now, id);
  return "failed";
}

// Jobs whose lease ran out (the process died or hung): retried if attempts remain, otherwise failed.
export function recoverExpired(now = Date.now()): number {
  const d = db();
  const failed = d
    .prepare("UPDATE jobs SET status = 'failed', last_error = 'The run stopped before finishing.', lease_until = NULL, finished_at = ? WHERE status = 'running' AND lease_until < ? AND attempts >= max_attempts")
    .run(now, now).changes;
  const requeued = d.prepare("UPDATE jobs SET status = 'queued', lease_until = NULL, run_at = ? WHERE status = 'running' AND lease_until < ?").run(now, now).changes;
  return Number(failed) + Number(requeued);
}

// Runs one job end to end: claim, call its handler (renewing the lease while it runs), record the outcome and audit it.
// One handler never holds the (single, in-process) worker for longer than this: a hung download or a stuck call ends the
// attempt as a failure that is retried or recorded, and the queue moves on. JOB_TIMEOUT_MINUTES overrides it.
const jobTimeoutMs = () => {
  const n = Number(process.env.JOB_TIMEOUT_MINUTES);
  return (Number.isFinite(n) && n > 0 ? n : 10) * 60_000;
};

export async function runOne(opts: { now?: () => number; id?: string; leaseMs?: number; timeoutMs?: number } = {}): Promise<Job | null> {
  const clock = opts.now ?? Date.now;
  const leaseMs = opts.leaseMs ?? LEASE_MS;
  recoverExpired(clock());
  const job = claim({ now: clock(), leaseMs, id: opts.id });
  if (!job) return null;
  const fn = handlers.get(job.kind);
  const renew = setInterval(() => extendLease(job.id, clock() + leaseMs), Math.max(1000, leaseMs / 3));
  let status: JobStatus;
  let error: string | null = null;
  try {
    if (!fn) {
      error = `No handler for job kind "${job.kind}".`;
      db().prepare("UPDATE jobs SET max_attempts = attempts WHERE id = ?").run(job.id); // retrying will not help
      status = fail(job.id, error, clock());
    } else {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const limit = new Promise<never>((_, rej) => {
        timer = setTimeout(() => rej(new Error("The job took too long and was stopped.")), opts.timeoutMs ?? jobTimeoutMs());
        timer.unref?.();
      });
      const result = await Promise.race([fn(job), limit]).finally(() => clearTimeout(timer));
      complete(job.id, result, clock());
      status = "done";
    }
  } catch (e) {
    error = (e as Error)?.message || String(e);
    status = fail(job.id, error, clock());
  } finally {
    clearInterval(renew);
  }
  const action = status === "done" ? "job.done" : status === "queued" ? "job.retry" : "job.failed";
  try {
    audit(job.workspaceId, null, action, { kind: "job", id: job.id }, { kind: job.kind, attempt: job.attempts, ...(error ? { error: error.slice(0, 300) } : {}) }, clock());
  } catch {
    // the audit log must never break the queue
  }
  return getJob(job.workspaceId, job.id);
}

export const isFinished = (j: Job | null) => !j || j.status === "done" || j.status === "failed";

// Waits for a job to finish, up to timeoutMs. When no worker runs in this process (tests, DIGIORBIT_WORKER=off), it runs
// the job itself so callers that wait still get an answer.
export async function waitForJob(workspaceId: string, id: string, timeoutMs: number, opts: { pollMs?: number; workerRunning?: boolean } = {}): Promise<Job | null> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const j = getJob(workspaceId, id);
    if (isFinished(j)) return j;
    if (!opts.workerRunning && j!.status === "queued" && j!.runAt <= Date.now()) {
      await runOne({ id });
      continue;
    }
    if (Date.now() >= end) return j;
    await new Promise((r) => setTimeout(r, Math.min(opts.pollMs ?? 500, Math.max(0, end - Date.now()))));
  }
}
