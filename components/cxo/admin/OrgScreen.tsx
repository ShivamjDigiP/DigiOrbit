"use client";

import { useState } from "react";
import { api, useApi } from "../api";
import { Btn, ErrorBox, inputCls, PageHeader, Section, TableSkeleton } from "../ui";

type Org = { id: string; name: string; joinDomains: string[] };

const splitDomains = (s: string) => s.split(/[\s,;]+/).map((d) => d.trim().toLowerCase().replace(/^@/, "")).filter(Boolean);

// Org settings: the org's name and the e-mail domains whose people may join by themselves, as employees.
export function OrgScreen() {
  const { data, error, reload } = useApi<{ org: Org }>("/api/cxo/org");
  const header = <PageHeader title="Org settings" sub="The org's name, and who may join without an invite." />;
  if (error && !data) return <>{header}<ErrorBox message={error} onRetry={reload} /></>;
  if (!data) return <>{header}<TableSkeleton rows={3} /></>;
  return <>{header}<OrgForm key={data.org.id} org={data.org} onSaved={reload} /></>;
}

function OrgForm({ org, onSaved }: { org: Org; onSaved: () => Promise<void> }) {
  const [name, setName] = useState(org.name);
  const [domains, setDomains] = useState(org.joinDomains.join(", "));
  const [state, setState] = useState<{ busy: boolean; problem: string | null; saved: boolean }>({ busy: false, problem: null, saved: false });

  const nextDomains = splitDomains(domains);
  const changed = name.trim() !== org.name || nextDomains.join(",") !== org.joinDomains.join(",");

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!changed || !name.trim()) return;
    setState({ busy: true, problem: null, saved: false });
    try {
      await api("/api/cxo/org", { method: "PUT", body: { name: name.trim(), joinDomains: nextDomains } });
      setState({ busy: false, problem: null, saved: true });
      await onSaved();
    } catch (err) {
      setState({ busy: false, problem: (err as Error).message, saved: false });
    }
  }

  return (
    <form onSubmit={save} className="space-y-5">
      {state.problem && <ErrorBox message={state.problem} />}
      <Section title="Name">
        <label className="block max-w-md text-xs text-[var(--muted)]">
          Org name
          <input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} className={`${inputCls} mt-1`} />
        </label>
      </Section>
      <Section title="Join domains">
        <label className="block max-w-md text-xs text-[var(--muted)]">
          E-mail domains, separated by commas
          <input value={domains} onChange={(e) => setDomains(e.target.value)} placeholder="company.com" className={`${inputCls} mt-1`} autoCapitalize="off" spellCheck={false} />
        </label>
        {nextDomains.length > 0 && <div className="mt-2 flex flex-wrap gap-1.5">{nextDomains.map((d) => <span key={d} className="chip">@{d}</span>)}</div>}
        <p className="mt-3 max-w-2xl text-[11px] leading-relaxed text-[var(--muted)]">Anyone who signs up with an address on one of these domains joins this org as an employee and sees only their own page until an admin gives more access. Free e-mail providers (such as gmail.com) are refused, and a domain can belong to one org only. Google sign-in is limited to these domains once they are set. Leave empty to allow invites only.</p>
      </Section>
      <div className="flex items-center gap-3">
        <button disabled={state.busy || !changed || !name.trim()} className={Btn.primary} style={Btn.primaryStyle}>{state.busy ? "Saving…" : "Save"}</button>
        {state.saved && !changed && <span role="status" className="text-xs text-[var(--muted)]">Saved.</span>}
      </div>
    </form>
  );
}
