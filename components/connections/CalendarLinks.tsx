"use client";

import { useState } from "react";
import type { SourceView } from "@/modules/calendar/store";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Pill } from "@/components/ui/Pill";
import { inputCls } from "@/components/cxo/ui";
import { HOWTO, KIND_LABEL, LINK_NEVER, LINK_STORES, MIRROR_EXPLAIN, sourceStatus, syncedText, UNLINK_TEXT } from "./logic";

type Client = { id: string; name: string };

export function Lists({ title, items, muted }: { title: string; items: string[]; muted?: boolean }) {
  return (
    <div className="rounded-control bg-surface-2 p-4">
      <p className="text-label font-medium uppercase tracking-[var(--tracking-label)] text-fg-muted">{title}</p>
      <ul className={`mt-1 list-disc space-y-1 pl-5 text-body ${muted ? "text-fg-muted" : ""}`}>{items.map((t) => <li key={t}>{t}</li>)}</ul>
    </div>
  );
}

function HowTo({ title, steps }: { title: string; steps: string[] }) {
  return (
    <details className="rounded-control bg-surface-2 p-4">
      <summary className="ui-focus cursor-pointer select-none font-medium">How to find the link in {title}</summary>
      <ol className="mt-2 list-decimal space-y-1 pl-5 text-body text-fg-muted">{steps.map((s) => <li key={s}>{s}</li>)}</ol>
    </details>
  );
}

// Calendars added by their secret iCal link (plus client mirror events). Each can be tagged to a client and unlinked.
export function CalendarLinks({
  sources, clients, busy, problem, onAdd, onSync, onRemove,
}: {
  sources: SourceView[];
  clients: Client[];
  busy: string | null;
  problem: string | null;
  onAdd: (b: { kind: "ics" | "mirror"; url: string; label: string; clientId: string | null }) => Promise<boolean>;
  onSync: (id: string) => void;
  onRemove: (id: string) => Promise<void>;
}) {
  const [kind, setKind] = useState<"ics" | "mirror">("ics");
  const [url, setUrl] = useState("");
  const [label, setLabel] = useState("");
  const [clientId, setClientId] = useState("");
  const [removeId, setRemoveId] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const target = sources.find((s) => s.id === removeId) ?? null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!url.trim()) return;
    const ok = await onAdd({ kind, url: url.trim(), label: label.trim(), clientId: clientId || null });
    if (ok) {
      setUrl("");
      setLabel("");
    }
  }

  return (
    <Card id="calendar-links" title="Calendars added by link" hint="Secret iCal address">
      {sources.length === 0 ? (
        <p className="text-body text-fg-muted">No calendar added by link yet. Add one below and your client meetings start to show on your page.</p>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2" aria-label="Your calendars added by link">
          {sources.map((s) => {
            const st = sourceStatus(s.status);
            return (
              <li key={s.id} className="min-w-0 rounded-control border border-line bg-surface-2 p-4" data-source={s.id}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-body font-medium">{s.label || s.host || "Calendar"}</p>
                    <p className="truncate text-small text-fg-muted">{KIND_LABEL[s.kind] ?? s.kind}{s.host ? ` · ${s.host}` : ""}{s.clientName ? ` · Client: ${s.clientName}` : ""}</p>
                  </div>
                  <Pill tone={st.tone}>{st.label}</Pill>
                </div>
                <p className="mt-2 text-small text-fg-muted">{syncedText(s.lastSyncAt)}</p>
                {s.lastError && <p className="mt-1 text-small text-fg">{s.lastError}</p>}
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button size="sm" variant="secondary" icon="refresh" loading={busy === s.id} onClick={() => onSync(s.id)}>Sync now</Button>
                  <Button size="sm" variant="danger" disabled={busy === s.id} onClick={() => setRemoveId(s.id)}>Unlink</Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <form onSubmit={submit} className="mt-5 space-y-4 border-t border-line pt-5" aria-label="Add a calendar by link">
        <h3 className="text-lead font-medium">Add a calendar</h3>
        <div role="group" aria-label="What kind of calendar" className="flex flex-wrap gap-2">
          {([["ics", "My own calendar"], ["mirror", "Client mirror events"]] as const).map(([k, t]) => (
            <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} className="chip">{t}</button>
          ))}
        </div>

        {kind === "mirror" ? (
          <div className="rounded-control bg-surface-2 p-4">
            <h4 className="font-medium">What is a tagged mirror event?</h4>
            <p className="mt-1 max-w-2xl text-body text-fg-muted">{MIRROR_EXPLAIN}</p>
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            <HowTo title="Google Calendar" steps={HOWTO.google} />
            <HowTo title="Outlook" steps={HOWTO.outlook} />
          </div>
        )}

        <div className="grid gap-3 md:grid-cols-2">
          <label className="block text-small text-fg-muted md:col-span-2">
            Secret iCal link
            <input required type="url" inputMode="url" autoComplete="off" spellCheck={false} placeholder="https://..." value={url} onChange={(e) => setUrl(e.target.value)} className={`${inputCls} mt-1`} />
          </label>
          <label className="block text-small text-fg-muted">
            Name (only you see it)
            <input maxLength={80} value={label} onChange={(e) => setLabel(e.target.value)} placeholder={kind === "mirror" ? "Client mirror events" : "Work calendar"} className={`${inputCls} mt-1`} />
          </label>
          <label className="block text-small text-fg-muted">
            {kind === "mirror" ? "Client these events belong to (optional)" : "Client for every meeting in it (optional)"}
            <select value={clientId} onChange={(e) => setClientId(e.target.value)} className={`${inputCls} mt-1`}>
              <option value="">No single client</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <Lists title="We store" items={LINK_STORES} />
          <Lists title="We never store" items={LINK_NEVER} muted />
        </div>

        {problem && <p role="alert" className="text-body text-[var(--ink-coral)]">{problem}</p>}
        <Button type="submit" variant="primary" icon="plus" loading={busy === "add"} disabled={!url.trim()}>Add calendar</Button>
      </form>

      <ConfirmDialog
        open={!!target}
        title={`Unlink ${target?.label || target?.host || "this calendar"}?`}
        body={UNLINK_TEXT.link}
        confirmLabel="Unlink and delete data"
        busy={removing}
        onCancel={() => setRemoveId(null)}
        onConfirm={async () => {
          if (!removeId) return;
          setRemoving(true);
          await onRemove(removeId);
          setRemoving(false);
          setRemoveId(null);
        }}
      />
    </Card>
  );
}
