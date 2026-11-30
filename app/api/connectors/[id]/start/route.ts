import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { startRoute } from "@/modules/connectors/routes";

// GET /api/connectors/[id]/start?clientTag=&label=  -> 302 to the provider's sign-in. 409 when the connector is not configured.
type Ctx = { params: Promise<{ id: string }> };

async function start(req: Request, { params }: Ctx) {
  await connection();
  return startRoute(req, (await params).id);
}

export const GET = withPlatform(start);
