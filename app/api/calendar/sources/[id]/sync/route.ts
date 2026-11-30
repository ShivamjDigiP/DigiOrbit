import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { limit } from "@/lib/ratelimit";
import { currentCtx } from "@/modules/identity/scope";
import { waitForJob } from "@/modules/jobs";
import { workerRunning } from "@/modules/jobs/worker";
import { getSourceRow } from "@/modules/calendar/store";
import { enqueueCalendarSync, type SyncOutcome } from "@/modules/calendar/sync";

export const maxDuration = 120;

// Sync one of your own calendars now. Answers at once with the job; ?wait=1 waits up to 60 s and answers with the outcome.
export const POST = withPlatform(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  await connection();
  const ctx = currentCtx();
  const { id } = await params;
  const row = getSourceRow(ctx.workspaceId, id);
  if (!row || row.person_id !== ctx.personId) return Response.json({ error: "Calendar not found." }, { status: 404 });
  const limited = await limit(`cal-sync:${id}`, 6, 600);
  if (!limited.ok) return Response.json({ error: "Syncing too often. Wait a few minutes and try again." }, { status: 429 });
  const job = enqueueCalendarSync(ctx.workspaceId, id);
  if (new URL(req.url).searchParams.get("wait") !== "1") return Response.json({ job: { id: job.id } }, { status: 202 });
  const done = await waitForJob(ctx.workspaceId, job.id, 60_000, { workerRunning: workerRunning() });
  if (!done || done.status === "queued" || done.status === "running") return Response.json({ job: { id: job.id }, pending: true }, { status: 202 });
  if (done.status === "failed") return Response.json({ ok: false, error: done.lastError ?? "The sync failed.", job: { id: job.id } }, { status: 502 });
  return Response.json({ ...(done.result as SyncOutcome), job: { id: job.id } });
});
