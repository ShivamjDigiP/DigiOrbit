"use client";

import { useCallback, useEffect, useRef, useState } from "react";

// Syncs run as background jobs: POST answers 202 { jobs }, then GET /api/cxo/jobs/<id> until each is done or failed.
export type JobRef = { id: string; integrationId: string };
export type JobStatus = { id: string; status: "queued" | "running" | "done" | "failed"; result?: unknown; error?: string | null };
export type SyncResultLike = { ok: boolean; counts?: Record<string, number>; notes?: string[]; partial?: boolean; error?: string };
export type JobOutcome = { integrationId: string; ok: boolean; result?: SyncResultLike; error?: string };
export type SyncProgress = { total: number; finished: number; running: number; outcomes: JobOutcome[] };

const finishedStatus = (s: JobStatus["status"]) => s === "done" || s === "failed";

function outcomeOf(ref: JobRef, j: JobStatus): JobOutcome {
  if (j.status === "done") {
    const r = (j.result ?? { ok: true }) as SyncResultLike;
    return { integrationId: ref.integrationId, ok: r.ok !== false, result: r, error: r.ok === false ? r.error : undefined };
  }
  return { integrationId: ref.integrationId, ok: false, error: j.error ?? "The sync failed." };
}

// Polls every job until all have finished (or the time runs out). Pure, so it can be tested with a fake fetcher.
export async function pollJobs(
  jobs: JobRef[],
  fetchJob: (id: string) => Promise<JobStatus>,
  opts: { intervalMs?: number; timeoutMs?: number; sleep?: (ms: number) => Promise<void>; onProgress?: (p: SyncProgress) => void; cancelled?: () => boolean; now?: () => number } = {},
): Promise<SyncProgress> {
  const { intervalMs = 1500, timeoutMs = 15 * 60_000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), onProgress, cancelled = () => false, now = Date.now } = opts;
  const done = new Map<string, JobOutcome>();
  const end = now() + timeoutMs;
  let running = 0;
  const progress = (): SyncProgress => ({ total: jobs.length, finished: done.size, running, outcomes: jobs.flatMap((j) => (done.has(j.id) ? [done.get(j.id)!] : [])) });
  while (done.size < jobs.length && !cancelled()) {
    running = 0;
    for (const ref of jobs) {
      if (done.has(ref.id)) continue;
      try {
        const j = await fetchJob(ref.id);
        if (finishedStatus(j.status)) done.set(ref.id, outcomeOf(ref, j));
        else if (j.status === "running") running++;
      } catch (e) {
        const status = (e as { status?: number }).status;
        // a job that is gone, or that we may not read, will not finish: report it instead of waiting forever
        if (status === 404 || status === 403) done.set(ref.id, { integrationId: ref.integrationId, ok: false, error: (e as Error).message });
      }
    }
    onProgress?.(progress());
    if (done.size >= jobs.length) break;
    if (now() >= end) {
      for (const ref of jobs) if (!done.has(ref.id)) done.set(ref.id, { integrationId: ref.integrationId, ok: false, error: "Still syncing in the background. Check back in a few minutes." });
      break;
    }
    await sleep(intervalMs);
  }
  return progress();
}

// Reads a sync POST answer: the job shape (202 { jobs }) or the older direct answers ({ results } or { ok }).
export function readSyncAnswer(body: unknown, integrationId?: string): { jobs: JobRef[] } | { outcomes: JobOutcome[] } {
  const b = (body ?? {}) as { jobs?: JobRef[]; results?: (SyncResultLike & { id: string })[]; ok?: boolean; error?: string };
  if (Array.isArray(b.results)) return { outcomes: b.results.map((r) => ({ integrationId: r.id, ok: r.ok, result: r, error: r.error })) };
  if (typeof b.ok === "boolean") return { outcomes: [{ integrationId: integrationId ?? "", ok: b.ok, result: b as SyncResultLike, error: b.error }] };
  return { jobs: Array.isArray(b.jobs) ? b.jobs : [] };
}

type Api = <T>(url: string, init?: { method?: string; body?: unknown }) => Promise<T>;

// One sync button's state: start, progress while the jobs run, and the outcomes at the end.
export function useSync(api: Api, onFinished?: (outcomes: JobOutcome[]) => void) {
  const [progress, setProgress] = useState<SyncProgress | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const start = useCallback(
    async (url: string, integrationId?: string) => {
      setBusy(true);
      setError(null);
      setProgress(null);
      let outcomes: JobOutcome[] = [];
      try {
        const answer = readSyncAnswer(await api<unknown>(url, { method: "POST", body: {} }), integrationId);
        if ("outcomes" in answer) outcomes = answer.outcomes;
        else {
          const total = answer.jobs.length;
          if (alive.current) setProgress({ total, finished: 0, running: 0, outcomes: [] });
          const final = await pollJobs(answer.jobs, (id) => api<JobStatus>(`/api/cxo/jobs/${id}`), {
            onProgress: (p) => alive.current && setProgress(p),
            cancelled: () => !alive.current,
          });
          outcomes = final.outcomes;
        }
      } catch (e) {
        if (alive.current) setError((e as Error).message);
      } finally {
        if (alive.current) {
          setBusy(false);
          setProgress((p) => (p ? { ...p, outcomes } : { total: outcomes.length, finished: outcomes.length, running: 0, outcomes }));
          onFinished?.(outcomes);
        }
      }
      return outcomes;
    },
    [api, onFinished],
  );

  return { start, busy, progress, error };
}

// "Syncing 1 of 3…" while it runs
export function syncLabel(busy: boolean, p: SyncProgress | null, idle = "Sync now") {
  if (!busy) return idle;
  if (!p || p.total <= 1) return "Syncing…";
  return `Syncing ${Math.min(p.finished + 1, p.total)} of ${p.total}…`;
}
