import { connection } from "next/server";
import { withPlatform } from "@/lib/platform/guard";
import { currentCtx } from "@/modules/identity/scope";
import { appraisal, appraisalCsv } from "@/modules/kudos/appraisal";
import { guarded, parseWhen } from "@/modules/kudos/errors";

// GET /api/hr/appraisal/[personId]?from=2026-01-01&to=2026-06-30&format=json|csv -> AppraisalResponse (or text/csv)
// A person's confirmed highlights, wins, kudos received and nominations for the range. Visible to the person, their chain, HR, leadership and
// admins (the same rule as the person page). Dates are YYYY-MM-DD or epoch milliseconds; the default is everything on record.
// This path sits under /api/hr but is NOT limited to HR: a person can export their own record.
type Ctx = { params: Promise<{ personId: string }> };

async function get(req: Request, { params }: Ctx) {
  await connection();
  const { personId } = await params;
  return guarded(() => {
    const q = new URL(req.url).searchParams;
    const from = parseWhen(q.get("from"), false);
    const to = parseWhen(q.get("to"), true);
    const a = appraisal(currentCtx(), personId, { from, to });
    if (q.get("format") === "csv") {
      const name = a.person.name.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "person";
      return new Response(appraisalCsv(a), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="recognition-${name}.csv"`, "cache-control": "no-store" } });
    }
    return Response.json(a);
  });
}

export const GET = withPlatform(get);
