import { randomBytes } from "node:crypto";
import { envAllowedDomains } from "./auth";
import { allJoinDomains } from "@/modules/identity/members";

// Google sign-in (OAuth authorization-code flow). Only active when GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are set.
// NOTE: written from Google's documentation and not yet run against a live Google project (no credentials were available).
// Add http(s)://<your host>/api/platform/google/callback as an authorised redirect URI in Google Cloud Console.
export const STATE_COOKIE = "px_oauth";
export const INVITE_COOKIE = "px_invite"; // the invite token carried through the Google round trip
export const googleEnabled = () => !!process.env.GOOGLE_CLIENT_ID && !!process.env.GOOGLE_CLIENT_SECRET;
export const redirectUri = (origin: string) => `${origin}/api/platform/google/callback`;
export const newState = () => randomBytes(24).toString("base64url");

// Which e-mail domains Google sign-in is for: the operator's PLATFORM_ALLOWED_EMAIL_DOMAINS when set, else the orgs' join
// domains. Empty means any. The server re-checks every new account (lib/platform/auth.ts), this only guides Google.
export const googleDomains = (): string[] => {
  const env = envAllowedDomains();
  return env.length ? env : allJoinDomains();
};

// Google's "hd" hint narrows the account chooser to one domain. Only sent when there is exactly one, and never for an
// invite (the invited address may be on another domain).
export const hostedDomainHint = (opts: { invite?: boolean } = {}): string | null => {
  if (opts.invite) return null;
  const list = googleDomains();
  return list.length === 1 ? list[0] : null;
};

export function authorizeUrl(origin: string, state: string, opts: { hd?: string | null } = {}) {
  const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  const q = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!,
    redirect_uri: redirectUri(origin),
    response_type: "code",
    scope: "openid email profile",
    state,
    prompt: "select_account",
  });
  if (opts.hd) q.set("hd", opts.hd);
  u.search = q.toString();
  return u.toString();
}

export type GoogleProfile = { sub: string; email: string; name: string };

export async function exchangeCode(origin: string, code: string): Promise<GoogleProfile> {
  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: process.env.GOOGLE_CLIENT_ID!, client_secret: process.env.GOOGLE_CLIENT_SECRET!, redirect_uri: redirectUri(origin), grant_type: "authorization_code" }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!tokenRes.ok) throw new Error("Google did not accept the sign-in code.");
  const { access_token } = (await tokenRes.json()) as { access_token?: string };
  if (!access_token) throw new Error("Google returned no access token.");
  // Ask Google who this is over TLS with the fresh access token, rather than trusting an unverified ID token
  const infoRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", { headers: { Authorization: `Bearer ${access_token}` }, signal: AbortSignal.timeout(15_000) });
  if (!infoRes.ok) throw new Error("Could not read your Google profile.");
  const info = (await infoRes.json()) as { sub?: string; email?: string; email_verified?: boolean; name?: string };
  if (!info.sub || !info.email) throw new Error("Google did not share an e-mail address.");
  if (!info.email_verified) throw new Error("Your Google e-mail address is not verified.");
  return { sub: info.sub, email: info.email, name: info.name ?? info.email };
}
