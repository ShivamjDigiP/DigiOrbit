import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { currentCtx } from "@/modules/identity/scope";
import { createCycle, listCycles } from "@/modules/kudos/cycles";
import { bodyOf, guarded } from "@/modules/kudos/errors";

// GET  /api/kudos/cycles  -> CycleListResponse
// POST /api/kudos/cycles  { kind: "spotlight"|"orbit", title, periodLabel?, closesAt?, maxPerNominator?, panelPersonIds? }  -> { cycle: CycleView } (201). HR, leadership, admins.
async function list() {
  await connection();
  return guarded(() => Response.json(listCycles(currentCtx())));
}
async function create(req: Request) {
  await connection();
  return guarded(async () => Response.json({ cycle: createCycle(currentCtx(), await bodyOf(req)) }, { status: 201 }));
}

export const GET = withPlatform(list);
export const POST = withPlatform(create);
