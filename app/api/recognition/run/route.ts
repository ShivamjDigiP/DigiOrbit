import { connection } from "next/server";
import { z } from "zod";
import { withPlatform } from "@/lib/platform/guard";
import { canViewPerson, visiblePersonIds } from "@/modules/identity/policy";
import { currentCtx } from "@/modules/identity/scope";
import { runDetectors } from "@/modules/recognition/run";
import type { RunResponse } from "@/modules/recognition/types";

const Body = z.object({ personId: z.string().optional(), days: z.number().min(1).max(365).optional() }).optional();

// Run the detectors now for the people this login may see (managers: their chain; HR, leadership, admins: everyone, or one
// person). New candidates land in the reviewer's queue as pending; nothing is published.
export const POST = withPlatform(
  async (req: Request) => {
    await connection();
    const ctx = currentCtx();
    const parsed = Body.safeParse(await req.json().catch(() => undefined));
    if (!parsed.success) return Response.json({ error: "Invalid request." }, { status: 400 });
    const visible = visiblePersonIds(ctx);
    let personIds: Set<string> | null = visible === "all" ? null : new Set(visible);
    const one = parsed.data?.personId;
    if (one) {
      if (!canViewPerson(ctx, one)) return Response.json({ error: "You do not have access to this person." }, { status: 403 });
      personIds = new Set([one]);
    }
    const body: RunResponse = { ok: true, summary: await runDetectors(ctx.workspaceId, { personIds, days: parsed.data?.days }) };
    return Response.json(body);
  },
  { team: true },
);
