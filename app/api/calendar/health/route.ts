import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { currentCtx } from "@/modules/identity/scope";
import { calendarHealth, type CalendarHealth } from "@/modules/calendar/store";

export type CalendarHealthResponse = CalendarHealth;

// Org-level calendar health for /admin/connectors: counts and states only, no addresses and no names.
export const GET = withPlatform(
  async () => {
    await connection();
    const body: CalendarHealthResponse = calendarHealth(currentCtx().workspaceId);
    return Response.json(body);
  },
  { write: true },
);
