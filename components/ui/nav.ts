import type { IconName } from "./Icon";
import { canManageOrgClient, isOrgAdminClient, seesTeamClient, type Me } from "./shell";

export const seesHrClient = (me: Pick<Me, "access"> | null) => !!me && me.access.some((a) => a === "hr" || a === "leadership" || a === "org_admin");

export type NavItem = { href: string; label: string; icon: IconName; exact?: boolean; ai?: boolean; group?: "admin" };

// Rail items in order. Plain employees see only their own page (team screens answer 403 for them);
// Admin shows only when the login can manage the org; leadership without org_admin lands on Roles (members, invites,
// org settings and the audit log are for org admins).
export function navItems(me: Pick<Me, "access" | "personId"> | null): NavItem[] {
  const mine: NavItem[] = me?.personId ? [{ href: `/people/${me.personId}`, label: "My page", icon: "person", exact: true }] : [];
  // My work: your own ClickUp tasks, check-ins, GitHub and AI chat (the personal assistant), for everyone.
  const work: NavItem = { href: "/me", label: "My work", icon: "tasks" };
  // Recognition and Kudos are for everyone: log your wins, send and read kudos.
  const everyone: NavItem[] = [
    { href: "/recognition", label: "Recognition", icon: "done" },
    { href: "/kudos", label: "Kudos", icon: "bell" },
  ];
  // Connections: your own calendars and tools, for everyone.
  const connections: NavItem = { href: "/connections", label: "Connections", icon: "integrations" };
  if (me && !seesTeamClient(me)) return [...mine, ...everyone, connections, work];
  const team: NavItem[] = [
    { href: "/overview", label: "Overview", icon: "overview", exact: true },
    { href: "/projects", label: "Projects", icon: "projects" },
    { href: "/repos", label: "Repositories", icon: "repos" },
    { href: "/people", label: "People", icon: "people" },
    { href: "/ask", label: "Ask AI", icon: "sparkle", ai: true },
    ...everyone,
    { href: "/nominations", label: "Nominations", icon: "target" },
    // HR: coverage, the stale queue, reviewer spread and the appraisal export (HR, leadership and org admins only)
    ...(seesHrClient(me) ? ([{ href: "/hr", label: "HR", icon: "calendar" }] as NavItem[]) : []),
    { href: "/integrations", label: "Integrations", icon: "integrations" },
  ];
  const admin: NavItem[] = canManageOrgClient(me) ? [{ href: isOrgAdminClient(me) ? "/admin" : "/admin/roles", label: "Admin", icon: "admin", group: "admin" }] : [];
  return [...team, connections, work, ...admin];
}

export const isActive = (item: NavItem, path: string) => (item.exact ? path === item.href : path === item.href || path.startsWith(`${item.href}/`));

// Phones: four items plus "More" (the rest go in the More sheet).
export function bottomNavSplit(items: NavItem[]) {
  const primaryHrefs = ["/overview", "/projects", "/people", "/ask"];
  const primary = items.filter((i) => primaryHrefs.includes(i.href) || i.label === "My page");
  return { primary, more: items.filter((i) => !primary.includes(i)) };
}
