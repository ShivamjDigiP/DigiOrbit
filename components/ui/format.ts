// Number and date wording, in one place (design-system §7).

export const fmt = (n: number | null | undefined) => (n === null || n === undefined ? "–" : n >= 10_000 ? `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}k` : n.toLocaleString());
export const pctText = (r: number | null | undefined) => (r === null || r === undefined ? "–" : `${Math.round(r * 100)}%`);
export const dateText = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short" });
export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join("") || "?";

// "3 Nov – 27 Nov 2026": the year once at the end when both ends are in the same year
export function rangeText(from: number, to: number) {
  const a = new Date(from);
  const b = new Date(to);
  const same = a.getFullYear() === b.getFullYear();
  const day = (d: Date, year: boolean) => d.toLocaleDateString(undefined, { day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}) });
  return `${day(a, !same)} – ${day(b, true)}`;
}

// "just now", "12 min ago", "3 h ago", "yesterday", then the date
export function ago(ms: number | null | undefined, now = Date.now()) {
  if (!ms) return "never";
  const m = Math.floor((now - ms) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  if (m < 2880) return "yesterday";
  return dateText(ms);
}

// Neutral change wording: no sign, no arrow, no colour (design-system §4.4)
export function deltaText(now: number, before: number, unit: string) {
  if (now === before) return "Same as the period before";
  const n = Math.abs(now - before);
  return `${n.toLocaleString()} ${now > before ? "more" : "fewer"} ${unit} than the period before`;
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
