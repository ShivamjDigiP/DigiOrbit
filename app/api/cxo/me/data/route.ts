import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { currentCtx } from "@/modules/identity/scope";
import { exportMyData, whatWeCollect } from "@/modules/privacy";

// "Download my data": a JSON export of everything stored about the signed-in person (never anyone else).
// ?view=collect returns just the plain-language list of what is collected, for the /privacy page.
async function myData(req: Request) {
  await connection();
  const ctx = currentCtx();
  if (new URL(req.url).searchParams.get("view") === "collect") return Response.json(whatWeCollect(ctx.workspaceId));
  return new Response(JSON.stringify(exportMyData(ctx), null, 2), {
    headers: { "content-type": "application/json", "content-disposition": 'attachment; filename="my-digiorbit-data.json"', "cache-control": "no-store" },
  });
}

export const GET = withPlatform(myData);
