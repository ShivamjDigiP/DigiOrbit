import { reportError } from "@/lib/observability";
import { recoverExpired, runOne } from "./index";
import { scheduleDueSyncs } from "./sync";
import { scheduleRecognition } from "@/modules/recognition/run"; // importing it also registers the nightly "recognition.detect" job
import { scheduleCalendarSyncs } from "@/modules/calendar/sync"; // importing it also registers the "calendar.sync" job
import { registerDigestJobs, scheduleDigestJobs } from "@/modules/digests";
import { scheduleConnectorSyncs } from "@/modules/connectors/sync"; // importing it also registers the "connector.sync" job

registerDigestJobs();

// The in-process worker: every few seconds it runs due jobs one at a time; every few minutes it queues scheduled syncs.
// Started once from instrumentation.ts (never during the build or in tests).
type Worker = { timer: ReturnType<typeof setInterval>; busy: boolean; lastSchedule: number };
const g = globalThis as unknown as { __jobWorker?: Worker };

export const workerRunning = () => !!g.__jobWorker;

export async function tick(w: { busy: boolean; lastSchedule: number }, opts: { scheduleEveryMs: number; maxJobs?: number }) {
  if (w.busy) return;
  w.busy = true;
  try {
    const now = Date.now();
    recoverExpired(now);
    if (now - w.lastSchedule >= opts.scheduleEveryMs) {
      w.lastSchedule = now;
      scheduleDueSyncs(now);
      scheduleRecognition(now);
      scheduleDigestJobs(now);
      scheduleConnectorSyncs(now);
      scheduleCalendarSyncs(now);
    }
    for (let n = 0; n < (opts.maxJobs ?? 20); n++) if (!(await runOne())) break;
  } catch (e) {
    reportError(e, "jobs worker");
  } finally {
    w.busy = false;
  }
}

export function startWorker(opts: { intervalMs?: number; scheduleEveryMs?: number } = {}): boolean {
  if (g.__jobWorker) return false;
  const w: Worker = { timer: undefined as unknown as ReturnType<typeof setInterval>, busy: false, lastSchedule: 0 };
  w.timer = setInterval(() => void tick(w, { scheduleEveryMs: opts.scheduleEveryMs ?? 10 * 60_000 }), opts.intervalMs ?? 3000);
  w.timer.unref?.(); // never keeps the process alive on its own
  g.__jobWorker = w;
  return true;
}

export function stopWorker() {
  if (g.__jobWorker) clearInterval(g.__jobWorker.timer);
  delete g.__jobWorker;
}
