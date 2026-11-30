import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { currentCtx } from "@/modules/identity/scope";
import { nominate } from "@/modules/kudos/cycles";
import { bodyOf, guarded } from "@/modules/kudos/errors";

// POST /api/kudos/cycles/[id]/nominations  { nomineePersonId, citation, evidenceUrls? }  -> { nomination: OwnNomination } (201)
// Managers, HR and leadership, for people they may see; at most the cycle limit each (429 "nomination_limit").
type Ctx = { params: Promise<{ id: string }> };

async function create(req: Request, { params }: Ctx) {
  await connection();
  const { id } = await params;
  return guarded(async () => Response.json({ nomination: nominate(currentCtx(), id, await bodyOf(req)) }, { status: 201 }));
}

export const POST = withPlatform(create);
