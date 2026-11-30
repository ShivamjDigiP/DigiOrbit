import { connection } from "next/server";
import { appOrigin, isSecure } from "@/lib/auth/config";
import { authorizeUrl, googleEnabled, hostedDomainHint, INVITE_COOKIE, newState, STATE_COOKIE } from "@/lib/platform/google";

const TOKEN = /^[A-Za-z0-9_-]{20,100}$/;

export async function GET(req: Request) {
  await connection();
  const origin = appOrigin(req);
  if (!googleEnabled()) return Response.redirect(`${origin}/login?error=google_unavailable`, 303);
  const state = newState();
  const invite = new URL(req.url).searchParams.get("invite");
  const withInvite = !!invite && TOKEN.test(invite);
  const secure = isSecure(req) ? "; Secure" : "";
  const headers = new Headers({ Location: authorizeUrl(origin, state, { hd: hostedDomainHint({ invite: withInvite }) }) });
  // short-lived and tied to this browser: the callback only proceeds when it comes back with the same value
  headers.append("Set-Cookie", `${STATE_COOKIE}=${state}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600${secure}`);
  // an invite link opened before choosing Google: remembered for the callback (validated there)
  if (withInvite) headers.append("Set-Cookie", `${INVITE_COOKIE}=${invite}; Path=/api/platform/google; HttpOnly; SameSite=Lax; Max-Age=600${secure}`);
  return new Response(null, { status: 303, headers });
}
