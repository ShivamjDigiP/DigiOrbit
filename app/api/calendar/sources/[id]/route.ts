import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { currentCtx } from "@/modules/identity/scope";
import { deleteSource } from "@/modules/calendar/store";

// Unlinking: stops collection at once and deletes the meetings this calendar produced. Only the owner can unlink it.
export const DELETE = withPlatform(async (_req: Request, { params }: { params: Promise<{ id: string }> }) => {
  await connection();
  const { id } = await params;
  const r = deleteSource(currentCtx(), id);
  if (!r.deleted) return Response.json({ error: "Calendar not found." }, { status: 404 });
  return Response.json({ ok: true, meetingsRemoved: r.meetingsRemoved });
});
