import { connection } from "next/server";
import { requirePlatform } from "@/lib/platform/context";
import { withPlatform } from "@/lib/platform/guard";
import { listMembers } from "@/modules/identity/members";

// The org's logins, A to Z: name, e-mail, access levels, linked person, last sign-in.
async function list() {
  await connection();
  return Response.json({ members: listMembers(requirePlatform().workspaceId) });
}

export const GET = withPlatform(list, { admin: true });
