import { connection } from "next/server";
import { z } from "zod";
import { withPlatform } from "@/lib/platform/guard";
import { currentCtx } from "@/modules/identity/scope";
import { addTag, CalendarError, listTags, type CalendarTag } from "@/modules/calendar/store";

export type TagsResponse = { tags: CalendarTag[] };
const Body = z.object({ clientId: z.string().min(1).max(80), pattern: z.string().min(2).max(60) });

// The signed-in person's own tag patterns, such as "[Acme]": a meeting in THEIR calendar whose title or organiser contains
// one is tagged to that client (the title is read in memory and dropped).
export const GET = withPlatform(async () => {
  await connection();
  const ctx = currentCtx();
  const body: TagsResponse = { tags: ctx.personId ? listTags(ctx.workspaceId, ctx.personId) : [] };
  return Response.json(body);
});

export const POST = withPlatform(async (req: Request) => {
  await connection();
  const ctx = currentCtx();
  if (!ctx.personId) throw new CalendarError("Your login is not linked to a person yet.", 403);
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "A tag is 2 to 60 characters, for example [Acme]." }, { status: 400 });
  return Response.json({ tag: addTag(ctx.workspaceId, ctx.personId, parsed.data) }, { status: 201 });
});
