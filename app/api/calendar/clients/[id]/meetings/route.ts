import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { periodParam } from "@/lib/platform/params";
import { currentCtx } from "@/modules/identity/scope";
import { clientMeetings, type ClientMeetingSummary } from "@/modules/calendar/store";

export type ClientMeetingsResponse = ClientMeetingSummary;

// One client's meetings, as far as THIS login may see the people who held them. People A to Z with plain counts and hours.
export const GET = withPlatform(
  async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
    await connection();
    const { id } = await params;
    const period = periodParam(req);
    const from = period.from ?? (period.days > 0 ? period.now - period.days * 86_400_000 : null);
    const body: ClientMeetingsResponse = clientMeetings(currentCtx(), { clientId: id }, { from, to: period.now });
    return Response.json(body);
  },
  { team: true },
);
