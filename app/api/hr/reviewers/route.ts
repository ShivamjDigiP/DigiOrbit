import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { currentCtx } from "@/modules/identity/scope";
import { guarded } from "@/modules/kudos/errors";
import { reviewerSpread } from "@/modules/kudos/hr";

// GET /api/hr/reviewers -> ReviewersResponse: pending and decided counts per reviewer, A to Z. HR only.
async function get() {
  await connection();
  return guarded(() => Response.json(reviewerSpread(currentCtx())));
}

export const GET = withPlatform(get);
