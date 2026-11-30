import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { currentCtx } from "@/modules/identity/scope";
import { setPanel } from "@/modules/kudos/cycles";
import { bodyOf, guarded } from "@/modules/kudos/errors";

// PUT /api/kudos/cycles/[id]/panel  { personIds: string[] }  -> { cycle: CycleView }. HR, leadership, admins.
type Ctx = { params: Promise<{ id: string }> };

async function put(req: Request, { params }: Ctx) {
  await connection();
  const { id } = await params;
  return guarded(async () => Response.json({ cycle: setPanel(currentCtx(), id, (await bodyOf(req)).personIds) }));
}

export const PUT = withPlatform(put);
