import type { Dataset } from "@/lib/analytics/types";
import { requirePlatform } from "@/lib/platform/context";
import { visiblePersonIds } from "./policy";
import type { AccessCtx } from "./access";

// The signed-in login for the current request (set by withPlatform).
export const currentCtx = (): AccessCtx => requirePlatform();

// The analysis input cut down to the people this login may see: a manager's team screens show their chain only, HR and
// leadership see everyone. Every team-wide number is computed AFTER this cut, so totals never include hidden people.
export function scopeDataset(ds: Dataset, ctx: AccessCtx = currentCtx()): Dataset {
  const visible = visiblePersonIds(ctx);
  if (visible === "all") return ds;
  return { ...ds, people: ds.people.filter((p) => visible.has(p.id)), tasks: ds.tasks.filter((t) => visible.has(t.personId)), commits: ds.commits.filter((c) => visible.has(c.personId)), prs: ds.prs.filter((p) => visible.has(p.personId)) };
}
