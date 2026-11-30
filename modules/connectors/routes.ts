import { currentCtx } from "@/modules/identity/scope";
import { guarded } from "./http";
import { completeConnect, startConnect } from "./service";

// Shared bodies of the OAuth start and callback routes (app/api/connectors/[id]/... and the fixed slack/... copies, which exist so
// the static slack/ folder never hides them). Both run inside withPlatform: the person must be signed in to DigiOrbit.

// GET /api/connectors/<id>/start?clientTag=&label=   -> 302 to the provider (or { url } for Accept: application/json)
export const startRoute = (req: Request, id: string) =>
  guarded(() => {
    const q = new URL(req.url).searchParams;
    const { url, cookie } = startConnect(req, currentCtx(), id, { clientTag: q.get("clientTag"), label: q.get("label") });
    if ((req.headers.get("accept") ?? "").includes("application/json")) return Response.json({ url }, { headers: { "Set-Cookie": cookie, "Cache-Control": "no-store" } });
    return new Response(null, { status: 302, headers: { Location: url, "Set-Cookie": cookie, "Cache-Control": "no-store" } });
  });

// GET /api/connectors/<id>/callback?code=&state=   -> 302 to /connections (or /admin/connectors) with ?connected= or ?error=
export const callbackRoute = (req: Request, id: string) =>
  guarded(async () => {
    const r = await completeConnect(req, currentCtx(), id);
    return new Response(null, { status: 302, headers: { Location: r.location, "Set-Cookie": r.clearCookie, "Cache-Control": "no-store" } });
  });
