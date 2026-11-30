import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { periodParam } from "@/lib/platform/params";
import { currentCtx } from "@/modules/identity/scope";
import { getPersonFacts } from "@/modules/signals/facts";

// The facts behind one person page, in their role template's order, each with how it was counted and its evidence.
// Visibility is decided in getPersonFacts (self, manager chain, HR, leadership); anyone else gets 403.
async function facts(req: Request, { params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  return Response.json(getPersonFacts(currentCtx(), id, periodParam(req)));
}

export const GET = withPlatform(facts);
