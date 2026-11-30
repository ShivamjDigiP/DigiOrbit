import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { digestsFor, markRead } from "@/modules/digests";
import { currentCtx } from "@/modules/identity/scope";
import { bodyOf, guarded } from "@/modules/kudos/errors";

// GET  /api/kudos/digest  -> DigestResponse: the caller's own "Your week" and, for managers, the Monday digest.
// POST /api/kudos/digest  { id }  marks one of the caller's digests as read.
async function get() {
  await connection();
  return guarded(() => {
    const ctx = currentCtx();
    if (!ctx.personId) return Response.json({ employee: null, manager: null, delivery: "in-app" });
    return Response.json(digestsFor(ctx.workspaceId, ctx.personId));
  });
}
async function post(req: Request) {
  await connection();
  return guarded(async () => {
    const ctx = currentCtx();
    const id = (await bodyOf(req)).id;
    const ok = ctx.personId && typeof id === "string" ? markRead(ctx.workspaceId, ctx.personId, id) : false;
    return Response.json({ ok }, { status: ok ? 200 : 404 });
  });
}

export const GET = withPlatform(get);
export const POST = withPlatform(post);
