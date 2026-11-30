import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { currentCtx } from "@/modules/identity/scope";
import { cycleDetail } from "@/modules/kudos/cycles";
import { guarded } from "@/modules/kudos/errors";

// GET /api/kudos/cycles/[id]  -> CycleDetailResponse. The panel sees nominations blind (no names) until the shortlist is final.
type Ctx = { params: Promise<{ id: string }> };

async function detail(_req: Request, { params }: Ctx) {
  await connection();
  const { id } = await params;
  return guarded(() => Response.json(cycleDetail(currentCtx(), id)));
}

export const GET = withPlatform(detail);
