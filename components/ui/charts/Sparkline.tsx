// A small trend line scaled to its OWN min and max, never to another card or another person.
// With fewer than two points, or all zeros, it draws nothing.
export function sparkPoints(values: readonly number[], width: number, height: number, pad = 3): [number, number][] | null {
  if (values.length < 2 || values.every((v) => v === 0)) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const step = (width - pad * 2) / (values.length - 1);
  return values.map((v, i) => [+(pad + i * step).toFixed(1), +(height - pad - ((v - min) / span) * (height - pad * 2)).toFixed(1)]);
}

export function Sparkline({ values, color = "var(--accent)", width = 72, height = 32, label }: { values: readonly number[]; color?: string; width?: number; height?: number; label?: string }) {
  const pts = sparkPoints(values, width, height);
  if (!pts) return null;
  const [lx, ly] = pts[pts.length - 1];
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="shrink-0 overflow-visible"
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    >
      <polyline points={pts.map((p) => p.join(",")).join(" ")} fill="none" stroke={color} strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={lx} cy={ly} r="2.5" fill={color} />
    </svg>
  );
}
