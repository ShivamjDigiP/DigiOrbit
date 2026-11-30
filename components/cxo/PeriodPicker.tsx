"use client";

import { useEffect, useRef, useState } from "react";
import { Btn, inputCls } from "./ui";

// The period every CXO screen shows. null = everything on record (the default); otherwise a start and end date the user
// picked on the calendar. Both are in the browser's time zone: `from` is the first moment of the first day and `to` the
// last moment of the last day, so a one-day range covers that whole day.
export type Period = { from: number; to: number } | null;

export const periodQuery = (p: Period) => (p ? `from=${p.from}&to=${p.to}` : "days=0");

const shortDate = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
export const periodText = (p: Period) => (p ? `${shortDate(p.from)} – ${shortDate(p.to)}` : "everything on record");

const inputValue = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const startOfDay = (v: string) => {
  const [y, m, d] = v.split("-").map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
};
const endOfDay = (v: string) => {
  const [y, m, d] = v.split("-").map(Number);
  return new Date(y, m - 1, d, 23, 59, 59, 999).getTime();
};

// "All" or a start and end date chosen from the browser's own calendar. The native date field is used on purpose: it is
// keyboard and screen-reader friendly, follows the user's language, and needs no extra code to download.
export function PeriodPicker({ value, onChange }: { value: Period; onChange: (p: Period) => void }) {
  const [open, setOpen] = useState(false);
  const [today] = useState(() => inputValue(Date.now())); // read once: render must not depend on the clock
  const [from, setFrom] = useState(value ? inputValue(value.from) : "");
  const [to, setTo] = useState(value ? inputValue(value.to) : today);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const invalid = !from || !to || startOfDay(from) > endOfDay(to);

  return (
    <div ref={box} className="relative flex items-center gap-1.5">
      <button onClick={() => { setOpen(false); onChange(null); }} aria-pressed={value === null} className="chip">
        All
      </button>
      <button onClick={() => setOpen((o) => !o)} aria-pressed={value !== null} aria-expanded={open} aria-haspopup="dialog" className="chip inline-flex items-center gap-2">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
          <path d="M3.5 10h17M8 3v4M16 3v4" />
        </svg>
        {value ? periodText(value) : "Pick dates"}
      </button>

      {open && (
        <div role="dialog" aria-label="Choose a period" className="absolute right-0 top-full z-50 mt-2 w-72 max-w-[calc(100vw-2rem)] rounded-2xl border border-[var(--glass-border)] bg-[color-mix(in_srgb,var(--bg)_94%,var(--violet))] p-4 shadow-[0_18px_48px_-12px_rgb(0_0_0/0.6)] backdrop-blur-xl">
          <label className="block text-[11px] uppercase tracking-widest text-[var(--muted)]">
            From
            <input type="date" className={`${inputCls} mt-1 normal-case tracking-normal`} value={from} max={to || today} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="mt-3 block text-[11px] uppercase tracking-widest text-[var(--muted)]">
            To
            <input type="date" className={`${inputCls} mt-1 normal-case tracking-normal`} value={to} min={from || undefined} max={today} onChange={(e) => setTo(e.target.value)} />
          </label>
          {from && to && invalid && <p className="mt-2 text-xs text-[var(--coral)]" role="alert">The start date must not be after the end date.</p>}
          <div className="mt-4 flex items-center gap-2">
            <button disabled={invalid} onClick={() => { onChange({ from: startOfDay(from), to: endOfDay(to) }); setOpen(false); }} className={Btn.primary} style={Btn.primaryStyle}>
              Show this period
            </button>
            <button onClick={() => setOpen(false)} className={Btn.ghost}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}
