"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Icon, type IconName } from "./Icon";
import { bottomNavSplit, isActive, type NavItem } from "./nav";

function Item({ icon, label, active, href, onClick, expanded }: { icon: IconName; label: string; active: boolean; href?: string; onClick?: () => void; expanded?: boolean }) {
  const inner = (
    <>
      <span className={`grid h-8 w-12 place-items-center rounded-full transition-colors ${active ? "bg-accent-tint" : ""}`}>
        <Icon name={icon} size={22} />
      </span>
      <span className="text-[11px] leading-none">{label}</span>
    </>
  );
  const cls = `ui-focus flex min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-full ${active ? "text-accent" : "text-fg-muted"}`;
  return href ? (
    <Link href={href} aria-current={active ? "page" : undefined} className={cls}>
      {inner}
    </Link>
  ) : (
    <button type="button" onClick={onClick} aria-expanded={expanded} aria-haspopup="dialog" className={cls}>
      {inner}
    </button>
  );
}

// Phones: a floating bar at the bottom. "More" opens a sheet with the rest and Sign out.
export function BottomNav({ items, path, onSignOut }: { items: NavItem[]; path: string | null; onSignOut: () => void }) {
  const [open, setOpen] = useState(false);
  const sheet = useRef<HTMLDivElement>(null);
  const { primary, more } = bottomNavSplit(items);
  const moreActive = !!path && more.some((i) => isActive(i, path));

  useEffect(() => {
    if (!open) return;
    sheet.current?.querySelector<HTMLElement>("a,button")?.focus();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [open]);

  return (
    <>
      <nav
        aria-label="Main"
        className="fixed inset-x-3 z-[var(--z-rail)] flex h-[var(--bottom-nav-h)] items-stretch rounded-full px-2 shadow-pop md:hidden"
        style={{ bottom: "calc(12px + env(safe-area-inset-bottom))" }}
      >
        <span aria-hidden className="ui-glass absolute inset-0 -z-10 rounded-full" />
        {primary.map((i) => (
          <Item key={i.href} icon={i.icon} label={i.label === "Repositories" ? "Repos" : i.label} href={i.href} active={!!path && isActive(i, path)} />
        ))}
        <Item icon="menu" label="More" active={moreActive || open} onClick={() => setOpen((o) => !o)} expanded={open} />
      </nav>

      {open && (
        <div className="fixed inset-0 z-[var(--z-drawer)] md:hidden" role="presentation">
          <button type="button" aria-label="Close menu" className="absolute inset-0 h-full w-full bg-[var(--scrim)]" onClick={() => setOpen(false)} tabIndex={-1} />
          <div
            ref={sheet}
            role="dialog"
            aria-modal="true"
            aria-label="More"
            className="absolute inset-x-0 bottom-0 rounded-t-sheet border border-line-strong bg-surface-3 p-3 shadow-modal"
            style={{ paddingBottom: "calc(12px + env(safe-area-inset-bottom))" }}
          >
            <ul className="space-y-1">
              {more.map((i) => (
                <li key={i.href}>
                  <Link href={i.href} onClick={() => setOpen(false)} aria-current={path && isActive(i, path) ? "page" : undefined} className="ui-focus flex h-12 items-center gap-3 rounded-control px-3 text-body text-fg hover:bg-[var(--surface-hover)] aria-[current=page]:text-accent">
                    <Icon name={i.icon} size={20} />
                    {i.label}
                  </Link>
                </li>
              ))}
              <li>
                <button type="button" onClick={onSignOut} className="ui-focus flex h-12 w-full items-center gap-3 rounded-control px-3 text-left text-body text-fg hover:bg-[var(--surface-hover)]">
                  <Icon name="logout" size={20} />
                  Sign out
                </button>
              </li>
            </ul>
          </div>
        </div>
      )}
    </>
  );
}
