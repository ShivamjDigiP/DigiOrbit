import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { currentCtx } from "@/modules/identity/scope";
import { guarded } from "@/modules/kudos/errors";
import { listFeed, type FeedOpts } from "@/modules/kudos/kudos";

// GET /api/kudos/feed?scope=all|team|sent|received|hidden&limit=30&before=<ms>  -> KudosFeedResponse
// Only kudos this login may see (modules/kudos/kudos.ts canSeeKudos). "hidden" is for HR and admins.
const SCOPES = ["all", "team", "sent", "received", "hidden"] as const;

async function feed(req: Request) {
  await connection();
  return guarded(() => {
    const q = new URL(req.url).searchParams;
    const scope = q.get("scope") ?? "all";
    const before = q.get("before");
    const limit = q.get("limit");
    const opts: FeedOpts = {
      scope: (SCOPES as readonly string[]).includes(scope) ? (scope as FeedOpts["scope"]) : "all",
      limit: limit && Number.isFinite(Number(limit)) ? Number(limit) : undefined,
      before: before && Number.isFinite(Number(before)) ? Number(before) : undefined,
    };
    return Response.json(listFeed(currentCtx(), opts));
  });
}

export const GET = withPlatform(feed);
