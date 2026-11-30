import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { startRoute } from "@/modules/connectors/routes";

// GET /api/connectors/slack/start  (same as /api/connectors/[id]/start with id = slack; a static copy so the slack/ folder does not hide it)
async function start(req: Request) {
  await connection();
  return startRoute(req, "slack");
}

export const GET = withPlatform(start);
