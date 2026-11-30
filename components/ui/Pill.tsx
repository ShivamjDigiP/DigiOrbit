import type { ReactNode } from "react";
import { Icon, type IconName } from "./Icon";

// attention and critical label a fact ("4 open tasks past due"), never a person as a whole.
export type PillTone = "neutral" | "accent" | "attention" | "critical" | "info" | "ok";

const TONE: Record<Exclude<PillTone, "neutral">, { fill: string; ink: string }> = {
  accent: { fill: "var(--accent-fill)", ink: "var(--ink-violet)" },
  attention: { fill: "var(--amber)", ink: "var(--ink-amber)" },
  critical: { fill: "var(--coral)", ink: "var(--ink-coral)" },
  info: { fill: "var(--sky)", ink: "var(--ink-sky)" },
  ok: { fill: "var(--teal)", ink: "var(--ink-teal)" },
};

export const toneColor = (tone: PillTone) => (tone === "neutral" ? "var(--text-muted)" : TONE[tone].fill);

export function Pill({ tone = "neutral", icon, size = "sm", wrap, className = "", children }: { tone?: PillTone; icon?: IconName; size?: "sm" | "md"; wrap?: boolean; className?: string; children: ReactNode }) {
  const style =
    tone === "neutral"
      ? { background: "var(--surface-2)", color: "var(--text-muted)" }
      : { background: `color-mix(in srgb, ${TONE[tone].fill} var(--pill-tint), transparent)`, color: TONE[tone].ink };
  return (
    <span
      className={`inline-flex max-w-full items-center gap-1 text-label font-medium tabular-nums ${wrap ? "min-h-5 rounded-chip px-2 py-0.5" : `shrink-0 whitespace-nowrap rounded-full ${size === "sm" ? "h-5 px-2" : "h-6 px-2.5"}`} ${className}`}
      style={style}
    >
      {icon && <Icon name={icon} size={12} />}
      <span className={wrap ? "" : "truncate"}>{children}</span>
    </span>
  );
}
