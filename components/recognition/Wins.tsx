"use client";

import Link from "next/link";
import { useState, type FormEvent, type ReactNode } from "react";
import type { Win, WinAction, WinResponse } from "@/modules/recognition/types";
import { Button, Card, dateText, Pill } from "@/components/ui";
import { api } from "@/components/cxo/api";
import { emptyWinForm, validateWin, WIN_CATEGORY_OPTIONS, WIN_STATUS_TEXT, winBody, type WinErrors } from "./win";

const field = "ui-focus w-full rounded-control border border-line-control bg-surface-2 px-3 py-2 text-body text-fg placeholder:text-fg-subtle";
// the user's own local date (not UTC), so "today" is selectable at any hour
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function Field({ id, label, error, hint, children }: { id: string; label: string; error?: string; hint?: string; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="text-small font-medium text-fg">{label}</label>
      {hint && <p className="text-small text-fg-muted">{hint}</p>}
      <div className="mt-1">{children}</div>
      {error && <p id={`${id}-err`} role="alert" className="mt-1 text-small text-[var(--ink-coral)]">{error}</p>}
    </div>
  );
}

// Log a win for yourself. Evidence is required; the checks show next to each field and the server checks them again.
export function WinFormCard({ onLogged }: { onLogged: () => void }) {
  const [f, setF] = useState(() => emptyWinForm(today()));
  const [errors, setErrors] = useState<WinErrors>({});
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => {
    setF((p) => ({ ...p, [k]: v }));
    setDone(false);
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    const errs = validateWin(f, today());
    setErrors(errs);
    setProblem(null);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      await api<WinResponse>("/api/recognition/wins", { method: "POST", body: winBody(f) });
      setF(emptyWinForm(today()));
      setDone(true);
      onLogged();
    } catch (err) {
      setProblem((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Log a win" hint="Your manager sees it straight away">
      <form onSubmit={submit} noValidate className="space-y-4">
        <Field id="win-title" label="What happened" error={errors.title}>
          <input id="win-title" className={field} value={f.title} maxLength={140} onChange={(e) => set("title", e.target.value)} aria-invalid={!!errors.title} aria-describedby={errors.title ? "win-title-err" : undefined} />
        </Field>
        <Field id="win-desc" label="More detail (optional)" error={errors.description}>
          <textarea id="win-desc" className={`${field} min-h-20`} value={f.description} onChange={(e) => set("description", e.target.value)} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="win-date" label="When" error={errors.occurredOn}>
            <input id="win-date" type="date" className={field} value={f.occurredOn} max={today()} onChange={(e) => set("occurredOn", e.target.value)} />
          </Field>
          <Field id="win-cat" label="Kind of work">
            <select id="win-cat" className={field} value={f.category} onChange={(e) => set("category", e.target.value)}>
              {WIN_CATEGORY_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </Field>
        </div>
        <Field id="win-links" label="Evidence" hint="Required. Paste a link to the work, one per line: a pull request, a task, a document or a message." error={errors.links}>
          <textarea id="win-links" className={`${field} min-h-20`} placeholder="https://" value={f.links} onChange={(e) => set("links", e.target.value)} aria-invalid={!!errors.links} aria-describedby={errors.links ? "win-links-err" : undefined} />
        </Field>
        <label className="flex items-start gap-2 text-small text-fg-muted">
          <input type="checkbox" className="mt-0.5" checked={f.feedOptIn} onChange={(e) => set("feedOptIn", e.target.checked)} />
          <span>Allow it in the team feed once my manager has acknowledged it. Only you control this.</span>
        </label>
        {problem && <p role="alert" className="text-small text-[var(--ink-coral)]">{problem}</p>}
        {done && <p role="status" className="text-small text-[var(--ink-teal)]">Win logged.</p>}
        <Button type="submit" variant="primary" loading={busy}>Log the win</Button>
      </form>
    </Card>
  );
}

export function EvidenceLinks({ win }: { win: Win }) {
  return (
    <ul className="mt-2 space-y-1 text-small">
      {win.evidenceUrls.map((u) => (
        <li key={u} className="min-w-0">
          <a href={u} target="_blank" rel="noreferrer" className="ui-focus block truncate text-accent hover:underline">{u}</a>
        </li>
      ))}
      {win.evidenceRefs.map((r) => (
        <li key={r.kind === "pr" ? `${r.repo}#${r.number}` : `${r.source}:${r.externalId}`} className="text-fg-muted">
          {r.kind === "pr" ? `Pull request ${r.repo}#${r.number}` : `Task ${r.externalId}`}
        </li>
      ))}
    </ul>
  );
}

// Your own wins, with where each one stands. Only you can change whether it may reach the team feed.
export function MyWins({ wins, onChanged }: { wins: Win[]; onChanged: () => void }) {
  const [problem, setProblem] = useState<string | null>(null);
  async function feed(w: Win, feedOptIn: boolean) {
    setProblem(null);
    try {
      await api("/api/recognition/wins/" + w.id, { method: "POST", body: { action: "feed", feedOptIn } satisfies WinAction });
      onChanged();
    } catch (e) {
      setProblem((e as Error).message);
    }
  }
  return (
    <Card title="My wins" hint={wins.length ? `${wins.length} logged` : undefined}>
      {problem && <p role="alert" className="mb-3 text-small text-[var(--ink-coral)]">{problem}</p>}
      {wins.length === 0 ? (
        <p className="text-body text-fg-muted">No wins logged yet. Log one on the left, with a link to the work.</p>
      ) : (
        <ul className="space-y-4">
          {wins.map((w) => (
            <li key={w.id} className="border-t border-line pt-4 first:border-t-0 first:pt-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-body font-medium text-fg">{w.title}</h3>
                <Pill tone={w.status === "acknowledged" ? "ok" : w.status === "question" ? "attention" : "neutral"}>{WIN_STATUS_TEXT[w.status]}</Pill>
                <span className="ml-auto text-small text-fg-muted">{dateText(Date.parse(`${w.occurredOn}T00:00:00Z`))}</span>
              </div>
              {w.description && <p className="mt-1 text-body text-fg-muted">{w.description}</p>}
              {w.status === "question" && w.question && <p className="mt-2 rounded-control bg-surface-2 px-3 py-2 text-body text-fg">{w.questionBy?.name ?? "Your manager"} asked: {w.question}</p>}
              {w.status === "acknowledged" && w.acknowledgedBy && <p className="mt-1 text-small text-fg-muted">Acknowledged by {w.acknowledgedBy.name}.</p>}
              <EvidenceLinks win={w} />
              <label className="mt-2 flex items-center gap-2 text-small text-fg-muted">
                <input type="checkbox" checked={w.feedOptIn} onChange={(e) => void feed(w, e.target.checked)} />
                <span>Allow in the team feed (after it is acknowledged)</span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

// For managers: wins from their team that wait for an acknowledgement. Acknowledge, or ask a question first.
export function WinsToAcknowledge({ wins, names, onChanged }: { wins: Win[]; names: Map<string, string>; onChanged: () => void }) {
  const [asking, setAsking] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  async function act(w: Win, action: WinAction) {
    setBusy(w.id);
    setProblem(null);
    try {
      await api("/api/recognition/wins/" + w.id, { method: "POST", body: action });
      setAsking(null);
      setText("");
      onChanged();
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card title="Wins waiting for you" hint={`${wins.length} from your team`}>
      {problem && <p role="alert" className="mb-3 text-small text-[var(--ink-coral)]">{problem}</p>}
      <ul className="space-y-4">
        {wins.map((w) => (
          <li key={w.id} className="border-t border-line pt-4 first:border-t-0 first:pt-0" data-win={w.id}>
            <div className="flex flex-wrap items-center gap-2">
              <Link href={`/people/${w.personId}`} className="ui-focus text-body font-medium text-fg hover:underline">{names.get(w.personId) ?? "Team member"}</Link>
              <span className="text-body text-fg">{w.title}</span>
              {w.status === "question" && <Pill tone="attention">Question sent, waiting for an answer</Pill>}
              <span className="ml-auto text-small text-fg-muted">{dateText(Date.parse(`${w.occurredOn}T00:00:00Z`))}</span>
            </div>
            {w.description && <p className="mt-1 text-body text-fg-muted">{w.description}</p>}
            <EvidenceLinks win={w} />
            {asking === w.id ? (
              <div className="mt-3">
                <label htmlFor={`q-${w.id}`} className="text-small text-fg-muted">Your question</label>
                <textarea id={`q-${w.id}`} className={`${field} mt-1 min-h-16`} value={text} onChange={(e) => setText(e.target.value)} />
                <div className="mt-2 flex gap-2">
                  <Button size="sm" variant="primary" loading={busy === w.id} disabled={text.trim().length < 3} onClick={() => void act(w, { action: "question", text: text.trim() })}>Send question</Button>
                  <Button size="sm" variant="ghost" onClick={() => setAsking(null)}>Cancel</Button>
                </div>
              </div>
            ) : (
              <div className="mt-3 flex gap-2">
                <Button size="sm" variant="primary" icon="check" loading={busy === w.id} onClick={() => void act(w, { action: "acknowledge" })}>Acknowledge</Button>
                <Button size="sm" disabled={busy === w.id} onClick={() => { setAsking(w.id); setText(""); }}>Ask a question</Button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
