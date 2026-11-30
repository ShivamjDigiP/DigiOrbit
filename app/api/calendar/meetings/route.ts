import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { periodParam } from "@/lib/platform/params";
import { currentCtx } from "@/modules/identity/scope";
import { listMeetings, type MeetingView } from "@/modules/calendar/store";

export type MeetingsResponse = { personId: string | null; period: { from: number | null; to: number }; meetings: MeetingView[] };

// A person's meetings: time, length, counts, attendee company domains and the client tag. Never titles unless the org opted
// in, never attendee names or e-mails (they are not stored). Without personId it is the caller's own. Anyone else needs to be
// allowed to view that person (self, reporting chain, HR, leadership, admins): otherwise 403.
export const GET = withPlatform(async (req: Request) => {
  await connection();
  const ctx = currentCtx();
  const url = new URL(req.url);
  const period = periodParam(req);
  const personId = url.searchParams.get("personId") || ctx.personId;
  const from = period.from ?? (period.days > 0 ? period.now - period.days * 86_400_000 : null);
  const body: MeetingsResponse = { personId, period: { from, to: period.now }, meetings: personId ? listMeetings(ctx, { personId, from, to: period.now }) : [] };
  return Response.json(body);
});
