"use client";

import { useState } from "react";
import { fmt } from "../format";

// Team or project totals per week. Every chart has a one-sentence summary for screen readers and a table view.
export function ColumnChart({ data, color = "var(--viz-2)", height = 120, label, unit }: { data: { label: string; value: number }[]; color?: string; height?: number; label: string; unit: string }) {
  const [asTable, setAsTable] = useState(false);
  const max = Math.max(...data.map((d) => d.value), 1);
  const total = data.reduce((n, d) => n + d.value, 0);
  const summary = `${label}: ${fmt(total)} ${unit} over ${data.length} weeks.`;
  return (
    <div>
      {asTable ? (
        <table className="w-full text-small">
          <caption className="sr-only">{label}</caption>
          <thead className="text-left text-label uppercase tracking-[var(--tracking-label)] text-fg-muted">
            <tr><th scope="col" className="pb-1 font-medium">Week of</th><th scope="col" className="pb-1 text-right font-medium">{unit}</th></tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.label} className="border-t border-line"><td className="py-1">{d.label}</td><td className="py-1 text-right tabular-nums">{fmt(d.value)}</td></tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="flex items-end gap-1.5 sm:gap-2" style={{ height: height + 22 }} role="img" aria-label={summary}>
          {data.map((d, i) => (
            <div key={i} className="flex min-w-0 flex-1 flex-col items-center gap-1" title={`${d.label}: ${fmt(d.value)}`}>
              <div className="flex w-full items-end justify-center" style={{ height }}>
                <div className="w-3/5 max-w-4 rounded-t-[4px]" style={{ background: color, height: Math.round((d.value / max) * height), minHeight: d.value ? 3 : 0 }} />
              </div>
              <span className="hidden w-full truncate text-center text-label text-fg-muted sm:block" aria-hidden>{i % 2 === 0 || data.length <= 6 ? d.label : ""}</span>
            </div>
          ))}
        </div>
      )}
      <button type="button" onClick={() => setAsTable((v) => !v)} className="ui-focus mt-2 rounded-[var(--radius-xs)] text-small text-accent underline-offset-2 hover:underline">
        {asTable ? "View as chart" : "View as table"}
      </button>
    </div>
  );
}
