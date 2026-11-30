import { connection } from "next/server";
import { reportError } from "@/lib/observability";
import { handleSlackEvent, verifySlackSignature, type SlackEnvelope } from "@/modules/connectors/adapters/slack";
import { connectorDeps } from "@/modules/connectors/deps";

// POST /api/connectors/slack/events  (Slack Events API: reaction_added for emoji kudos, optional message counts, app_uninstalled).
// Public path, proven by Slack's signature and a 5 minute replay window. Answers 200 quickly; the url_verification challenge is echoed.
//   503 when Slack is not configured on this server, 401 when the signature is missing, stale or wrong.
export async function POST(req: Request) {
  await connection();
  const deps = connectorDeps();
  const secret = deps.env.SLACK_SIGNING_SECRET?.trim();
  if (!secret) return Response.json({ error: "Slack is not set up on this server." }, { status: 503 });
  const raw = await req.text();
  const v = verifySlackSignature(secret, { signature: req.headers.get("x-slack-signature"), timestamp: req.headers.get("x-slack-request-timestamp") }, raw, deps.now);
  if (!v.ok) return Response.json({ error: "Request not verified." }, { status: 401 });
  let env: SlackEnvelope;
  try {
    env = JSON.parse(raw) as SlackEnvelope;
  } catch {
    return Response.json({ error: "Not understood." }, { status: 400 });
  }
  try {
    const r = await handleSlackEvent(env, deps);
    return r.handled === "challenge" ? Response.json({ challenge: r.challenge }) : Response.json({ ok: true });
  } catch (e) {
    reportError(e, "slack event");
    return Response.json({ ok: true }); // never make Slack retry a request that will fail the same way
  }
}
