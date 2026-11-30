"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { Icon, type IconName } from "./Icon";
import { useDismiss } from "./Popover";

export type MenuItem =
  | { kind: "link"; label: string; href: string; icon?: IconName }
  | { kind: "action"; label: string; onSelect: () => void; icon?: IconName; disabled?: boolean }
  | { kind: "text"; content: ReactNode }
  | { kind: "divider" };

// A popover list (role=menu): arrow keys move, Esc closes and gives focus back to the trigger.
export function Menu({
  label,
  items,
  align = "right",
  trigger,
}: {
  label: string;
  items: MenuItem[];
  align?: "left" | "right";
  trigger: (p: { open: boolean; toggle: () => void; ref: RefObject<HTMLButtonElement | null> }) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, box, btn);

  useEffect(() => {
    if (open) list.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [open]);

  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const els = [...(list.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])') ?? [])];
    const i = els.indexOf(document.activeElement as HTMLElement);
    const next = e.key === "Home" ? 0 : e.key === "End" ? els.length - 1 : (i + (e.key === "ArrowDown" ? 1 : -1) + els.length) % els.length;
    els[next]?.focus();
  };

  const itemCls = "ui-focus flex h-9 w-full items-center gap-2 rounded-chip px-2.5 text-left text-body text-fg hover:bg-[var(--surface-hover)] aria-disabled:opacity-50";
  return (
    <div ref={box} className="relative inline-flex">
      {trigger({ open, toggle: () => setOpen((o) => !o), ref: btn })}
      {open && (
        <div
          ref={list}
          role="menu"
          aria-label={label}
          onKeyDown={onKey}
          className={`absolute top-full z-[var(--z-popover)] mt-2 w-64 max-w-[calc(100vw-2rem)] rounded-control border border-line-strong bg-surface-3 p-1.5 shadow-pop ${align === "right" ? "right-0" : "left-0"}`}
        >
          {items.map((it, i) => {
            if (it.kind === "divider") return <div key={i} role="separator" className="my-1.5 h-px bg-[var(--border)]" />;
            if (it.kind === "text") return <div key={i} className="px-2.5 py-2">{it.content}</div>;
            const inner = (
              <>
                {it.icon && <span className="text-fg-muted"><Icon name={it.icon} size={16} /></span>}
                {it.label}
              </>
            );
            return it.kind === "link" ? (
              <Link key={i} role="menuitem" tabIndex={-1} href={it.href} onClick={close} className={itemCls}>
                {inner}
              </Link>
            ) : (
              <button
                key={i}
                type="button"
                role="menuitem"
                tabIndex={-1}
                aria-disabled={it.disabled || undefined}
                onClick={() => {
                  if (it.disabled) return;
                  close();
                  it.onSelect();
                }}
                className={itemCls}
              >
                {inner}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
