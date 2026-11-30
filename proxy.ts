import { NextResponse, type NextRequest } from "next/server";

// First gate for every request. This only checks that a session cookie exists; the API routes and pages validate it
// properly (lib/platform/guard.ts for the platform, lib/auth/guard.ts for the personal "My work" routes).
// There is ONE sign-in: a DigiOrbit account (cookie "px_session"). ClickUp is a personal connection made afterwards.
const PUBLIC = [
  /^\/login(\/|$)/,
  /^\/invite\//, // invite links are opened before the person has an account
  /^\/api\/platform\/(login|signup|logout|me|google|invite)(\/|$)/,
  /^\/api\/health$/, // uptime monitors cannot sign in
  /^\/api\/connectors\/slack\/(commands|events)$/, // Slack calls these; each request is proven by Slack's signature, not a session
  /^\/api\/cron\//, // the scheduler cannot sign in; these routes check a secret instead
  /^\/manifest\.webmanifest$/,
  /^\/sw\.js$/,
  /^\/offline(\/|$)/,
  /^\/pwa-(icon|splash)\//,
  /^\/icon/,
  /^\/favicon\.ico$/,
  /^\/debug-viewport(\/|$)/,
];

export function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  if (PUBLIC.some((r) => r.test(pathname)) || req.cookies.has("px_session")) return NextResponse.next();

  if (pathname.startsWith("/api/")) return NextResponse.json({ error: "Please sign in.", signIn: true, platformSignIn: true }, { status: 401 });
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = pathname === "/" ? "" : `?next=${encodeURIComponent(pathname + search)}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image).*)"],
};
