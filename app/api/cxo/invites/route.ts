import { connection } from "next/server";
import { z } from "zod";
import { appOrigin } from "@/lib/auth/config";
import { requirePlatform } from "@/lib/platform/context";
import { withPlatform } from "@/lib/platform/guard";
import { ACCESS_LEVELS } from "@/modules/identity/access";
import { createInvite, InviteError, listInvites } from "@/modules/identity/invites";

async function list() {
  await connection();
  return Response.json({ invites: listInvites(requirePlatform().workspaceId) });
}

const Body = z.object({ email: z.string().max(200), access: z.array(z.enum(ACCESS_LEVELS)).max(ACCESS_LEVELS.length).optional(), personId: z.string().max(200).nullable().optional() }).strict();

// Creates an invite. The link (with the token) is returned ONCE, here: only its hash is stored.
async function create(req: Request) {
  await connection();
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Enter an e-mail address and valid access levels." }, { status: 400 });
  const me = requirePlatform();
  try {
    const { invite, token } = createInvite(me.workspaceId, me.userId, parsed.data);
    return Response.json({ invite, link: `${appOrigin(req)}/login?invite=${token}` }, { status: 201 });
  } catch (e) {
    if (e instanceof InviteError) return Response.json({ error: e.message }, { status: e.status });
    throw e;
  }
}

export const GET = withPlatform(list, { admin: true });
export const POST = withPlatform(create, { admin: true });
