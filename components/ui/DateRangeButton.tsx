"use client";

import { useState } from "react";
import { Button } from "./Button";
import { rangeText } from "./format";
import { Icon } from "./Icon";
import { Popover } from "./Popover";
import { isRange, type Period } from "./period";
import { Select } from "./Select";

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

const fieldCls = "ui-focus mt-1 h-10 w-full rounded-control border border-line-control bg-surface-2 px-3 text-body text-fg";

function RangeForm({ value, onApply, onCancel }: { value: { from: number; to: number } | null; onApply: (p: { from: number; to: number }) => void; onCancel: () => void }) {
  const [today] = useState(() => inputValue(Date.now())); // read once: render must not depend on the clock
  const [from, setFrom] = useState(value ? inputValue(value.from) : "");
  const [to, setTo] = useState(value ? inputValue(value.to) : today);
  const invalid = !from || !to || startOfDay(from) > endOfDay(to);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!invalid) onApply({ from: startOfDay(from), to: endOfDay(to) });
      }}
    >
      <label className="block text-small text-fg-muted">
        From
        <input type="date" className={fieldCls} value={from} max={to || today} onChange={(e) => setFrom(e.target.value)} />
      </label>
      <label className="mt-3 block text-small text-fg-muted">
        To
        <input type="date" className={fieldCls} value={to} min={from || undefined} max={today} onChange={(e) => setTo(e.target.value)} />
      </label>
      {from && to && invalid && <p className="mt-2 text-small text-[var(--ink-coral)]" role="alert">The start date must not be after the end date.</p>}
      <div className="mt-4 flex items-center gap-2">
        <Button type="submit" variant="primary" size="sm" disabled={invalid}>Show this period</Button>
        <Button variant="ghost" size="sm" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

// "Pick dates": a ghost button that opens two native date fields.
export function DateRangeButton({ value, onChange }: { value: Period; onChange: (p: Period) => void }) {
  const range = isRange(value) ? value : null;
  return (
    <Popover
      label="Choose a period"
      trigger={({ open, toggle, ref }) => (
        <button
          ref={ref}
          type="button"
          onClick={toggle}
          aria-haspopup="dialog"
          aria-expanded={open}
          className={`ui-focus inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border px-3 text-body transition-colors pointer-coarse:h-10 ${range ? "border-[color-mix(in_srgb,var(--accent)_40%,transparent)] bg-accent-tint text-accent" : "border-line text-fg-muted hover:border-line-strong hover:text-fg"}`}
        >
          <Icon name="calendar" size={16} />
          {range ? rangeText(range.from, range.to) : "Pick dates"}
        </button>
      )}
    >
      {(close) => (
        <RangeForm
          value={range}
          onCancel={close}
          onApply={(p) => {
            onChange(p);
            close();
          }}
        />
      )}
    </Popover>
  );
}

type Choice = "all" | "30" | "custom";

// Period select (All / Last 30 days / Custom, the last only once dates are picked) plus "Pick dates".
export function PeriodControl({ value, onChange }: { value: Period; onChange: (p: Period) => void }) {
  const choice: Choice = isRange(value) ? "custom" : value ? "30" : "all";
  const options: { value: Choice; label: string }[] = [
    { value: "all", label: "All" },
    { value: "30", label: "Last 30 days" },
    ...(choice === "custom" ? [{ value: "custom" as const, label: "Custom" }] : []),
  ];
  return (
    <>
      <Select label="Period" value={choice} options={options} onChange={(v) => v !== "custom" && onChange(v === "all" ? null : { days: 30 })} />
      <DateRangeButton value={value} onChange={onChange} />
    </>
  );
}
