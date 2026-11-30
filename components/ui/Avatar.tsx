import Link from "next/link";
import { initials } from "./format";
import { sortPeople } from "./people";

// The tint comes from a stable hash of the id or name. It means nothing about the person.
const TINTS = [
  ["var(--viz-1)", "var(--ink-violet)"],
  ["var(--viz-2)", "var(--ink-teal)"],
  ["var(--viz-3)", "var(--ink-sky)"],
  ["var(--viz-4)", "var(--ink-amber)"],
  ["var(--viz-5)", "var(--ink-pink)"],
  ["var(--viz-6)", "var(--text-muted)"],
] as const;

export function tintIndex(seed: string) {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
  return Math.abs(h) % TINTS.length;
}

export function Avatar({ name, id, src, size = 32, decorative = true }: { name: string; id?: string; src?: string | null; size?: number; decorative?: boolean }) {
  if (src) {
    // eslint-disable-next-line @next/next/no-img-element -- small remote avatars, no optimisation needed
    return <img src={src} alt={decorative ? "" : name} width={size} height={size} className="shrink-0 rounded-full object-cover" />;
  }
  const [bg, ink] = TINTS[tintIndex(id ?? name)];
  return (
    <span
      className="grid shrink-0 select-none place-items-center rounded-full font-medium"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.4), background: `color-mix(in srgb, ${bg} 22%, transparent)`, color: ink }}
      {...(decorative ? { "aria-hidden": true } : { role: "img", "aria-label": name })}
    >
      {initials(name)}
    </span>
  );
}

// At most 4 faces, A to Z, then "+N".
export function AvatarStack({ people, max = 4, size = 28, hrefFor }: { people: { id: string; name: string }[]; max?: number; size?: number; hrefFor?: (id: string) => string }) {
  const list = sortPeople(people);
  const shown = list.slice(0, max);
  return (
    <div className="flex -space-x-1.5" aria-label={`${list.length} people: ${list.map((p) => p.name).join(", ")}`} role="group">
      {shown.map((p) =>
        hrefFor ? (
          <Link key={p.id} href={hrefFor(p.id)} title={p.name} className="ui-focus rounded-full ring-2 ring-[var(--surface-1)]">
            <Avatar name={p.name} id={p.id} size={size} />
          </Link>
        ) : (
          <span key={p.id} title={p.name} className="rounded-full ring-2 ring-[var(--surface-1)]">
            <Avatar name={p.name} id={p.id} size={size} />
          </span>
        ),
      )}
      {list.length > max && (
        <span className="grid place-items-center rounded-full bg-surface-2 text-label text-fg-muted ring-2 ring-[var(--surface-1)]" style={{ width: size, height: size }} aria-hidden>
          +{list.length - max}
        </span>
      )}
    </div>
  );
}
