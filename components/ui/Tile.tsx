import Link from "next/link";
import type { ReactNode } from "react";
import { fmt } from "./format";

// A "What is going on" tile inside a card.
export function Tile({ label, value, sub, href }: { label: string; value: number | null; sub?: ReactNode; href?: string }) {
  const body = (
    <>
      <dt className="text-label font-medium uppercase tracking-[var(--tracking-label)] text-fg-muted">{label}</dt>
      <dd className="mt-1 text-stat font-light tabular-nums text-fg">{fmt(value)}</dd>
      {sub && <dd className="mt-0.5 text-small text-fg-muted">{sub}</dd>}
    </>
  );
  const cls = "min-w-0 rounded-control bg-surface-2 p-4";
  return href ? (
    <Link href={href} className={`${cls} ui-focus block transition-colors hover:bg-[color-mix(in_srgb,var(--surface-2),var(--text)_5%)]`}>
      <dl>{body}</dl>
    </Link>
  ) : (
    <dl className={cls}>{body}</dl>
  );
}
