import { connection } from "next/server";
import { requirePlatform } from "@/lib/platform/context";
import { withPlatform } from "@/lib/platform/guard";
import { getOrg } from "@/modules/identity/members";

// Who is signed in, for the UI: their name, the person they are (null until linked), access levels and org name.
async function me() {
  await connection();
  const ctx = requirePlatform();
  return Response.json({ name: ctx.name, email: ctx.email, personId: ctx.personId, access: ctx.access, orgName: getOrg(ctx.workspaceId)?.name ?? "Workspace" });
}

export const GET = withPlatform(me);
