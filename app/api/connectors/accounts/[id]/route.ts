import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { currentCtx } from "@/modules/identity/scope";
import { guarded, jsonBody } from "@/modules/connectors/http";
import { patchAccount, unlinkAccount } from "@/modules/connectors/service";

type Ctx = { params: Promise<{ id: string }> };

// DELETE /api/connectors/accounts/[id] -> { ok: true, purged: string[], revoked: boolean }
// Unlinks: revokes at the provider (best effort), then deletes the account and everything cached from it. Collection stops at once
// (a sync already queued finds nothing). Your own account, or any account for admins and leadership. Audited.
async function unlink(_req: Request, { params }: Ctx) {
  await connection();
  const { id } = await params;
  return guarded(async () => Response.json({ ok: true, ...(await unlinkAccount(currentCtx(), id)) }));
}

// PATCH /api/connectors/accounts/[id]  { settings?: {channelId, postHighlights, activityCounts, kudosEmoji, projectIds, mirrorTags}, label?, clientTag?, status?: "active"|"paused" } -> { account }
async function patch(req: Request, { params }: Ctx) {
  await connection();
  const { id } = await params;
  return guarded(async () => Response.json({ account: patchAccount(currentCtx(), id, await jsonBody(req)) }));
}

export const DELETE = withPlatform(unlink);
export const PATCH = withPlatform(patch);
