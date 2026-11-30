import type { ReactElement } from "react";

// A short visual label: after 300ms on hover, at once on keyboard focus. It repeats the child's accessible name
// (aria-label), so it is hidden from screen readers. No interactive content.
export function Tooltip({ content, side = "right", children }: { content: string; side?: "right" | "top" | "bottom"; children: ReactElement }) {
  const pos =
    side === "right" ? "left-full top-1/2 ml-2 -translate-y-1/2" : side === "top" ? "bottom-full left-1/2 mb-2 -translate-x-1/2" : "top-full left-1/2 mt-2 -translate-x-1/2";
  return (
    <span className="group/tt relative inline-flex">
      {children}
      <span
        aria-hidden
        className={`pointer-events-none absolute z-[var(--z-popover)] whitespace-nowrap rounded-chip border border-line-strong bg-surface-3 px-2 py-1.5 text-label font-normal normal-case tracking-normal text-fg opacity-0 shadow-pop transition-opacity duration-[var(--dur-base)] group-hover/tt:opacity-100 group-hover/tt:delay-300 group-has-[:focus-visible]/tt:opacity-100 group-has-[:focus-visible]/tt:delay-0 pointer-coarse:hidden ${pos}`}
      >
        {content}
      </span>
    </span>
  );
}
