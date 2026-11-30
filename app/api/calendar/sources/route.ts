import { connection } from "next/server";
import { z } from "zod";
import { withPlatform } from "@/lib/platform/guard";
import { currentCtx } from "@/modules/identity/scope";
import { createSource, listOwnSources, SOURCE_KINDS, type SourceView } from "@/modules/calendar/store";
import { enqueueCalendarSync } from "@/modules/calendar/sync";

export type SourcesResponse = { sources: SourceView[] };
const Body = z.object({ kind: z.enum(SOURCE_KINDS), url: z.string().max(2048).optional(), label: z.string().max(80).optional(), clientId: z.string().max(80).nullish() });

// The signed-in person's OWN calendars. Nobody else's: a manager, HR or an admin gets only their own list here, and the secret
// address is never returned (only its host). Connecting one queues its first sync.
export const GET = withPlatform(async () => {
  await connection();
  const body: SourcesResponse = { sources: listOwnSources(currentCtx()) };
  return Response.json(body);
});

export const POST = withPlatform(async (req: Request) => {
  await connection();
  const ctx = currentCtx();
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid request." }, { status: 400 });
  const source = createSource(ctx, { ...parsed.data, clientId: parsed.data.clientId ?? null });
  const job = enqueueCalendarSync(ctx.workspaceId, source.id);
  return Response.json({ source, job: { id: job.id } }, { status: 201 });
});
