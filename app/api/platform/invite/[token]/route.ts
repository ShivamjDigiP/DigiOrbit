import { connection } from "next/server";
import { clientIp, limit } from "@/lib/ratelimit";
import { ACCESS_LABEL } from "@/modules/identity/access";
import { inviteByToken } from "@/modules/identity/invites";

// What an invite link is for, shown before signing up or in: which org and which e-mail. No session needed; the token is the key.
export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  await connection();
  const gate = await limit(`px-invite:${clientIp(req)}`, 30, 600);
  if (!gate.ok) return Response.json({ error: "Too many attempts. Try again later." }, { status: 429 });
  const inv = inviteByToken((await params).token);
  if (!inv) return Response.json({ error: "This invitation link is not valid any more. Ask for a new one." }, { status: 404 });
  return Response.json({ email: inv.email, orgName: inv.orgName, access: inv.access, accessLabels: inv.access.map((a) => ACCESS_LABEL[a]), expiresAt: inv.expiresAt });
}
