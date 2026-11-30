import { connection } from "next/server";
import { requirePlatform } from "@/lib/platform/context";
import { withPlatform } from "@/lib/platform/guard";
import { listAudit } from "@/modules/audit";

// Who changed what, newest first. ?limit=1..500 (default 100); next page: ?before=<at>&beforeId=<id> of the last entry.
async function list(req: Request) {
  await connection();
  const q = new URL(req.url).searchParams;
  const n = (k: string) => {
    const v = Number(q.get(k));
    return q.get(k) !== null && Number.isFinite(v) && v > 0 ? Math.floor(v) : undefined;
  };
  const beforeId = q.get("beforeId")?.slice(0, 64) || undefined;
  return Response.json({ entries: listAudit(requirePlatform().workspaceId, { limit: n("limit"), before: n("before"), beforeId }) });
}

export const GET = withPlatform(list, { admin: true });
