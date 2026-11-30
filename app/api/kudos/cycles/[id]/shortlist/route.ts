import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { currentCtx } from "@/modules/identity/scope";
import { shortlist } from "@/modules/kudos/cycles";
import { bodyOf, guarded } from "@/modules/kudos/errors";

// POST /api/kudos/cycles/[id]/shortlist  { nominationIds: string[], finalize?: boolean }  -> CycleDetailResponse
// While the cycle is closed the panel (or HR) sets the shortlist blind. finalize (HR, leadership, admins) makes it final and reveals the names.
type Ctx = { params: Promise<{ id: string }> };

async function post(req: Request, { params }: Ctx) {
  await connection();
  const { id } = await params;
  return guarded(async () => Response.json(shortlist(currentCtx(), id, await bodyOf(req))));
}

export const POST = withPlatform(post);
