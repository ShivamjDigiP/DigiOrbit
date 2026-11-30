// A rate of ONE team, project or person (e.g. finished on time). Never a share between people.
// Starts at 12 o'clock, clockwise. The number sits next to it, so the ring holds no text.
export function Ring({ ratio, color = "var(--accent)", size = 44, stroke = 4 }: { ratio: number; color?: string; size?: number; stroke?: number }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.min(1, Math.max(0, ratio));
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden className="shrink-0 -rotate-90">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--viz-track)" strokeWidth={stroke} />
      {v > 0 && <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={`${(c * v).toFixed(2)} ${c.toFixed(2)}`} />}
    </svg>
  );
}
