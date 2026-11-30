import { connection } from "next/server";
import { z } from "zod";
import { requirePlatform } from "@/lib/platform/context";
import { withPlatform } from "@/lib/platform/guard";
import { getOrg, MemberError, updateOrg } from "@/modules/identity/members";

async function read() {
  await connection();
  const org = getOrg(requirePlatform().workspaceId);
  return org ? Response.json({ org }) : Response.json({ error: "No such org." }, { status: 404 });
}

const Body = z.object({ name: z.string().max(80).optional(), joinDomains: z.array(z.string().max(253)).max(10).optional() }).strict().refine((b) => b.name !== undefined || b.joinDomains !== undefined);

// Rename the org, or set the e-mail domains whose people join it automatically as employees.
async function write(req: Request) {
  await connection();
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Nothing valid to change." }, { status: 400 });
  const me = requirePlatform();
  try {
    return Response.json({ org: updateOrg(me.workspaceId, me.userId, parsed.data) });
  } catch (e) {
    if (e instanceof MemberError) return Response.json({ error: e.message }, { status: e.status });
    throw e;
  }
}

export const GET = withPlatform(read, { admin: true });
export const PUT = withPlatform(write, { admin: true });
