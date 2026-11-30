"use client";

import Link from "next/link";
import { useState } from "react";
import type { QueueHighlight, ReviewAction } from "@/modules/recognition/types";
import { Button, dateText, fmt, Icon, Pill } from "@/components/ui";

const field = "ui-focus w-full rounded-control border border-line-control bg-surface-2 px-3 py-2 text-body text-fg placeholder:text-fg-subtle";

export const AI_LABEL = "AI-drafted, you decide";

// One highlight waiting for the reviewer. Nothing is published until the reviewer confirms; an unconfirmed highlight is
// visible only to the reviewer and HR audit. The text can be edited before confirming.
export function HighlightCard({ h, onAct, busy, error }: { h: QueueHighlight; onAct: (id: string, a: ReviewAction) => Promise<boolean>; busy: boolean; error?: string | null }) {
  const [mode, setMode] = useState<"view" | "edit" | "dismiss">("view");
  const [text, setText] = useState(h.finalText ?? h.draftText);
  const [reason, setReason] = useState("");
  const [days, setDays] = useState("7");
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const facts = Object.entries(h.evidence.facts);

  const act = async (a: ReviewAction) => {
    const ok = await onAct(h.id, a);
    if (ok) setMode("view");
  };

  return (
    <article className="rounded-card border border-line bg-surface-1 p-4 shadow-card sm:p-5" data-highlight={h.id}>
      <div className="flex flex-wrap items-center gap-2">
        <Link href={`/people/${h.person.id}`} className="ui-focus text-body font-medium text-fg hover:underline">{h.person.name}</Link>
        <Pill>{h.ruleLabel}</Pill>
        {h.aiDrafted && <Pill tone="accent" icon="sparkle">{AI_LABEL}</Pill>}
        {h.status === "snoozed" && h.snoozedUntil && <Pill tone="info">Snoozed until {dateText(h.snoozedUntil)}</Pill>}
        {h.stale && <Pill tone="attention">Waiting a long time</Pill>}
        {h.escalatedAt && <Pill tone="info">Passed up to you</Pill>}
        <span className="ml-auto text-small text-fg-muted">{dateText(h.occurredAt)}</span>
      </div>

      {mode === "edit" ? (
        <div className="mt-3">
          <label className="text-small text-fg-muted" htmlFor={`t-${h.id}`}>Wording (you can change it before confirming)</label>
          <textarea id={`t-${h.id}`} className={`${field} mt-1 min-h-24`} value={text} maxLength={600} onChange={(e) => setText(e.target.value)} />
        </div>
      ) : (
        <p className="mt-3 text-body leading-relaxed text-fg">{h.finalText ?? h.draftText}</p>
      )}

      {facts.length > 0 && (
        <dl className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-small text-fg-muted">
          {facts.map(([k, v]) => (
            <div key={k} className="flex gap-1">
              <dt>{k.replace(/_/g, " ")}:</dt>
              <dd className="tabular-nums text-fg">{typeof v === "number" ? fmt(v) : String(v)}</dd>
            </div>
          ))}
        </dl>
      )}
      {h.evidence.items.length > 0 && (
        <ul className="mt-3 space-y-1 text-small">
          {h.evidence.items.map((e) => (
            <li key={e.url} className="min-w-0">
              <a href={e.url} target="_blank" rel="noreferrer" className="ui-focus inline-flex max-w-full items-center gap-1 text-accent hover:underline">
                <span className="truncate">{e.label}</span>
                <Icon name="external" size={12} />
              </a>
              {e.at ? <span className="ml-2 text-fg-subtle">{dateText(e.at)}</span> : null}
            </li>
          ))}
        </ul>
      )}

      {mode === "dismiss" && (
        <div className="mt-3">
          <label className="text-small text-fg-muted" htmlFor={`r-${h.id}`}>Why are you dismissing it? It is kept for the HR audit and never shown to {h.person.name}.</label>
          <input id={`r-${h.id}`} className={`${field} mt-1`} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
        </div>
      )}
      {error && <p role="alert" className="mt-3 text-small text-[var(--ink-coral)]">{error}</p>}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {mode === "view" && (
          <>
            <Button variant="primary" size="sm" icon="check" loading={busy} onClick={() => void act({ action: "confirm" })}>Confirm</Button>
            <Button size="sm" disabled={busy} onClick={() => setMode("edit")}>Edit text</Button>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => setMode("dismiss")}>Dismiss</Button>
            {snoozeOpen ? (
              <span className="flex items-center gap-2">
                <label className="sr-only" htmlFor={`d-${h.id}`}>Snooze for how many days</label>
                <select id={`d-${h.id}`} className="ui-focus h-8 rounded-control border border-line-control bg-surface-2 px-2 text-small text-fg" value={days} onChange={(e) => setDays(e.target.value)}>
                  {["1", "3", "7", "14", "30"].map((d) => <option key={d} value={d}>{d} {d === "1" ? "day" : "days"}</option>)}
                </select>
                <Button size="sm" loading={busy} onClick={() => void act({ action: "snooze", days: Number(days) })}>Snooze</Button>
              </span>
            ) : (
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => setSnoozeOpen(true)}>Snooze</Button>
            )}
          </>
        )}
        {mode === "edit" && (
          <>
            <Button variant="primary" size="sm" loading={busy} disabled={text.trim().length < 3} onClick={() => void act({ action: "edit", text: text.trim() })}>Save and confirm</Button>
            <Button size="sm" disabled={busy || text.trim().length < 3} onClick={() => void act({ action: "edit", text: text.trim(), confirm: false })}>Save wording only</Button>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => setMode("view")}>Cancel</Button>
          </>
        )}
        {mode === "dismiss" && (
          <>
            <Button variant="danger" size="sm" loading={busy} disabled={reason.trim().length < 3} onClick={() => void act({ action: "dismiss", reason: reason.trim() })}>Dismiss with this reason</Button>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => setMode("view")}>Cancel</Button>
          </>
        )}
      </div>
    </article>
  );
}
