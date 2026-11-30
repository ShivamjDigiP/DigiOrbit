import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { currentCtx } from "@/modules/identity/scope";
import { bodyOf, guarded } from "@/modules/kudos/errors";
import { hideKudos } from "@/modules/kudos/kudos";

// POST /api/kudos/[id]/hide  { reason }  -> { kudos: KudosItem }. HR, admins or the recipient's manager. Audited.
type Ctx = { params: Promise<{ id: string }> };

async function hide(req: Request, { params }: Ctx) {
  await connection();
  const { id } = await params;
  return guarded(async () => Response.json({ kudos: hideKudos(currentCtx(), id, (await bodyOf(req)).reason) }));
}

export const POST = withPlatform(hide);
