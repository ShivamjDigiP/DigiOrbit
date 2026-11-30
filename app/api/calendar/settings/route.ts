import { connection } from "next/server";
import { z } from "zod";
import { withPlatform } from "@/lib/platform/guard";
import { currentCtx } from "@/modules/identity/scope";
import { getSettings, updateSettings, type CalendarSettings } from "@/modules/calendar/store";

export type CalendarSettingsResponse = CalendarSettings;
const Body = z.object({ storeTitles: z.boolean().optional(), internalDomains: z.array(z.string().max(120)).max(30).optional() });

// Org calendar settings. Everyone may read them (it is the promise about what is kept); only an admin changes them.
// storeTitles (calendar_store_titles) is OFF by default: turning it on keeps titles of meetings synced from then on, turning
// it off deletes the titles already kept.
export const GET = withPlatform(async () => {
  await connection();
  const body: CalendarSettingsResponse = getSettings(currentCtx().workspaceId);
  return Response.json(body);
});

export const PATCH = withPlatform(
  async (req: Request) => {
    await connection();
    const ctx = currentCtx();
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return Response.json({ error: "Invalid request." }, { status: 400 });
    const body: CalendarSettingsResponse = updateSettings(ctx.workspaceId, ctx.userId, parsed.data);
    return Response.json(body);
  },
  { admin: true },
);
