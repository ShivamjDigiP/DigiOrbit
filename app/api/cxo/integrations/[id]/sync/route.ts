import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { requirePlatform } from "@/lib/platform/context";
import { limit } from "@/lib/ratelimit";
import { activeWorkspaceId } from "@/lib/platform/workspace";
import { listIntegrations } from "@/lib/integrations/store";
import { audit } from "@/modules/audit";
import { waitForJob } from "@/modules/jobs";
import { enqueueSync, syncOutcome } from "@/modules/jobs/sync";
import { workerRunning } from "@/modules/jobs/worker";

export const maxDuration = 300; // only for ?wait=1 when no worker runs in this process

// Queues a sync of one tool and answers at once with { jobs }. ?full=1 re-reads all history. ?wait=1 waits up to 60 s
// and answers in the old shape (the sync result, 502 when it failed) plus { jobs }.
async function sync(req: Request, { params }: { params: Promise<{ id: string }> }) {
  await connection();
  const ws = activeWorkspaceId();
  const { id } = await params;
  if (!listIntegrations(ws).some((i) => i.id === id)) return Response.json({ error: "Integration not found" }, { status: 404 });
  const limited = await limit(`cxo-sync:${ws}`, 6, 600); // a sync is heavy: at most 6 per 10 minutes
  if (!limited.ok) return Response.json({ error: "Syncing too often. Wait a few minutes and try again." }, { status: 429 });
  const url = new URL(req.url);
  const full = url.searchParams.get("full") === "1";
  const job = enqueueSync(ws, id, { full });
  const jobs = [{ id: job.id, integrationId: id }];
  if (!job.deduped) audit(ws, requirePlatform().userId, "sync.requested", { kind: "integration", id }, { job: job.id, full });
  if (url.searchParams.get("wait") !== "1") return Response.json({ jobs }, { status: 202 });

  const out = syncOutcome(await waitForJob(ws, job.id, 60_000, { workerRunning: workerRunning() }));
  return Response.json({ ...out, jobs }, { status: out.ok ? 200 : "pending" in out && out.pending ? 202 : 502 });
}

export const POST = withPlatform(sync, { write: true });
