"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Pill } from "@/components/ui/Pill";
import { PageHeader } from "@/components/ui/shell";
import { draftOf, templatePatch, type TemplateDraft } from "@/components/hr/templatePatch";
import type { RoleTemplate, SignalKey } from "@/modules/people/templates";
import { api, useApi } from "../api";
import { ErrorBox, inputCls, TableSkeleton } from "../ui";

type Data = { templates: RoleTemplate[]; signals: { key: SignalKey; label: string }[]; canManage: boolean };

// Role templates: switch signals on or off and give them the role's own names ("Wins logged" can read "Deals closed").
// The order of the person page sections is on the Roles tab. Each signal stays a count of real work with links behind it.
export function TemplatesScreen() {
  const { data, error, reload } = useApi<Data>("/api/cxo/role-templates");
  const [editing, setEditing] = useState<string | null>(null);

  const header = <PageHeader title="Templates" sub="Which signals each role is followed through, and what they are called." />;
  if (error && !data) return <>{header}<ErrorBox message={error} onRetry={reload} /></>;
  if (!data) return <>{header}<TableSkeleton rows={6} /></>;
  const nameOf = new Map(data.signals.map((s) => [s.key, s.label]));

  return (
    <>
      {header}
      {!data.canManage && <p className="mb-4 text-small text-fg-muted">You can look at the templates. Changing them needs Admin or Leadership access.</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        {data.templates.map((t) =>
          editing === t.key ? (
            <Editor key={t.key} template={t} data={data} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await reload(); }} />
          ) : (
            <Card key={t.key} title={t.label} hint={t.builtin ? "built in" : "added"} actions={data.canManage ? <Button size="sm" variant="secondary" onClick={() => setEditing(t.key)}>Edit</Button> : undefined}>
              {t.description && <p className="mb-3 text-small text-fg-muted">{t.description}</p>}
              <p className="mb-1.5 text-label font-medium uppercase tracking-[var(--tracking-label)] text-fg-muted">Followed through</p>
              <div className="flex flex-wrap gap-1.5">
                {t.signals.length === 0 && <span className="text-small text-fg-muted">Nothing switched on</span>}
                {t.signals.map((s) => {
                  const custom = t.signalLabels[s];
                  return <Pill key={s} tone={custom ? "accent" : "neutral"} size="md">{custom ?? nameOf.get(s) ?? s}</Pill>;
                })}
              </div>
            </Card>
          ),
        )}
      </div>
      <p className="mt-4 text-label leading-relaxed text-fg-muted">Renaming only changes the words on screen. The count behind it is the same, and every count links to its evidence. Switching a signal off hides it from that role&apos;s page; nothing is deleted.</p>
    </>
  );
}

function Editor({ template, data, onClose, onSaved }: { template: RoleTemplate; data: Data; onClose: () => void; onSaved: () => Promise<void> }) {
  const [d, setD] = useState<TemplateDraft>(() => draftOf(template));
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const catalogue = data.signals.map((s) => s.key);
  const patch = templatePatch(template, d, catalogue);

  const toggle = (k: SignalKey) => setD((x) => ({ ...x, on: x.on.includes(k) ? x.on.filter((s) => s !== k) : [...x.on, k] }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!patch) return onClose();
    setSaving(true);
    setProblem(null);
    try {
      await api("/api/cxo/role-templates", { method: "PATCH", body: patch });
      await onSaved();
    } catch (err) {
      setProblem((err as Error).message);
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="min-w-0 space-y-4 rounded-card border border-line bg-surface-1 p-4 shadow-card sm:p-5" aria-label={`Edit ${template.label}`}>
      {problem && <ErrorBox message={problem} />}
      <label className="block text-small text-fg-muted">
        Role name
        <input required maxLength={60} value={d.label} onChange={(e) => setD((x) => ({ ...x, label: e.target.value }))} className={`${inputCls} mt-1`} />
      </label>
      <label className="block text-small text-fg-muted">
        Description
        <textarea maxLength={300} rows={2} value={d.description} onChange={(e) => setD((x) => ({ ...x, description: e.target.value }))} className={`${inputCls} mt-1`} />
      </label>
      <fieldset>
        <legend className="mb-1 text-small text-fg-muted">Signals: switch on what this role is followed through, and rename it if the role has its own word for it. Leave the name empty to use the default.</legend>
        <ul className="mt-2 space-y-2">
          {data.signals.map((s) => {
            const on = d.on.includes(s.key);
            return (
              <li key={s.key} className="grid items-center gap-2 rounded-control bg-surface-2 p-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                <label className="flex min-w-0 cursor-pointer items-center gap-2.5 text-body">
                  <input type="checkbox" className="h-4 w-4 shrink-0 accent-[var(--accent-fill)]" checked={on} onChange={() => toggle(s.key)} />
                  <span className="truncate">{s.label}</span>
                </label>
                <input aria-label={`Name for ${s.label}`} disabled={!on} maxLength={60} placeholder={s.label} value={d.names[s.key] ?? ""} onChange={(e) => setD((x) => ({ ...x, names: { ...x.names, [s.key]: e.target.value } }))} className={`${inputCls} disabled:opacity-50`} />
              </li>
            );
          })}
        </ul>
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" loading={saving} disabled={!d.label.trim()}>{patch ? "Save" : "Done"}</Button>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
      </div>
    </form>
  );
}
