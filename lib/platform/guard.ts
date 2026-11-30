import { checkOrigin } from "../auth/guard";
import { reportError } from "../observability";
import { cookieValue, resolveSession, SESSION_COOKIE } from "./auth";
import { runAsPlatform, type PlatformCtx } from "./context";
import { canManageOrg, has } from "@/modules/identity/access";
import { seesTeam } from "@/modules/identity/policy";

// Wraps a platform API route: blocks cross-site requests, requires a session, checks what the route needs, and runs the
// route "as" the signed-in person so every query is scoped to THEIR org. The org never comes from the request body or URL.
//   (default)       any member: the route itself scopes data to what this login may see (modules/identity/policy.ts)
//   { team: true }  team-wide screens (overview, projects, repositories, the CXO chat): managers, HR, leadership, admins
//   { write: true } org setup (integrations, people's roles and managers, projects, templates): admins and leadership
//   { admin: true } members, invites, org settings and the audit log: org admins only (02-architecture §7 canAdmin)
type Handler<A extends unknown[]> = (req: Request, ...rest: A) => Promise<Response> | Response;

export const platformSession = (req: Request): PlatformCtx | null => resolveSession(cookieValue(req.headers.get("cookie"), SESSION_COOKIE));

export function withPlatform<A extends unknown[]>(handler: Handler<A>, opts: { write?: boolean; team?: boolean; admin?: boolean } = {}): Handler<A> {
  return async (req, ...rest) => {
    const blocked = checkOrigin(req);
    if (blocked) return blocked;
    const ctx = platformSession(req);
    if (!ctx) return Response.json({ error: "Please sign in.", platformSignIn: true }, { status: 401 });
    if (opts.write && !canManageOrg(ctx)) return Response.json({ error: "Your access level does not allow changing this." }, { status: 403 });
    if (opts.admin && !has(ctx, "org_admin")) return Response.json({ error: "Only an org admin can do this." }, { status: 403 });
    if (opts.team && !seesTeam(ctx)) return Response.json({ error: "Team screens are for managers, HR and leadership. Your own page is under My page.", ownPage: ctx.personId }, { status: 403 });
    try {
      return await runAsPlatform(ctx, () => handler(req, ...rest));
    } catch (e) {
      const status = (e as { status?: number }).status;
      if (status === 403 || status === 400 || status === 404) return Response.json({ error: (e as Error).message }, { status });
      const errorId = reportError(e, `api ${new URL(req.url).pathname}`);
      return Response.json({ error: "Something went wrong on our side. It has been reported.", errorId }, { status: 500 });
    }
  };
}
