import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { currentCtx } from "@/modules/identity/scope";
import { reviewQueue } from "@/modules/recognition/highlights";
import type { QueueResponse } from "@/modules/recognition/types";

// The reviewer's queue: open highlights sent to the signed-in person (their Team Lead role, or direct manager), or escalated to them.
export const GET = withPlatform(async () => {
  await connection();
  const ctx = currentCtx();
  const body: QueueResponse = { items: reviewQueue(ctx), reviewerPersonId: ctx.personId };
  return Response.json(body);
});
