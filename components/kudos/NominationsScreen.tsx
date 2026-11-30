"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Pill, type PillTone } from "@/components/ui/Pill";
import { PageHeader } from "@/components/ui/shell";
import { Skeleton } from "@/components/ui/Skeleton";
import { api, useApi } from "@/components/cxo/api";
import { ErrorBox, inputCls } from "@/components/cxo/ui";
import type { CycleKind, CycleListResponse, CycleStatus, CycleView } from "@/modules/kudos/types";
import { CycleDetail } from "./CycleDetail";
import { CYCLE_STATUS_LABEL, dayText, endOfDay, KIND_LABEL } from "./logic";

export const STATUS_TONE: Record<CycleStatus, PillTone> = { open: "ok", closed: "attention", shortlisted: "info", decided: "neutral" };

// Nominations: the cycles you can see, nominating, and (for HR and the panel) choosing the shortlist blind and announcing outcomes.
export function NominationsScreen() {
  const { data, error, reload } = useApi<CycleListResponse>("/api/kudos/cycles");
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const header = (
    <PageHeader title="Nominations" sub="Recognition that people put each other forward for. Names stay hidden while the shortlist is chosen." right={data?.canManage ? <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>New cycle</Button> : undefined} />
  );
  if (error && !data) return <>{header}<ErrorBox message={error} onRetry={reload} /></>;
  if (!data) return <>{header}<Skeleton variant="table" rows={3} /></>;

  return (
    <>
      {header}
      <div className="space-y-4">
        {creating && <NewCycle onClose={() => setCreating(false)} onCreated={async (c) => { setCreating(false); setOpenId(c.id); await reload(); }} />}
        {data.cycles.length === 0 && !creating && (
          <EmptyState variant="nothing-in-period" title="No nomination cycles yet" body={data.canManage ? "Start a cycle, pick a panel, and managers can begin nominating." : "When HR opens a cycle, it appears here and eligible people can nominate."} action={data.canManage ? { label: "New cycle", onClick: () => setCreating(true) } : null} />
        )}
        {data.cycles.map((c) => (
          <CycleCard key={c.id} cycle={c} open={openId === c.id} onToggle={() => setOpenId(openId === c.id ? null : c.id)} onChanged={reload} />
        ))}
      </div>
    </>
  );
}

function CycleCard({ cycle: c, open, onToggle, onChanged }: { cycle: CycleView; open: boolean; onToggle: () => void; onChanged: () => Promise<void> }) {
  return (
    <Card
      title={KIND_LABEL[c.kind]}
      hint={<Pill tone={STATUS_TONE[c.status]}>{CYCLE_STATUS_LABEL[c.status]}</Pill>}
      actions={<Button size="sm" variant="secondary" aria-expanded={open} onClick={onToggle}>{open ? "Hide details" : "Open"}</Button>}
    >
      <h3 className="text-lead font-medium">{c.title}</h3>
      <p className="mt-1 text-small text-fg-muted">
        {c.periodLabel ? `${c.periodLabel} · ` : ""}Opened {dayText(c.opensAt)}
        {c.closesAt ? ` · nominations close ${dayText(c.closesAt)}` : ""}
        {c.mine?.canNominate ? ` · you have ${c.mine.remaining} of ${c.maxPerNominator} nominations left` : ""}
        {c.nominationCount !== null ? ` · ${c.nominationCount} nominations in` : ""}
      </p>
      {open && <div className="mt-5 border-t border-[var(--border)] pt-5"><CycleDetail id={c.id} onChanged={onChanged} /></div>}
    </Card>
  );
}

function NewCycle({ onClose, onCreated }: { onClose: () => void; onCreated: (c: CycleView) => Promise<void> }) {
  const [kind, setKind] = useState<CycleKind>("spotlight");
  const [title, setTitle] = useState("");
  const [period, setPeriod] = useState("");
  const [closes, setCloses] = useState("");
  const [max, setMax] = useState(2);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setProblem(null);
    try {
      const r = await api<{ cycle: CycleView }>("/api/kudos/cycles", { method: "POST", body: { kind, title: title.trim(), periodLabel: period.trim() || undefined, closesAt: closes ? endOfDay(closes) ?? undefined : undefined, maxPerNominator: max } });
      await onCreated(r.cycle);
    } catch (err) {
      setProblem((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Card title="New nomination cycle">
      <form onSubmit={save} className="grid gap-4 sm:grid-cols-2" aria-label="New nomination cycle">
        {problem && <div className="sm:col-span-2"><ErrorBox message={problem} /></div>}
        <label className="block text-small text-fg-muted">
          Kind
          <select value={kind} onChange={(e) => setKind(e.target.value as CycleKind)} className={`${inputCls} mt-1`}>
            <option value="spotlight">{KIND_LABEL.spotlight}</option>
            <option value="orbit">{KIND_LABEL.orbit}</option>
          </select>
        </label>
        <label className="block text-small text-fg-muted">
          Title
          <input required maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} className={`${inputCls} mt-1`} />
        </label>
        <label className="block text-small text-fg-muted">
          Period (optional)
          <input maxLength={40} value={period} onChange={(e) => setPeriod(e.target.value)} placeholder="Q4 2026" className={`${inputCls} mt-1`} />
        </label>
        <label className="block text-small text-fg-muted">
          Nominations close on (optional)
          <input type="date" value={closes} onChange={(e) => setCloses(e.target.value)} className={`${inputCls} mt-1`} />
        </label>
        <label className="block text-small text-fg-muted">
          Nominations per person
          <input type="number" min={1} max={10} value={max} onChange={(e) => setMax(Math.max(1, Math.min(10, Number(e.target.value) || 1)))} className={`${inputCls} mt-1`} />
        </label>
        <div className="flex items-end gap-2 sm:col-span-2">
          <Button type="submit" variant="primary" loading={busy} disabled={!title.trim()}>Open cycle</Button>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Card>
  );
}
