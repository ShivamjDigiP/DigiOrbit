import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { callbackRoute } from "@/modules/connectors/routes";

// GET /api/connectors/slack/callback  (same as /api/connectors/[id]/callback with id = slack)
async function callback(req: Request) {
  await connection();
  return callbackRoute(req, "slack");
}

export const GET = withPlatform(callback);
