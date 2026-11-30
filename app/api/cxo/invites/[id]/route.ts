import { connection } from "next/server";
import { requirePlatform } from "@/lib/platform/context";
import { withPlatform } from "@/lib/platform/guard";
import { revokeInvite } from "@/modules/identity/invites";

async function remove(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  await connection();
  const me = requirePlatform();
  return revokeInvite(me.workspaceId, me.userId, (await params).id) ? Response.json({ ok: true }) : Response.json({ error: "No open invite with that id." }, { status: 404 });
}

export const DELETE = withPlatform(remove, { admin: true });
