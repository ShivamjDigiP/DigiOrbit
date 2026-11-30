// Settings shared by sign-in and storage, all from environment variables.
//
//   AUTH_SECRET            a long random string; the key that seals stored tokens (ClickUp, GitHub, AI keys) at rest.
//   AUTH_GLOBAL_DAILY_CHATS  optional cap on AI questions per day across ALL people (default 1500), so open sign-up can
//                          never use up the shared AI quota.
//   APP_URL                optional public address, e.g. https://digiorbit.example.com (used in invite and Google links).
// Sign-in itself is the DigiOrbit account (lib/platform/auth.ts, cookie "px_session"); ClickUp is a personal connection.
export const SESSION_TTL_SEC = 30 * 24 * 3600;

export const authEnabled = () => !!process.env.AUTH_SECRET;

export const globalDailyChats = () => Math.max(1, Number(process.env.AUTH_GLOBAL_DAILY_CHATS) || 1500);

// The address people are sent back to. Prefer the configured one; otherwise trust the request's own host.
export function appOrigin(req: Request): string {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/+$/, "");
  const proto = req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol.replace(":", "");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? new URL(req.url).host;
  return `${proto}://${host}`;
}

export const isSecure = (req: Request) => appOrigin(req).startsWith("https://");

// Only same-site relative paths are allowed as "where to go after login" (prevents open redirects).
export const safeNext = (next: string | null | undefined) => (next && /^\/(?![/\\])/.test(next) ? next : "/");
