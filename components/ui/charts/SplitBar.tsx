import { fmt } from "../format";
import { colorForKey } from "../metricColor";

// One bar split into parts of ONE project or ONE person (frontend / backend …). Never parts made of different people.
export function SplitBar({ parts, height = 10, legend = true, empty = "Nothing in this period." }: { parts: { key: string; value: number; label?: string }[]; height?: number; legend?: boolean; empty?: string }) {
  const shown = parts.map((p, i) => ({ ...p, color: colorForKey(p.key, i) })).filter((p) => p.value > 0);
  const total = shown.reduce((n, p) => n + p.value, 0);
  if (!total) return <p className="text-small text-fg-muted">{empty}</p>;
  const pct = (v: number) => Math.round((v / total) * 100);
  return (
    <div>
      <div className="flex gap-0.5 overflow-hidden rounded-full bg-[var(--viz-track)]" style={{ height }} role="img" aria-label={shown.map((p) => `${p.label ?? p.key} ${p.value} (${pct(p.value)}%)`).join(", ")}>
        {shown.map((p) => (
          <div key={p.key} style={{ width: `${(p.value / total) * 100}%`, background: p.color }} />
        ))}
      </div>
      {legend && (
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-small text-fg-muted">
          {shown.map((p) => (
            <li key={p.key} className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full" style={{ background: p.color }} aria-hidden />
              <span className="capitalize">{p.label ?? p.key}</span> <span className="tabular-nums text-fg">{fmt(p.value)}</span> <span className="tabular-nums">({pct(p.value)}%)</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
