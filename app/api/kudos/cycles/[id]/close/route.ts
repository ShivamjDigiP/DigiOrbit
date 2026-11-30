import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { currentCtx } from "@/modules/identity/scope";
import { closeCycle } from "@/modules/kudos/cycles";
import { guarded } from "@/modules/kudos/errors";

// POST /api/kudos/cycles/[id]/close  -> { cycle: CycleView }. HR, leadership, admins.
type Ctx = { params: Promise<{ id: string }> };

async function close(_req: Request, { params }: Ctx) {
  await connection();
  const { id } = await params;
  return guarded(() => Response.json({ cycle: closeCycle(currentCtx(), id) }));
}

export const POST = withPlatform(close);
