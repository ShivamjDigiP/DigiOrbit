import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { currentCtx } from "@/modules/identity/scope";
import { listForCaller } from "@/modules/connectors/service";

// GET /api/connectors -> { items: ConnectorItem[] }
// The registry with health, for the caller: person connectors (calendars) with their OWN accounts for everyone; org connectors
// (Slack, Figma) with the org's accounts for admins and leadership. Never any token. A connector whose keys are not on the server
// answers health.state "not_configured" with a plain message.
async function list() {
  await connection();
  return Response.json(listForCaller(currentCtx()), { headers: { "Cache-Control": "no-store" } });
}

export const GET = withPlatform(list);
