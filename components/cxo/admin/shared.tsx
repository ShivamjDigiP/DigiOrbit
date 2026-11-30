"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useState } from "react";
import { ACCESS_LABEL, ACCESS_LEVELS, type Access } from "@/modules/identity/access";
import { isOrgAdminClient, useMe } from "@/components/ui/shell";

// Small pieces shared by the admin screens: the tab row, the access-level picker and a copy button.

export const ADMIN_TABS = [
  { href: "/admin", label: "Members & invites", exact: true },
  { href: "/admin/roles", label: "Roles" },
  { href: "/admin/templates", label: "Templates" },
  { href: "/admin/connectors", label: "Connectors" },
  { href: "/admin/ai", label: "AI usage" },
  { href: "/admin/audit", label: "Audit log" },
  { href: "/admin/org", label: "Org settings" },
] as const;

const tabCls = (on: boolean) =>
  `inline-flex min-h-10 shrink-0 items-center whitespace-nowrap rounded-full px-4 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[var(--violet)] ${on ? "bg-[var(--accent-tint,rgb(var(--tint)/0.12))] text-[var(--fg)]" : "text-[var(--muted)] hover:bg-[rgb(var(--tint)/0.06)] hover:text-[var(--fg)]"}`;

function Tabs() {
  const path = usePathname();
  const { me } = useMe();
  // leadership without org_admin only has Roles; the other tabs are for org admins
  const tabs = me && !isOrgAdminClient(me) ? ADMIN_TABS.filter((t) => t.href === "/admin/roles") : ADMIN_TABS;
  return (
    <>
      {tabs.map((t) => {
        const on = "exact" in t && t.exact ? path === t.href : path === t.href || path.startsWith(`${t.href}/`);
        return (
          <Link key={t.href} href={t.href} aria-current={on ? "page" : undefined} className={tabCls(on)}>
            {t.label}
          </Link>
        );
      })}
    </>
  );
}

// Reading the path waits for the browser, so the tabs sit in their own Suspense boundary (like the main menu).
export function AdminNav() {
  return (
    <nav aria-label="Admin" className="mb-5 flex gap-1.5 overflow-x-auto border-b border-[var(--glass-border)] pb-3">
      <Suspense fallback={ADMIN_TABS.map((t) => <Link key={t.href} href={t.href} className={tabCls(false)}>{t.label}</Link>)}>
        <Tabs />
      </Suspense>
    </nav>
  );
}

// Everyone with a login is an employee (their own page); the other levels add to that.
export const EXTRA_ACCESS = ACCESS_LEVELS.filter((a) => a !== "employee");

export const ACCESS_HELP: Record<Access, string> = {
  employee: "Their own page only (exactly what their manager sees)",
  manager: "Plus everyone who reports to them, directly or further down",
  hr: "Everyone, plus HR views",
  leadership: "Everyone, and can change org setup",
  org_admin: "Everyone, plus members, roles, integrations and the audit log",
};

export const accessText = (list: readonly Access[]) => {
  const extra = list.filter((a) => a !== "employee");
  return extra.length ? extra.map((a) => ACCESS_LABEL[a]).join(", ") : ACCESS_LABEL.employee;
};

export function AccessPicker({ value, onChange, disabled, label }: { value: readonly Access[]; onChange: (next: Access[]) => void; disabled?: boolean; label: string }) {
  const toggle = (a: Access) => onChange(ACCESS_LEVELS.filter((x) => x === "employee" || (x === a ? !value.includes(a) : value.includes(x))));
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {EXTRA_ACCESS.map((a) => (
        <button key={a} type="button" disabled={disabled} aria-pressed={value.includes(a)} onClick={() => toggle(a)} title={ACCESS_HELP[a]} className="chip disabled:opacity-50">
          {ACCESS_LABEL[a]}
        </button>
      ))}
    </div>
  );
}

export function CopyButton({ text, label = "Copy link" }: { text: string; label?: string }) {
  const [done, setDone] = useState<"ok" | "fail" | null>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setDone("ok");
    } catch {
      setDone("fail");
    }
    setTimeout(() => setDone(null), 2000);
  }
  return (
    <button type="button" onClick={copy} className="chip" aria-live="polite">
      {done === "ok" ? "Copied" : done === "fail" ? "Select and copy it" : label}
    </button>
  );
}

export const dateTime = (ms: number) => new Date(ms).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
export const dayText = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

// The server returns links to /login?invite=<token>; the invite page at /invite/<token> shows the org first.
export function invitePageLink(link: string): string {
  try {
    const u = new URL(link);
    const token = u.searchParams.get("invite");
    return token ? `${u.origin}/invite/${encodeURIComponent(token)}` : link;
  } catch {
    return link;
  }
}

export const nameSort = <T extends { name: string }>(xs: T[]) => [...xs].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
