import { cookies } from "next/headers";
import { runAs, type AuthCtx } from "./context";
import { cookieValue, resolveSession, SESSION_COOKIE } from "../platform/auth";
import { readSecret } from "../connections/secrets";
import { reportError, setReportingUser } from "../observability";

// Defends against other websites making your browser send requests to this app (CSRF).
// Browsers always say where a request came from; if it came from somewhere else, refuse it.
export function checkOrigin(req: Request): Response | null {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return null;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  const origin = req.headers.get("origin");
  const forbidden = () => Response.json({ error: "Request blocked: it did not come from this app." }, { status: 403 });
  if (origin) {
    try {
      return new URL(origin).host === host ? null : forbidden();
    } catch {
      return forbidden();
    }
  }
  const site = req.headers.get("sec-fetch-site");
  return site && !["same-origin", "none"].includes(site) ? forbidden() : null;
}

type Handler<A extends unknown[]> = (req: Request, ...rest: A) => Promise<Response> | Response;

// Who is signed in, as the personal-assistant routes see them. The login is the DigiOrbit account (cookie "px_session");
// the ClickUp token is that person's OWN connection (Configs), read once per request. No token yet = "" and ClickUp calls
// say so clearly (lib/clickup/client.ts); in development CLICKUP_API_TOKEN from .env.local still stands in.
async function authFrom(cookie: string | null): Promise<AuthCtx | null> {
  const p = resolveSession(cookieValue(cookie, SESSION_COOKIE));
  if (!p) return null;
  const ctx: AuthCtx = { userId: p.userId, token: "", scheme: "raw", email: p.email, name: p.name };
  ctx.token = (await runAs(ctx, () => readSecret("clickup")).catch(() => null)) ?? "";
  return ctx;
}

// Wraps an API route: blocks cross-site requests, requires a signed-in person, and runs the route "as" that person so
// every ClickUp call and every stored item automatically belongs to them.
export function withAuth<A extends unknown[]>(handler: Handler<A>): Handler<A> {
  return async (req, ...rest) => {
    const blocked = checkOrigin(req);
    if (blocked) return blocked;
    const ctx = await authFrom(req.headers.get("cookie"));
    if (!ctx) return Response.json({ error: "Please sign in.", signIn: true, platformSignIn: true }, { status: 401 });
    setReportingUser(ctx.userId);
    // Anything a route throws is reported and answered with a clear message, never a blank 500 page.
    try {
      return await runAs(ctx, () => handler(req, ...rest));
    } catch (e) {
      const errorId = reportError(e, `api ${new URL(req.url).pathname}`);
      return Response.json({ error: "Something went wrong on our side. It has been reported.", errorId }, { status: 500 });
    }
  };
}

// The same idea for server-rendered pages: returns who is signed in (or null) from the cookie.
export async function pageAuth(): Promise<AuthCtx | null> {
  return authFrom(`${SESSION_COOKIE}=${encodeURIComponent((await cookies()).get(SESSION_COOKIE)?.value ?? "")}`);
}
