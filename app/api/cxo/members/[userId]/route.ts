import { connection } from "next/server";
import { z } from "zod";
import { requirePlatform } from "@/lib/platform/context";
import { withPlatform } from "@/lib/platform/guard";
import { ACCESS_LEVELS } from "@/modules/identity/access";
import { MemberError, updateMember } from "@/modules/identity/members";

const Body = z
  .object({ access: z.array(z.enum(ACCESS_LEVELS)).max(ACCESS_LEVELS.length).optional(), personId: z.string().max(200).nullable().optional() })
  .strict()
  .refine((b) => b.access !== undefined || b.personId !== undefined);

// Change a member's access levels, or link / unlink (null) the person they are. The last admin cannot lose admin.
async function patch(req: Request, { params }: { params: Promise<{ userId: string }> }) {
  await connection();
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Nothing valid to change." }, { status: 400 });
  const me = requirePlatform();
  try {
    return Response.json({ member: updateMember(me.workspaceId, me.userId, (await params).userId, parsed.data) });
  } catch (e) {
    if (e instanceof MemberError) return Response.json({ error: e.message }, { status: e.status });
    throw e;
  }
}

export const PATCH = withPlatform(patch, { admin: true });
