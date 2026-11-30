// Access levels say what a login may SEE and DO. They are not job roles: a TL may have "manager" access, an HR person "hr".
//   employee    their own page (exactly what their manager sees: the mirror rule)
//   manager     plus everyone in their reporting chain (recursively)
//   hr          everyone, plus HR-only views (coverage, the dismissed-highlight audit)
//   leadership  everyone
//   org_admin   everyone, plus org settings: integrations, members, role templates, the audit log
export const ACCESS_LEVELS = ["employee", "manager", "hr", "leadership", "org_admin"] as const;
export type Access = (typeof ACCESS_LEVELS)[number];

export const ACCESS_LABEL: Record<Access, string> = { employee: "Employee", manager: "Manager", hr: "HR", leadership: "Leadership", org_admin: "Admin" };

export function parseAccess(raw: string | null | undefined): Access[] {
  const set = new Set((raw ?? "").split(",").map((s) => s.trim()).filter((s): s is Access => (ACCESS_LEVELS as readonly string[]).includes(s)));
  set.add("employee"); // everyone with a login can see their own page
  return ACCESS_LEVELS.filter((a) => set.has(a));
}

export const formatAccess = (list: readonly Access[]) => parseAccess(list.join(",")).join(",");

export type AccessCtx = { userId: string; workspaceId: string; personId: string | null; access: Access[] };

export const has = (ctx: Pick<AccessCtx, "access">, a: Access) => ctx.access.includes(a);
// HR, leadership and admins see every person in the org
export const seesEveryone = (ctx: Pick<AccessCtx, "access">) => has(ctx, "hr") || has(ctx, "leadership") || has(ctx, "org_admin");
// changing org-wide setup: integrations, people's roles and managers, members, templates
export const canManageOrg = (ctx: Pick<AccessCtx, "access">) => has(ctx, "org_admin") || has(ctx, "leadership");
