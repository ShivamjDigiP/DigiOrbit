"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";

// Closes on Esc or an outside press, and gives focus back to the trigger on Esc.
export function useDismiss(open: boolean, close: () => void, box: RefObject<HTMLElement | null>, trigger?: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) close();
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      close();
      trigger?.current?.focus();
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open, close, box, trigger]);
}

// A trigger plus a non-modal panel under it (a bottom sheet under 640px).
export function Popover({
  trigger,
  label,
  align = "right",
  width = 296,
  role = "dialog",
  children,
}: {
  trigger: (p: { open: boolean; toggle: () => void; ref: RefObject<HTMLButtonElement | null> }) => ReactNode;
  label: string;
  align?: "left" | "right";
  width?: number;
  role?: "dialog" | "menu";
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, box, btn);
  return (
    <div ref={box} className="relative inline-flex">
      {trigger({ open, toggle: () => setOpen((o) => !o), ref: btn })}
      {open && (
        <div
          role={role}
          aria-label={label}
          className={`fixed inset-x-3 bottom-3 z-[var(--z-popover)] max-h-[80dvh] overflow-y-auto rounded-sheet border border-line-strong bg-surface-3 p-4 text-body text-fg shadow-pop sm:absolute sm:inset-x-auto sm:bottom-auto sm:top-full sm:mt-2 sm:max-h-none sm:rounded-card sm:[width:var(--pop-w)] ${align === "right" ? "sm:right-0" : "sm:left-0"}`}
          style={{ ["--pop-w" as string]: `${width}px` }}
        >
          {children(close)}
        </div>
      )}
    </div>
  );
}
