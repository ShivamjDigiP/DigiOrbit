import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { callbackRoute } from "@/modules/connectors/routes";

// GET /api/connectors/[id]/callback?code=&state=  -> 302 back to the app. The state cookie must match, and the person who started it must be the one finishing it.
type Ctx = { params: Promise<{ id: string }> };

async function callback(req: Request, { params }: Ctx) {
  await connection();
  return callbackRoute(req, (await params).id);
}

export const GET = withPlatform(callback);
