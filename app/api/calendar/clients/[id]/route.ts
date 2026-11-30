import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { currentCtx } from "@/modules/identity/scope";
import { deleteClient, saveClient } from "@/modules/calendar/store";
import { ClientBody } from "@/modules/calendar/schemas";

export const PATCH = withPlatform(
  async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
    await connection();
    const ctx = currentCtx();
    const { id } = await params;
    const parsed = ClientBody.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return Response.json({ error: "Give the client a name, and domains like acme.com." }, { status: 400 });
    return Response.json({ client: saveClient(ctx.workspaceId, ctx.userId, parsed.data, id) });
  },
  { write: true },
);

export const DELETE = withPlatform(
  async (_req: Request, { params }: { params: Promise<{ id: string }> }) => {
    await connection();
    const ctx = currentCtx();
    const { id } = await params;
    return deleteClient(ctx.workspaceId, ctx.userId, id) ? Response.json({ ok: true }) : Response.json({ error: "Client not found." }, { status: 404 });
  },
  { write: true },
);
