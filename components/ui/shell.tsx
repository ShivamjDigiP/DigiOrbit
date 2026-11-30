"use client";

import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Access } from "@/modules/identity/access";

// Who is signed in, from GET /api/cxo/me. null while loading.
export type Me = { name: string; email: string; personId: string | null; access: Access[]; orgName: string };

// members, invites, org settings and the audit log: org admins only
export const isOrgAdminClient = (me: Pick<Me, "access"> | null) => !!me && me.access.includes("org_admin");
export const canManageOrgClient = (me: Pick<Me, "access"> | null) => !!me && (me.access.includes("org_admin") || me.access.includes("leadership"));
// team screens (overview, projects, repositories, people, Ask AI, integrations): managers, HR, leadership, admins
export const seesTeamClient = (me: Pick<Me, "access"> | null) => !!me && me.access.some((a) => a !== "employee");

type ShellValue = { me: Me | null; meError: string | null; titleSlot: HTMLElement | null; actionsSlot: HTMLElement | null };
export const ShellContext = createContext<ShellValue | null>(null);

export function useMe() {
  const s = useContext(ShellContext);
  return { me: s?.me ?? null, error: s?.meError ?? null, canManage: canManageOrgClient(s?.me ?? null), seesTeam: seesTeamClient(s?.me ?? null) };
}

// The page title, subtitle and page actions. Inside the shell they render into the slim header; elsewhere inline.
export function PageHeader({ title, sub, right }: { title: string; sub?: ReactNode; right?: ReactNode }) {
  const shell = useContext(ShellContext);
  const subTitle = typeof sub === "string" ? sub : undefined;
  if (!shell) {
    return (
      <header className="mb-6 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="truncate text-title font-medium tracking-[var(--tracking-title)]">{title}</h1>
          {sub && <p className="mt-0.5 truncate text-small text-fg-muted" title={subTitle}>{sub}</p>}
        </div>
        {right && <div className="flex flex-wrap items-center gap-2">{right}</div>}
      </header>
    );
  }
  return (
    <>
      {shell.titleSlot &&
        createPortal(
          <div data-page-title className="min-w-0">
            <h1 className="truncate text-lead font-medium leading-tight tracking-[var(--tracking-title)] md:text-title">{title}</h1>
            {sub && <p className="hidden truncate text-small text-fg-muted md:block" title={subTitle}>{sub}</p>}
          </div>,
          shell.titleSlot,
        )}
      {right && shell.actionsSlot && createPortal(right, shell.actionsSlot)}
      {sub && <p className="-mt-2 mb-4 text-small text-fg-muted md:hidden">{sub}</p>}
    </>
  );
}
