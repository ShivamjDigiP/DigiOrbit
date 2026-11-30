import { connection } from "next/server";
import { ROLE_LABEL, type Role } from "@/lib/analytics/types";
import { withPlatform } from "@/lib/platform/guard";
import { activeWorkspaceId } from "@/lib/platform/workspace";
import { listIntegrations } from "@/lib/integrations/store";
import { loadDataset, unlinkedAccounts } from "@/lib/analytics/load";
import { buildOverview } from "@/lib/analytics/overview";
import { suggestPerson } from "@/lib/integrations/identity";
import { periodParam } from "@/lib/platform/params";
import { currentCtx, scopeDataset } from "@/modules/identity/scope";
import { canManageOrg } from "@/modules/identity/access";

async function overview(req: Request) {
  await connection();
  const ws = activeWorkspaceId();
  const period = periodParam(req); // everything unless a start and end date (or days) is given
  const r = new URL(req.url).searchParams.get("role");
  const role = r && r in ROLE_LABEL ? (r as Role) : undefined;
  const ctx = currentCtx();
  const ds = scopeDataset(loadDataset(ws), ctx); // a manager sees their chain; HR and leadership see everyone
  const data = buildOverview(ds, period.now, period.scoreDays, role);
  const people = ds.people.map((p) => ({ id: p.id, name: p.name }));
  const unlinked = (canManageOrg(ctx) ? unlinkedAccounts(ws) : []).slice(0, 30).map((u) => ({ ...u, suggestion: suggestPerson({ login: u.externalId, name: u.name, externalId: u.externalId }, people) }));
  return Response.json({ ...data, integrations: listIntegrations(ws), unlinked });
}

export const GET = withPlatform(overview, { team: true });
