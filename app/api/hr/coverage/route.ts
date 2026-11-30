import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { currentCtx } from "@/modules/identity/scope";
import { guarded } from "@/modules/kudos/errors";
import { coverage } from "@/modules/kudos/hr";

// GET /api/hr/coverage -> CoverageResponse. Every active person, A to Z, with the last recognition date and a neutral reason when nothing
// was recognised in 30/60/90 days. HR, leadership and admins only. Never ordered by anything but the name.
async function get() {
  await connection();
  return guarded(() => Response.json(coverage(currentCtx())));
}

export const GET = withPlatform(get);
