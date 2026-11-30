"use client";

import { useEffect, useState, type Ref } from "react";
import { ACCESS_LABEL } from "@/modules/identity/access";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";
import { Menu, type MenuItem } from "./Menu";
import { Pill } from "./Pill";
import { canManageOrgClient, isOrgAdminClient, type Me } from "./shell";

// The slim header: logo and org on the left, the page title, then the page's own filters and actions, then the account menu.
// Below 768px the page actions move to a second row. The glass sits on a background layer, so popovers and sheets inside
// the header are not trapped by backdrop-filter.
export function AppHeader({
  brand,
  me,
  fallbackTitle,
  titleSlot,
  actionsSlot,
  headerRef,
  onSignOut,
  leaving,
}: {
  brand: string;
  me: Me | null;
  fallbackTitle: string;
  titleSlot: Ref<HTMLDivElement>;
  actionsSlot: Ref<HTMLDivElement>;
  headerRef: Ref<HTMLElement>;
  onSignOut: () => void;
  leaving: boolean;
}) {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 4);
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);

  const admin = canManageOrgClient(me);
  const orgItems: MenuItem[] = [
    { kind: "text", content: <p className="truncate text-small text-fg-muted">{me?.orgName}</p> },
    ...(admin
      ? ([
          { kind: "divider" },
          ...(isOrgAdminClient(me) ? ([{ kind: "link", label: "Org settings", href: "/admin/org", icon: "admin" }] as MenuItem[]) : []),
          { kind: "link", label: "Integrations", href: "/integrations", icon: "integrations" },
          ...(isOrgAdminClient(me) ? ([{ kind: "link", label: "Connectors", href: "/admin/connectors", icon: "integrations" }] as MenuItem[]) : []),
        ] as MenuItem[])
      : []),
  ];
  const accountItems: MenuItem[] = me
    ? [
        {
          kind: "text",
          content: (
            <div className="min-w-0">
              <p className="truncate text-body font-medium text-fg">{me.name}</p>
              <p className="truncate text-small text-fg-muted">{me.email}</p>
              <div className="mt-2 flex flex-wrap gap-1">
                {me.access.filter((a) => a !== "employee" || me.access.length === 1).map((a) => (
                  <Pill key={a} tone="accent">{ACCESS_LABEL[a]}</Pill>
                ))}
              </div>
            </div>
          ),
        },
        { kind: "divider" },
        ...(me.personId ? ([{ kind: "link", label: "My page", href: `/people/${me.personId}`, icon: "person" }] as MenuItem[]) : []),
        { kind: "link", label: "Connections", href: "/connections", icon: "integrations" },
        { kind: "link", label: "Privacy", href: "/privacy", icon: "info" },
        { kind: "action", label: leaving ? "Signing out…" : "Sign out", onSelect: onSignOut, icon: "logout", disabled: leaving },
      ]
    : [];

  return (
    <header ref={headerRef} className={`sticky top-0 z-[var(--z-header)] transition-shadow duration-[var(--dur-base)] ${scrolled ? "shadow-pop" : ""}`}>
      <span aria-hidden className="ui-glass absolute inset-0 -z-10 border-x-0! border-t-0! border-b-[var(--border)]!" />
      <div className="flex flex-wrap items-center gap-x-3 px-4 md:flex-nowrap">
        <div className="flex h-14 min-w-0 flex-1 items-center gap-3 md:h-16">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-control border border-line bg-surface-2">
            <span className="orb h-[22px] w-[22px]" style={{ animation: "none" }} aria-hidden />
          </span>
          <div className="hidden min-w-0 md:block">
            <p className="truncate text-body font-medium leading-tight text-fg">{brand}</p>
            <p className="truncate text-label text-fg-muted">{me?.orgName ?? " "}</p>
          </div>
          {me && (
            <span className="hidden md:inline-flex">
              <Menu
                label="Organisation menu"
                align="left"
                items={orgItems}
                trigger={({ open, toggle, ref }) => (
                  <button ref={ref} type="button" onClick={toggle} aria-label="Organisation menu" aria-haspopup="menu" aria-expanded={open} className="ui-focus grid h-7 w-7 place-items-center rounded-chip text-fg-muted hover:bg-[var(--surface-hover)] hover:text-fg">
                    <Icon name="chevron-down" size={16} />
                  </button>
                )}
              />
            </span>
          )}
          <span aria-hidden className="mx-1 hidden h-7 w-px bg-[var(--border)] md:block" />
          <div className="group/title min-w-0 flex-1">
            <p className="truncate text-lead font-medium tracking-[var(--tracking-title)] group-has-[[data-page-title]]/title:hidden md:text-title">{fallbackTitle}</p>
            <div ref={titleSlot} className="min-w-0" />
          </div>
        </div>
        <div ref={actionsSlot} className="order-last flex w-full flex-wrap items-center gap-2 pb-3 empty:hidden md:order-none md:w-auto md:flex-nowrap md:justify-end md:pb-0" />
        <div className="flex h-14 shrink-0 items-center md:h-16">
          {me ? (
            <Menu
              label="Account menu"
              items={accountItems}
              trigger={({ open, toggle, ref }) => (
                <button ref={ref} type="button" onClick={toggle} aria-label="Account menu" aria-haspopup="menu" aria-expanded={open} className="ui-focus grid h-10 w-10 place-items-center rounded-full">
                  <Avatar name={me.name} id={me.email} size={32} />
                </button>
              )}
            />
          ) : (
            <span className="h-8 w-8 animate-pulse rounded-full bg-surface-2 motion-reduce:animate-none" aria-hidden />
          )}
        </div>
      </div>
    </header>
  );
}
