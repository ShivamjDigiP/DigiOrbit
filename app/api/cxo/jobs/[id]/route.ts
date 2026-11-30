import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { activeWorkspaceId } from "@/lib/platform/workspace";
import { getJob } from "@/modules/jobs";

// Status of a background job, only within the signed-in org. The payload is never returned.
async function show(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  const job = getJob(activeWorkspaceId(), id);
  if (!job) return Response.json({ error: "Job not found" }, { status: 404 });
  return Response.json({
    id: job.id,
    kind: job.kind,
    status: job.status,
    attempts: job.attempts,
    maxAttempts: job.maxAttempts,
    result: job.status === "done" ? job.result : null,
    error: job.lastError,
    runAt: job.runAt,
    createdAt: job.createdAt,
    finishedAt: job.finishedAt,
  });
}

// Jobs today are syncs, which only org admins and leadership can start.
export const GET = withPlatform(show, { write: true });
