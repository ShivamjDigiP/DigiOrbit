import { connection } from "next/server";
import { z } from "zod";
import { withPlatform } from "@/lib/platform/guard";
import { currentCtx } from "@/modules/identity/scope";
import { logWin, winsFor, winsToAcknowledge } from "@/modules/recognition/wins";
import type { WinResponse, WinsResponse } from "@/modules/recognition/types";

const Ref = z.union([z.object({ kind: z.literal("task"), source: z.string(), externalId: z.string() }), z.object({ kind: z.literal("pr"), repo: z.string(), number: z.number().int() })]);
const Body = z.object({
  title: z.string(),
  description: z.string().optional(),
  evidenceUrls: z.array(z.string()).optional(),
  evidenceRefs: z.array(Ref).optional(),
  occurredOn: z.string(),
  category: z.string().optional(),
  feedOptIn: z.boolean().optional(),
});

// GET: your own wins; ?personId=<id> for someone you may view; ?toAcknowledge=1 for wins from your team waiting on you.
export const GET = withPlatform(async (req: Request) => {
  await connection();
  const ctx = currentCtx();
  const q = new URL(req.url).searchParams;
  const wins = q.get("toAcknowledge") === "1" ? winsToAcknowledge(ctx) : winsFor(ctx, q.get("personId") ?? ctx.personId ?? "");
  const body: WinsResponse = { wins };
  return Response.json(body);
});

// POST: log a win for yourself. Evidence is required: a link, or one of your own tasks or pull requests. Checked here, not only in the form.
export const POST = withPlatform(async (req: Request) => {
  await connection();
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "A win needs a title, a date and evidence." }, { status: 400 });
  const body: WinResponse = { ok: true, win: logWin(currentCtx(), parsed.data) };
  return Response.json(body, { status: 201 });
});
