import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { currentCtx } from "@/modules/identity/scope";
import { guarded } from "@/modules/connectors/http";
import { queueSync } from "@/modules/connectors/service";

// POST /api/connectors/accounts/[id]/sync -> 202 { jobId, deduped }. Queues a sync job (a second click while one is queued returns that job).
type Ctx = { params: Promise<{ id: string }> };

async function sync(_req: Request, { params }: Ctx) {
  await connection();
  const { id } = await params;
  return guarded(async () => Response.json(queueSync(currentCtx(), id), { status: 202 }));
}

export const POST = withPlatform(sync);
