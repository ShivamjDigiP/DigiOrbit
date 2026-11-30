"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Pill } from "@/components/ui/Pill";
import { Skeleton } from "@/components/ui/Skeleton";
import { api, useApi } from "@/components/cxo/api";
import { ErrorBox, inputCls } from "@/components/cxo/ui";
import type { BlindNomination, CycleDetailResponse, NominationOutcome, OwnNomination, RevealedNomination } from "@/modules/kudos/types";
import { cycleActions, OUTCOME_LABEL, OUTCOMES, parseUrls, recipientsFor, safeHref, type Recipient } from "./logic";

type PeopleResponse = { people: { id: string; name: string; active: boolean }[] };
type Confirm = "close" | "finalize" | "decide" | null;

function Links({ urls }: { urls: string[] }) {
  return (
    <>
      {urls.map((u) => {
        const href = safeHref(u);
        return href ? <a key={u} href={href} target="_blank" rel="noreferrer noopener" className="ui-focus text-accent underline-offset-2 hover:underline">Link to the work</a> : null;
      })}
    </>
  );
}

// One cycle. What shows depends on the stage and on who is looking; the server decides what each person may read, this only lays it out.
export function CycleDetail({ id, onChanged }: { id: string; onChanged: () => Promise<void> }) {
  const { data, error, reload } = useApi<CycleDetailResponse>(`/api/kudos/cycles/${id}`);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [outcomes, setOutcomes] = useState<Record<string, { outcome: NominationOutcome; note: string }>>({});

  const can = data ? cycleActions(data.cycle) : null;
  const needPeople = !!can && (can.nominate || can.panel);
  const people = useApi<PeopleResponse>(needPeople ? "/api/cxo/people" : null);

  if (error && !data) return <ErrorBox message={error} onRetry={reload} />;
  if (!data || !can) return <Skeleton variant="list" rows={3} />;
  const { cycle } = data;

  const everyone: Recipient[] = (people.data?.people ?? []).filter((p) => p.active);
  const chosen = picked ?? new Set(data.nominations.filter((n) => n.shortlisted).map((n) => n.id));

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setProblem(null);
    try {
      await fn();
      setPicked(null);
      await Promise.all([reload(), onChanged()]);
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  }
  const post = (path: string, body?: unknown, method = "POST") => api(`/api/kudos/cycles/${id}${path}`, { method, body: body ?? {} });

  const shortlisted = data.nominations.filter((n): n is RevealedNomination => !n.blind && n.shortlisted);
  const outcomeFor = (nid: string) => outcomes[nid] ?? { outcome: "not_selected" as NominationOutcome, note: "" };

  return (
    <div className="space-y-6">
      {problem && <ErrorBox message={problem} />}

      {can.nominate && <NominateForm cycleId={id} people={everyone} loading={people.loading && !people.data} left={cycle.mine?.remaining ?? 0} onDone={() => run(async () => undefined)} />}
      {cycle.status === "open" && !can.nominate && cycle.mine && !cycle.mine.canNominate && <p className="text-small text-fg-muted">Nominating is for managers, HR and leadership.</p>}
      {cycle.status === "open" && cycle.mine?.canNominate && cycle.mine.remaining <= 0 && <p className="text-small text-fg-muted">You have used all your nominations in this cycle.</p>}

      {data.mine.length > 0 && <OwnList items={data.mine} />}

      {can.panel && (
        <PanelEditor
          current={(data.panel ?? []).map((p) => p.personId)}
          people={everyone}
          busy={busy}
          onSave={(ids) => run(() => post("/panel", { personIds: ids }, "PUT"))}
        />
      )}
      {!can.panel && data.panel && data.panel.length > 0 && <p className="text-small text-fg-muted">Panel: {data.panel.map((p) => p.name).join(", ")}</p>}

      {cycle.status === "closed" && data.nominations.length > 0 && (
        <section aria-label="Blind shortlist">
          <h3 className="text-label font-medium uppercase tracking-[var(--tracking-label)] text-fg-muted">Choose the shortlist</h3>
          <p className="mt-1 text-small text-fg-muted">These are anonymous: you see the citation and the evidence, not who is nominated or who nominated them. Names appear once HR makes the shortlist final.</p>
          <ul className="mt-3 space-y-2">
            {data.nominations.filter((n): n is BlindNomination => n.blind).map((n) => (
              <li key={n.id} className="rounded-control bg-surface-2 p-3">
                <label className="flex cursor-pointer items-start gap-3">
                  <input type="checkbox" className="mt-1 h-4 w-4 accent-[var(--accent-fill)]" checked={chosen.has(n.id)} disabled={!can.shortlist} onChange={() => { const s = new Set(chosen); if (s.has(n.id)) s.delete(n.id); else s.add(n.id); setPicked(s); }} />
                  <span className="min-w-0">
                    <span className="block text-small font-medium text-fg-muted">{n.label}</span>
                    <span className="mt-0.5 block whitespace-pre-wrap break-words text-body">{n.citation}</span>
                    <span className="mt-1 flex flex-wrap gap-3 text-small"><Links urls={n.evidenceUrls} /></span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          {can.shortlist && (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="secondary" loading={busy} onClick={() => run(() => post("/shortlist", { nominationIds: [...chosen] }))}>Save my shortlist ({chosen.size})</Button>
              {can.finalize && <Button variant="primary" disabled={chosen.size === 0} onClick={() => setConfirm("finalize")}>Make shortlist final and show names</Button>}
            </div>
          )}
        </section>
      )}
      {cycle.status === "closed" && data.nominations.length === 0 && (cycle.canManage || cycle.isPanel) && <p className="text-body text-fg-muted">No nominations came in.</p>}

      {(cycle.status === "shortlisted" || cycle.status === "decided") && (
        <section aria-label="Nominees">
          <h3 className="text-label font-medium uppercase tracking-[var(--tracking-label)] text-fg-muted">{cycle.status === "decided" ? "Outcomes" : "Shortlist"}</h3>
          {cycle.status === "shortlisted" && can.decide && <p className="mt-1 text-small text-fg-muted">Set an outcome for each shortlisted person, then announce. Anyone nominated and not shortlisted is recorded as not selected this time. Every nomination stays on the nominee&apos;s record under &ldquo;Nominated by&rdquo;.</p>}
          <ul className="mt-3 space-y-2">
            {(data.nominations.filter((n): n is RevealedNomination => !n.blind)).map((n) => (
              <li key={n.id} className="rounded-control bg-surface-2 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{n.nomineeName}</span>
                  {n.shortlisted && <Pill tone="info">Shortlisted</Pill>}
                  {n.outcome && <Pill tone={n.outcome === "selected" ? "ok" : "neutral"}>{OUTCOME_LABEL[n.outcome]}</Pill>}
                </div>
                <p className="mt-0.5 text-small text-fg-muted">Nominated by {n.nominatedByName}</p>
                <p className="mt-1 whitespace-pre-wrap break-words text-body">{n.citation}</p>
                <p className="mt-1 flex flex-wrap gap-3 text-small"><Links urls={n.evidenceUrls} /></p>
                {n.outcomeNote && <p className="mt-1 text-small text-fg-muted">{n.outcomeNote}</p>}
              </li>
            ))}
          </ul>

          {can.decide && shortlisted.length > 0 && (
            <form className="mt-4 space-y-3" onSubmit={(e) => { e.preventDefault(); setConfirm("decide"); }} aria-label="Outcomes">
              {shortlisted.map((n) => (
                <fieldset key={n.id} className="rounded-control border border-line p-3">
                  <legend className="px-1 text-small font-medium">{n.nomineeName}</legend>
                  <div className="grid gap-2 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
                    <select aria-label={`Outcome for ${n.nomineeName}`} value={outcomeFor(n.id).outcome} onChange={(e) => setOutcomes({ ...outcomes, [n.id]: { ...outcomeFor(n.id), outcome: e.target.value as NominationOutcome } })} className={inputCls}>
                      {OUTCOMES.map((o) => <option key={o} value={o}>{OUTCOME_LABEL[o]}</option>)}
                    </select>
                    <input aria-label={`Note for ${n.nomineeName}`} maxLength={300} placeholder="A short note, shown to them and their manager" value={outcomeFor(n.id).note} onChange={(e) => setOutcomes({ ...outcomes, [n.id]: { ...outcomeFor(n.id), note: e.target.value } })} className={inputCls} />
                  </div>
                </fieldset>
              ))}
              <Button type="submit" variant="primary" loading={busy}>Announce outcomes</Button>
            </form>
          )}
        </section>
      )}
      {cycle.status === "decided" && data.nominations.length === 0 && <p className="text-body text-fg-muted">Outcomes are announced. Nominees see them on their own page, under &ldquo;Nominated by&rdquo;.</p>}

      {can.close && <div><Button variant="secondary" onClick={() => setConfirm("close")}>Close nominations</Button></div>}

      <ConfirmDialog
        open={confirm === "close"}
        title="Close nominations?"
        body="No more nominations can be made. The panel then chooses a shortlist without seeing any names."
        confirmLabel="Close nominations"
        tone="primary"
        busy={busy}
        onCancel={() => setConfirm(null)}
        onConfirm={() => run(() => post("/close"))}
      />
      <ConfirmDialog
        open={confirm === "finalize"}
        title="Make the shortlist final?"
        body="Nominees and nominators are revealed to the panel and HR. This cannot be undone."
        confirmLabel="Make final"
        tone="primary"
        busy={busy}
        onCancel={() => setConfirm(null)}
        onConfirm={() => run(() => post("/shortlist", { nominationIds: [...chosen], finalize: true }))}
      />
      <ConfirmDialog
        open={confirm === "decide"}
        title="Announce the outcomes?"
        body="Nominees, their managers and their nominators will see the outcome. This cannot be undone."
        confirmLabel="Announce"
        tone="primary"
        busy={busy}
        onCancel={() => setConfirm(null)}
        onConfirm={() => run(() => post("/decide", { outcomes: shortlisted.map((n) => ({ nominationId: n.id, outcome: outcomeFor(n.id).outcome, note: outcomeFor(n.id).note.trim() || undefined })) }))}
      />
    </div>
  );
}

function OwnList({ items }: { items: OwnNomination[] }) {
  return (
    <section aria-label="Your nominations">
      <h3 className="text-label font-medium uppercase tracking-[var(--tracking-label)] text-fg-muted">Your nominations</h3>
      <ul className="mt-2 space-y-2">
        {items.map((n) => (
          <li key={n.id} className="rounded-control bg-surface-2 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{n.nomineeName}</span>
              {n.shortlisted && n.outcome === null && <Pill tone="info">Shortlisted</Pill>}
              {n.outcome && <Pill tone={n.outcome === "selected" ? "ok" : "neutral"}>{OUTCOME_LABEL[n.outcome]}</Pill>}
            </div>
            <p className="mt-1 whitespace-pre-wrap break-words text-body">{n.citation}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function NominateForm({ cycleId, people, loading, left, onDone }: { cycleId: string; people: Recipient[]; loading: boolean; left: number; onDone: () => void }) {
  const [query, setQuery] = useState("");
  const [pickedNominee, setNominee] = useState("");
  const [citation, setCitation] = useState("");
  const [links, setLinks] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const shown = recipientsFor(people, query);
  const nominee = shown.some((p) => p.id === pickedNominee) ? pickedNominee : ""; // a person the search filtered out is no longer chosen

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const { urls, bad } = parseUrls(links);
    if (!nominee) return setProblem("Pick who you are nominating.");
    if (!citation.trim()) return setProblem("Say what they did and why it deserves this.");
    if (bad.length) return setProblem(`These are not web links: ${bad.join(", ")}`);
    setBusy(true);
    setProblem(null);
    try {
      await api(`/api/kudos/cycles/${cycleId}/nominations`, { method: "POST", body: { nomineePersonId: nominee, citation: citation.trim(), evidenceUrls: urls } });
      setNominee("");
      setCitation("");
      setLinks("");
      setQuery("");
      onDone();
    } catch (err) {
      setProblem((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-3" aria-label="Nominate someone">
      <h3 className="text-label font-medium uppercase tracking-[var(--tracking-label)] text-fg-muted">Nominate someone <span className="ml-2 normal-case tracking-normal">{left} left</span></h3>
      {problem && <ErrorBox message={problem} />}
      <div>
        <label htmlFor={`nom-search-${cycleId}`} className="mb-1 block text-small text-fg-muted">Who? (A to Z)</label>
        <input id={`nom-search-${cycleId}`} type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={loading ? "Loading people" : "Search by name"} className={inputCls} autoComplete="off" />
        <label htmlFor={`nom-to-${cycleId}`} className="sr-only">Pick a person</label>
        <select id={`nom-to-${cycleId}`} required size={Math.min(5, Math.max(3, shown.length))} value={nominee} onChange={(e) => setNominee(e.target.value)} className={`${inputCls} mt-2`}>
          {shown.length === 0 && <option disabled value="">{loading ? "Loading" : "No one matches"}</option>}
          {shown.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </div>
      <label className="block text-small text-fg-muted">
        Why them? A few specific sentences.
        <textarea required rows={3} maxLength={1000} value={citation} onChange={(e) => setCitation(e.target.value)} className={`${inputCls} mt-1`} />
      </label>
      <label className="block text-small text-fg-muted">
        Links to the work (optional, one per line)
        <textarea rows={2} value={links} onChange={(e) => setLinks(e.target.value)} placeholder="https://" className={`${inputCls} mt-1`} />
      </label>
      <Button type="submit" variant="primary" loading={busy}>Nominate</Button>
    </form>
  );
}

function PanelEditor({ current, people, busy, onSave }: { current: string[]; people: Recipient[]; busy: boolean; onSave: (ids: string[]) => void }) {
  const [ids, setIds] = useState<Set<string> | null>(null);
  const [open, setOpen] = useState(false);
  const sel = ids ?? new Set(current);
  const names = new Map(people.map((p) => [p.id, p.name]));
  return (
    <section aria-label="Panel">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-label font-medium uppercase tracking-[var(--tracking-label)] text-fg-muted">Panel</h3>
        <span className="text-small text-fg-muted">{current.length ? current.map((i) => names.get(i) ?? "a panel member").join(", ") : "No one yet"}</span>
        <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Done" : "Change panel"}</Button>
      </div>
      {open && (
        <div className="mt-2">
          <div className="flex max-h-48 flex-wrap gap-1.5 overflow-y-auto" role="group" aria-label="Panel members">
            {recipientsFor(people, "").map((p) => (
              <button key={p.id} type="button" aria-pressed={sel.has(p.id)} className="chip" onClick={() => { const s = new Set(sel); if (s.has(p.id)) s.delete(p.id); else s.add(p.id); setIds(s); }}>{p.name}</button>
            ))}
          </div>
          <div className="mt-2"><Button size="sm" variant="secondary" loading={busy} onClick={() => onSave([...sel])}>Save panel</Button></div>
        </div>
      )}
    </section>
  );
}
