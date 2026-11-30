import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { requirePlatform } from "@/lib/platform/context";
import { activeWorkspaceId } from "@/lib/platform/workspace";
import { limit } from "@/lib/ratelimit";
import { listIntegrations } from "@/lib/integrations/store";
import { audit } from "@/modules/audit";
import { waitForJob } from "@/modules/jobs";
import { enqueueSync, syncOutcome } from "@/modules/jobs/sync";
import { workerRunning } from "@/modules/jobs/worker";

export const maxDuration = 300; // only for ?wait=1 when no worker runs in this process

const WAIT_MS = 60_000;

// "Sync now": queue a sync job for every connected tool and answer at once with { jobs }. Poll GET /api/cxo/jobs/<id>.
// ?wait=1 waits up to 60 s and also returns { results } in the old shape (one tool failing never stops the others).
async function syncAll(req: Request) {
  await connection();
  const me = requirePlatform();
  const ws = activeWorkspaceId();
  const gate = await limit(`cxo-sync:${me.workspaceId}`, 6, 600);
  if (!gate.ok) return Response.json({ error: "Syncing too often. Wait a few minutes and try again." }, { status: 429 });
  const integrations = listIntegrations(ws);
  const jobs = integrations.map((i) => ({ id: enqueueSync(ws, i.id).id, integrationId: i.id }));
  audit(ws, me.userId, "sync.requested", null, { jobs: jobs.length });
  if (new URL(req.url).searchParams.get("wait") !== "1") return Response.json({ jobs }, { status: 202 });

  const end = Date.now() + WAIT_MS;
  const results = [];
  for (const [n, i] of integrations.entries()) {
    const job = await waitForJob(ws, jobs[n].id, Math.max(0, end - Date.now()), { workerRunning: workerRunning() });
    results.push({ id: i.id, provider: i.provider, label: i.label, ...syncOutcome(job) });
  }
  return Response.json({ jobs, results });
}

export const POST = withPlatform(syncAll, { write: true });
