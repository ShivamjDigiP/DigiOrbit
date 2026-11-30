import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { currentCtx } from "@/modules/identity/scope";
import { listClients, saveClient, type CalendarClient } from "@/modules/calendar/store";
import { ClientBody } from "@/modules/calendar/schemas";

export type ClientsResponse = { clients: CalendarClient[] };

// Clients and the attendee domains that map a meeting to them. Any member can list them (to pick one for a calendar); only
// admins and leadership change them.
export const GET = withPlatform(async () => {
  await connection();
  const body: ClientsResponse = { clients: listClients(currentCtx().workspaceId) };
  return Response.json(body);
});

export const POST = withPlatform(
  async (req: Request) => {
    await connection();
    const ctx = currentCtx();
    const parsed = ClientBody.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return Response.json({ error: "Give the client a name, and domains like acme.com." }, { status: 400 });
    return Response.json({ client: saveClient(ctx.workspaceId, ctx.userId, parsed.data) }, { status: 201 });
  },
  { write: true },
);
