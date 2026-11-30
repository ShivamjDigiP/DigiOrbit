import { connection } from "next/server";
import { requirePlatform } from "@/lib/platform/context";
import { withPlatform } from "@/lib/platform/guard";
import { pickProvider } from "@/modules/ai/providers";
import { usage } from "@/modules/ai/runs";

// AI spend this month against the org's cap, and runs by job. Org admins only. No prompts or replies are ever stored.
async function get() {
  await connection();
  const provider = await pickProvider();
  return Response.json({ ...usage(requirePlatform().workspaceId), provider: provider ? { id: provider.id, model: provider.model } : null });
}

export const GET = withPlatform(get, { admin: true });
