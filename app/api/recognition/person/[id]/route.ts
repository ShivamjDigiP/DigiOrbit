import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { currentCtx } from "@/modules/identity/scope";
import { confirmedFor } from "@/modules/recognition/highlights";
import { winsFor } from "@/modules/recognition/wins";
import type { PersonRecognitionResponse } from "@/modules/recognition/types";

// What recognition one person's page shows: their CONFIRMED highlights and their wins, for whoever may view that person
// (themself, their reporting chain, HR, leadership). Pending, snoozed and dismissed highlights never appear here.
export const GET = withPlatform(async (_req: Request, { params }: { params: Promise<{ id: string }> }) => {
  await connection();
  const { id } = await params;
  const ctx = currentCtx();
  const body: PersonRecognitionResponse = { personId: id, highlights: confirmedFor(ctx, id), wins: winsFor(ctx, id) };
  return Response.json(body);
});
