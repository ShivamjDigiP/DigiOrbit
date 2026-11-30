"use client";

import { useState } from "react";
import type { RoleTemplate, SectionKey, SignalKey } from "@/modules/people/templates";
import { api, useApi } from "../api";
import { Btn, ErrorBox, inputCls, PageHeader, Section, TableSkeleton } from "../ui";

type Opt<K> = { key: K; label: string };
type Data = { templates: RoleTemplate[]; signals: Opt<SignalKey>[]; sections: Opt<SectionKey>[]; canManage: boolean };
type Draft = { label: string; description: string; signals: SignalKey[]; sections: SectionKey[] };

const draftOf = (t: RoleTemplate): Draft => ({ label: t.label, description: t.description ?? "", signals: [...t.signals], sections: [...t.sections] });

// Roles: what each kind of job is followed through (signals) and the order of the sections on a person's page.
// Templates are data, so an admin can change them here without any code change.
export function RolesScreen() {
  const { data, error, reload } = useApi<Data>("/api/cxo/role-templates");
  const [editing, setEditing] = useState<string | null>(null);

  const header = <PageHeader title="Roles" sub="What each kind of job is followed through, and the order of the sections on that person's page." />;
  if (error && !data) return <>{header}<ErrorBox message={error} onRetry={reload} /></>;
  if (!data) return <>{header}<TableSkeleton rows={6} /></>;

  const signal = new Map(data.signals.map((s) => [s.key, s.label]));
  const section = new Map(data.sections.map((s) => [s.key, s.label]));

  return (
    <>
      {header}
      {!data.canManage && <p className="mb-4 text-sm text-[var(--muted)]">You can look at the roles. Changing them needs Admin or Leadership access.</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        {data.templates.map((t) =>
          editing === t.key ? (
            <Editor key={t.key} template={t} data={data} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await reload(); }} />
          ) : (
            <Section key={t.key} title={t.label} hint={t.builtin ? "built in" : "added"} right={data.canManage ? <button onClick={() => setEditing(t.key)} className="chip">Edit</button> : undefined}>
              {t.description && <p className="mb-3 text-sm text-[var(--muted)]">{t.description}</p>}
              <p className="mb-1.5 text-[10px] uppercase tracking-widest text-[var(--muted)]">Followed through</p>
              <div className="mb-3 flex flex-wrap gap-1.5">{t.signals.length ? t.signals.map((s) => <span key={s} className="chip">{signal.get(s) ?? s}</span>) : <span className="text-xs text-[var(--muted)]">Nothing picked yet</span>}</div>
              <p className="mb-1.5 text-[10px] uppercase tracking-widest text-[var(--muted)]">Person page, in this order</p>
              <ol className="flex flex-wrap gap-1.5 text-xs">{t.sections.map((s, i) => <li key={s} className="chip"><span className="tabular-nums text-[var(--muted)]">{i + 1}.</span> {section.get(s) ?? s}</li>)}</ol>
            </Section>
          ),
        )}
      </div>
      <p className="mt-4 text-[11px] leading-relaxed text-[var(--muted)]">Each signal is a count of real work with links to the evidence. None of them is turned into a single number about a person, and people are never set against each other. A person&apos;s role is set on the People screen.</p>
    </>
  );
}

function Editor({ template, data, onClose, onSaved }: { template: RoleTemplate; data: Data; onClose: () => void; onSaved: () => Promise<void> }) {
  const [d, setD] = useState<Draft>(() => draftOf(template));
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const toggleSignal = (k: SignalKey) => setD((x) => ({ ...x, signals: x.signals.includes(k) ? x.signals.filter((s) => s !== k) : data.signals.map((s) => s.key).filter((s) => s === k || x.signals.includes(s)) }));
  const toggleSection = (k: SectionKey) => setD((x) => ({ ...x, sections: x.sections.includes(k) ? x.sections.filter((s) => s !== k) : [...x.sections, k] }));
  const move = (i: number, by: -1 | 1) =>
    setD((x) => {
      const s = [...x.sections];
      const j = i + by;
      if (j < 0 || j >= s.length) return x;
      [s[i], s[j]] = [s[j], s[i]];
      return { ...x, sections: s };
    });

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!d.label.trim() || d.sections.length === 0) return;
    setSaving(true);
    setProblem(null);
    try {
      await api("/api/cxo/role-templates", { method: "PUT", body: { key: template.key, label: d.label.trim(), description: d.description.trim() || null, signals: d.signals, sections: d.sections } });
      await onSaved();
    } catch (err) {
      setProblem((err as Error).message);
      setSaving(false);
    }
  }

  const sectionLabel = new Map(data.sections.map((s) => [s.key, s.label]));
  return (
    <form onSubmit={save} className="glass space-y-4 p-4 sm:p-5" aria-label={`Edit ${template.label}`}>
      {problem && <ErrorBox message={problem} />}
      <label className="block text-xs text-[var(--muted)]">
        Name
        <input required maxLength={60} value={d.label} onChange={(e) => setD((x) => ({ ...x, label: e.target.value }))} className={`${inputCls} mt-1`} />
      </label>
      <label className="block text-xs text-[var(--muted)]">
        Description
        <textarea maxLength={300} rows={2} value={d.description} onChange={(e) => setD((x) => ({ ...x, description: e.target.value }))} className={`${inputCls} mt-1`} />
      </label>
      <fieldset>
        <legend className="mb-1.5 text-xs text-[var(--muted)]">Followed through</legend>
        <div className="flex flex-wrap gap-1.5">
          {data.signals.map((s) => (
            <button key={s.key} type="button" aria-pressed={d.signals.includes(s.key)} onClick={() => toggleSignal(s.key)} className="chip">{s.label}</button>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="mb-1.5 text-xs text-[var(--muted)]">Person page sections, in order</legend>
        <ol className="space-y-1.5">
          {d.sections.map((s, i) => (
            <li key={s} className="flex items-center gap-2 rounded-xl bg-[rgb(var(--tint)/0.05)] px-3 py-1.5 text-sm">
              <span className="w-5 tabular-nums text-[var(--muted)]">{i + 1}.</span>
              <span className="flex-1">{sectionLabel.get(s) ?? s}</span>
              <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move ${sectionLabel.get(s)} up`} className="chip disabled:opacity-40">↑</button>
              <button type="button" onClick={() => move(i, 1)} disabled={i === d.sections.length - 1} aria-label={`Move ${sectionLabel.get(s)} down`} className="chip disabled:opacity-40">↓</button>
              <button type="button" onClick={() => toggleSection(s)} disabled={d.sections.length === 1} aria-label={`Remove ${sectionLabel.get(s)}`} className="chip disabled:opacity-40">✕</button>
            </li>
          ))}
        </ol>
        {data.sections.some((s) => !d.sections.includes(s.key)) && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-[var(--muted)]">
            Add:
            {data.sections.filter((s) => !d.sections.includes(s.key)).map((s) => <button key={s.key} type="button" onClick={() => toggleSection(s.key)} className="chip">+ {s.label}</button>)}
          </div>
        )}
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <button disabled={saving || !d.label.trim()} className={Btn.primary} style={Btn.primaryStyle}>{saving ? "Saving…" : "Save"}</button>
        <button type="button" onClick={onClose} className={Btn.ghost}>Cancel</button>
      </div>
    </form>
  );
}
