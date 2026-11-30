import { connection } from "next/server";
import { z } from "zod";
import { withPlatform } from "@/lib/platform/guard";
import { currentCtx } from "@/modules/identity/scope";
import { reviewHighlight } from "@/modules/recognition/highlights";
import type { ReviewResponse } from "@/modules/recognition/types";

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("confirm") }),
  z.object({ action: z.literal("edit"), text: z.string(), confirm: z.boolean().optional() }),
  z.object({ action: z.literal("dismiss"), reason: z.string() }),
  z.object({ action: z.literal("snooze"), days: z.number().int().min(1).max(30).optional() }),
]);

// Confirm, edit (and confirm), dismiss with a reason, or snooze one highlight. Only its reviewer may; every decision is audited.
export const POST = withPlatform(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  await connection();
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Say what to do: confirm, edit (with text), dismiss (with a reason) or snooze." }, { status: 400 });
  const { id } = await params;
  const body: ReviewResponse = { ok: true, highlight: reviewHighlight(currentCtx(), id, parsed.data) };
  return Response.json(body);
});
