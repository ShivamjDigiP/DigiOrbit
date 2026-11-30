import Link from "next/link";
import type { ReactNode } from "react";
import { Ring } from "./charts/Ring";
import { Sparkline } from "./charts/Sparkline";
import { Delta } from "./Delta";
import { fmt } from "./format";
import { HowCounted, type HowCountedText } from "./HowCounted";
import type { IconName } from "./Icon";
import { metricColor, type MetricKey } from "./metricColor";
import { Pill, type PillTone } from "./Pill";

export type KpiProps = {
  label: string;
  value: number | null;
  format?: "count" | "percent" | "hours" | "days";
  metric: MetricKey;
  visual?: { kind: "spark"; values: number[] } | { kind: "ring"; ratio: number } | null;
  pill?: { text: string; tone: PillTone; icon?: IconName } | null;
  sub?: ReactNode;
  delta?: { now: number; before: number; unit: string } | null;
  howCounted?: HowCountedText;
  href?: string;
  period: string;
};

const UNIT = { count: "", percent: "%", hours: " h", days: " d" } as const;

export function kpiValueText(value: number | null, format: KpiProps["format"] = "count") {
  if (value === null) return "–";
  return format === "count" ? fmt(value) : `${Math.round(value).toLocaleString()}${UNIT[format]}`;
}

// A headline number of ONE team, project or person. Glass card, value in the metric's fixed colour.
export function Kpi({ label, value, format = "count", metric, visual, pill, sub, delta, howCounted, href, period }: KpiProps) {
  const color = metricColor(metric);
  const text = kpiValueText(value, format);
  const body = (
    <>
      <div className="flex items-center gap-1">
        <h3 className="truncate text-label font-medium uppercase tracking-[var(--tracking-label)] text-fg-muted">{label}</h3>
        {howCounted && <HowCounted metric={label.toLowerCase()} text={howCounted} />}
      </div>
      <div className="mt-3 flex items-center justify-between gap-3">
        <p className="text-[length:var(--fs-kpi-sm)] font-light leading-[var(--lh-tight)] tabular-nums sm:text-kpi" style={{ color: value === null ? "var(--text-muted)" : color }} aria-label={`${label}: ${text}, ${period}`}>
          {text}
        </p>
        {visual?.kind === "spark" && <Sparkline values={visual.values} color={color} />}
        {visual?.kind === "ring" && value !== null && <Ring ratio={visual.ratio} color={color} />}
      </div>
      <div className="mt-2 space-y-1">
        {pill && <Pill tone={pill.tone} icon={pill.icon}>{pill.text}</Pill>}
        {sub && <p className="text-small text-fg-muted">{sub}</p>}
        {delta && <Delta {...delta} />}
      </div>
    </>
  );
  const cls = "glass flex min-h-32 flex-col p-4 sm:p-5";
  return href ? (
    <Link href={href} className={`${cls} ui-focus`}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

// 2 columns on phones, 3 from 768px, up to 6 from 1280px (fewer cards keep their width).
export function KpiGrid({ children, count }: { children: ReactNode; count: number }) {
  const xl = ["xl:grid-cols-1", "xl:grid-cols-1", "xl:grid-cols-2", "xl:grid-cols-3", "xl:grid-cols-4", "xl:grid-cols-5", "xl:grid-cols-6"][Math.min(Math.max(count, 1), 6)];
  const md = count === 4 ? "md:grid-cols-4" : count <= 2 ? "md:grid-cols-2" : "md:grid-cols-3";
  return <div className={`grid grid-cols-2 gap-4 ${md} ${xl}`}>{children}</div>;
}
