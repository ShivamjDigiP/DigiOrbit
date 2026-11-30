import { connection } from "next/server";
import { z } from "zod";
import { checkOrigin } from "@/lib/auth/guard";
import { isSecure } from "@/lib/auth/config";
import { clientIp, limit } from "@/lib/ratelimit";
import { authenticate, createSession, destinationFor, normalizeEmail, resolveSession, sessionCookie } from "@/lib/platform/auth";
import { acceptInvite, InviteError } from "@/modules/identity/invites";

const Body = z.object({ email: z.string().max(200), password: z.string().max(200), inviteToken: z.string().max(100).optional() });

export async function POST(req: Request) {
  await connection();
  const blocked = checkOrigin(req);
  if (blocked) return blocked;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Enter your e-mail and password." }, { status: 400 });
  // limits per address AND per e-mail, so neither one machine nor one targeted account can be hammered
  const [byIp, byEmail] = await Promise.all([limit(`px-login-ip:${clientIp(req)}`, 30, 600), limit(`px-login-email:${normalizeEmail(parsed.data.email)}`, 8, 600)]);
  if (!byIp.ok || !byEmail.ok) return Response.json({ error: "Too many attempts. Wait a few minutes and try again." }, { status: 429 });

  const who = await authenticate(parsed.data.email, parsed.data.password);
  if (!who) return Response.json({ error: "E-mail or password is wrong." }, { status: 401 }); // same message either way

  // signing in from an invite link: join that org and open it. A stale or mismatched invite still signs in as usual.
  let workspaceId = who.workspaceId;
  let invite: { ok: true } | { ok: false; error: string } | undefined;
  if (parsed.data.inviteToken) {
    try {
      workspaceId = acceptInvite(parsed.data.inviteToken, who.userId);
      invite = { ok: true };
    } catch (e) {
      if (!(e instanceof InviteError)) throw e;
      invite = { ok: false, error: e.message };
    }
  }
  const { token, expiresAt } = createSession(who.userId, workspaceId);
  const ctx = resolveSession(token);
  return Response.json({ ok: true, role: ctx?.role, destination: ctx ? destinationFor(ctx) : "/", ...(invite ? { invite } : {}) }, { headers: { "Set-Cookie": sessionCookie(token, expiresAt, isSecure(req)) } });
}
