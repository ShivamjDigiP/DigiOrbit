import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { currentCtx } from "@/modules/identity/scope";
import { nominatedByResponse } from "@/modules/kudos/cycles";
import { guarded } from "@/modules/kudos/errors";

// GET /api/kudos/nominated/[personId]  -> NominatedByResponse: the "Nominated by" entries on a person page, whatever the outcome.
// Same visibility as the person page (self, chain, HR, leadership, admins); entries appear when the outcome is announced.
type Ctx = { params: Promise<{ personId: string }> };

async function get(_req: Request, { params }: Ctx) {
  await connection();
  const { personId } = await params;
  return guarded(() => Response.json(nominatedByResponse(currentCtx(), personId)));
}

export const GET = withPlatform(get);
