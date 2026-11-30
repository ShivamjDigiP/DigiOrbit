import { connection } from "next/server";
import { reportError } from "@/lib/observability";
import { handleKudosCommand, verifySlackSignature } from "@/modules/connectors/adapters/slack";
import { connectorDeps } from "@/modules/connectors/deps";

// POST /api/connectors/slack/commands  (Slack slash command /kudos). Public path: no DigiOrbit session, the request is proven by
// Slack's signature (SLACK_SIGNING_SECRET) and a 5 minute replay window. Answers a private (ephemeral) message.
//   503 when Slack is not configured on this server, 401 when the signature is missing, stale or wrong.
export async function POST(req: Request) {
  await connection();
  const deps = connectorDeps();
  const secret = deps.env.SLACK_SIGNING_SECRET?.trim();
  if (!secret) return Response.json({ error: "Slack is not set up on this server." }, { status: 503 });
  const raw = await req.text();
  const v = verifySlackSignature(secret, { signature: req.headers.get("x-slack-signature"), timestamp: req.headers.get("x-slack-request-timestamp") }, raw, deps.now);
  if (!v.ok) return Response.json({ error: "Request not verified." }, { status: 401 });
  try {
    return Response.json(await handleKudosCommand(new URLSearchParams(raw), deps));
  } catch (e) {
    reportError(e, "slack /kudos");
    return Response.json({ response_type: "ephemeral", text: "Something went wrong on our side. Try again in a moment." });
  }
}
