import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { currentCtx } from "@/modules/identity/scope";
import { bodyOf, guarded } from "@/modules/kudos/errors";
import { sendKudos } from "@/modules/kudos/kudos";

// POST /api/kudos  { toPersonId, message, evidenceUrls?, valueTag?, visibility?: "org"|"team"|"private" }  -> KudosSendResponse (201)
// Limits (5 a week, 2 to the same person, no self-kudos, message required) are enforced here on the server: 429 with code
// "weekly_limit" or "per_person_limit", 400 for the rest. The sender is always the signed-in person; a body cannot name another sender.
async function send(req: Request) {
  await connection();
  return guarded(async () => Response.json(sendKudos(currentCtx(), await bodyOf(req)), { status: 201 }));
}

export const POST = withPlatform(send);
