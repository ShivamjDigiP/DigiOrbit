import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { currentCtx } from "@/modules/identity/scope";
import { decide } from "@/modules/kudos/cycles";
import { bodyOf, guarded } from "@/modules/kudos/errors";

// POST /api/kudos/cycles/[id]/decide  { outcomes: [{ nominationId, outcome: "selected"|"special_mention"|"not_selected", note? }] }  -> CycleDetailResponse
// Every shortlisted nomination needs an outcome; the rest are recorded as not selected. Announces the cycle. HR, leadership, admins.
type Ctx = { params: Promise<{ id: string }> };

async function post(req: Request, { params }: Ctx) {
  await connection();
  const { id } = await params;
  return guarded(async () => Response.json(decide(currentCtx(), id, (await bodyOf(req)).outcomes)));
}

export const POST = withPlatform(post);
