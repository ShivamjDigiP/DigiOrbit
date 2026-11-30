import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { currentCtx } from "@/modules/identity/scope";
import { guarded } from "@/modules/kudos/errors";
import { staleQueue } from "@/modules/kudos/hr";

// GET /api/hr/stale -> StaleResponse: highlights pending for more than 14 days, oldest first. HR only.
async function get() {
  await connection();
  return guarded(() => Response.json(staleQueue(currentCtx())));
}

export const GET = withPlatform(get);
