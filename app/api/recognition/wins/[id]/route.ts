import { connection } from "next/server";
import { z } from "zod";
import { withPlatform } from "@/lib/platform/guard";
import { currentCtx } from "@/modules/identity/scope";
import { actOnWin } from "@/modules/recognition/wins";
import type { WinResponse } from "@/modules/recognition/types";

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("acknowledge") }),
  z.object({ action: z.literal("question"), text: z.string() }),
  z.object({ action: z.literal("feed"), feedOptIn: z.boolean() }),
]);

// A manager acknowledges a win or asks a question about it; the person chooses whether it may go to the feed.
export const POST = withPlatform(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  await connection();
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Use acknowledge, question (with text) or feed." }, { status: 400 });
  const { id } = await params;
  const body: WinResponse = { ok: true, win: actOnWin(currentCtx(), id, parsed.data) };
  return Response.json(body);
});
