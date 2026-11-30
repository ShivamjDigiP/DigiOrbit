import { connection } from "next/server";
import { db } from "@/lib/db";
import { withPlatform } from "@/lib/platform/guard";
import { currentCtx } from "@/modules/identity/scope";

// GET /api/kudos/recipients -> { people: { id, name, team }[] }
// Anyone can give kudos to anyone in their org, so the picker needs every active person's name (and team), A to Z.
// Names only: no role, no email, no work data. The caller is left out because nobody can give kudos to themselves.
async function recipients() {
  await connection();
  const ctx = currentCtx();
  const rows = db()
    .prepare("SELECT id, name, team FROM people WHERE workspace_id = ? AND active = 1 ORDER BY name COLLATE NOCASE")
    .all(ctx.workspaceId) as { id: string; name: string; team: string | null }[];
  return Response.json({ people: rows.filter((p) => p.id !== ctx.personId) });
}

export const GET = withPlatform(recipients);
