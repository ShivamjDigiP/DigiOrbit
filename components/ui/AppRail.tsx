"use client";

import Link from "next/link";
import { Icon } from "./Icon";
import { isActive, type NavItem } from "./nav";

function RailItem({ item, active }: { item: NavItem; active: boolean }) {
  const look = active
    ? `bg-accent-tint text-accent ${item.ai ? "shadow-[var(--accent-glow)]" : ""}`
    : `${item.ai ? "text-accent [filter:drop-shadow(0_0_6px_rgb(139_123_255/.55))]" : "text-fg-muted"} hover:bg-[var(--surface-hover)] hover:text-fg`;
  return (
    <li className="group/tt relative grid h-[var(--rail-item)] w-[var(--rail-item)] place-items-center">
      <Link href={item.href} aria-label={item.label} aria-current={active ? "page" : undefined} className={`ui-focus grid h-10 w-10 place-items-center rounded-control transition-colors duration-[var(--dur-fast)] ${look}`}>
        <Icon name={item.icon} size={20} />
      </Link>
      <span
        aria-hidden
        className="pointer-events-none absolute left-full top-1/2 z-[var(--z-popover)] ml-3 -translate-y-1/2 whitespace-nowrap rounded-chip border border-line-strong bg-surface-3 px-2 py-1.5 text-label text-fg opacity-0 shadow-pop transition-opacity duration-[var(--dur-base)] group-hover/tt:opacity-100 group-hover/tt:delay-300 group-has-[:focus-visible]/tt:opacity-100 group-has-[:focus-visible]/tt:delay-0"
      >
        {item.label}
      </span>
    </li>
  );
}

// The floating icon rail (768px and up): a glass pill under the header, as tall as its items.
export function AppRail({ items, path, loading }: { items: NavItem[]; path: string | null; loading?: boolean }) {
  const main = items.filter((i) => i.group !== "admin");
  const admin = items.filter((i) => i.group === "admin");
  return (
    <nav
      aria-label="Main"
      className="fixed left-[var(--rail-inset)] z-[var(--z-rail)] hidden w-[var(--rail-w)] rounded-full py-3 shadow-pop md:block"
      style={{ top: "calc(var(--shell-header, var(--header-h)) + 16px)" }}
    >
      <span aria-hidden className="ui-glass absolute inset-0 -z-10 rounded-full" />
      <ul className="flex flex-col items-center gap-1">
        {loading
          ? Array.from({ length: 4 }, (_, i) => <li key={i} className="h-10 w-10 animate-pulse rounded-control bg-surface-2 motion-reduce:animate-none" aria-hidden />)
          : main.map((i) => <RailItem key={i.href} item={i} active={!!path && isActive(i, path)} />)}
      </ul>
      {admin.length > 0 && (
        <>
          <div aria-hidden className="mx-auto my-2 h-px w-6 bg-[var(--border)]" />
          <ul className="flex flex-col items-center gap-1">
            {admin.map((i) => <RailItem key={i.href} item={i} active={!!path && isActive(i, path)} />)}
          </ul>
        </>
      )}
    </nav>
  );
}
