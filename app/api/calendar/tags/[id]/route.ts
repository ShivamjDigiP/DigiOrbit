import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { currentCtx } from "@/modules/identity/scope";
import { deleteTag } from "@/modules/calendar/store";

export const DELETE = withPlatform(async (_req: Request, { params }: { params: Promise<{ id: string }> }) => {
  await connection();
  const ctx = currentCtx();
  const { id } = await params;
  return ctx.personId && deleteTag(ctx.workspaceId, ctx.personId, id) ? Response.json({ ok: true }) : Response.json({ error: "Tag not found." }, { status: 404 });
});
