"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Pill } from "@/components/ui/Pill";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { api } from "@/components/cxo/api";
import { ErrorBox, inputCls } from "@/components/cxo/ui";
import { KUDOS_MESSAGE_MAX, type KudosSendResponse, type KudosVisibility, type KudosYou } from "@/modules/kudos/types";
import { allowanceText, kudosProblem, limitsText, messageLeft, parseUrls, recipientsFor, VISIBILITY_OPTIONS, type Recipient } from "./logic";

// The kudos form. The sender is always the signed-in person; the server enforces every limit and this form only explains them.
export function GiveKudos({ you, people, valueTags, onSent }: { you: KudosYou | null; people: Recipient[]; valueTags: readonly string[]; onSent: (r: KudosSendResponse) => void }) {
  const [query, setQuery] = useState("");
  const [pickedTo, setTo] = useState("");
  const [message, setMessage] = useState("");
  const [tag, setTag] = useState("");
  const [visibility, setVisibility] = useState<KudosVisibility>("org");
  const [links, setLinks] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const shown = recipientsFor(people, query);
  const to = shown.some((p) => p.id === pickedTo) ? pickedTo : ""; // a person the search filtered out is no longer chosen
  const remaining = you ? you.remainingThisWeek : null;
  const out = remaining !== null && remaining <= 0;
  const help = VISIBILITY_OPTIONS.find((o) => o.value === visibility)?.help;

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setDone(null);
    const p = kudosProblem({ toPersonId: to, message, remaining });
    const { urls, bad } = parseUrls(links);
    if (p || bad.length) return setProblem(p ?? `These are not web links: ${bad.join(", ")}`);
    setBusy(true);
    setProblem(null);
    try {
      const r = await api<KudosSendResponse>("/api/kudos", { method: "POST", body: { toPersonId: to, message: message.trim(), valueTag: tag || undefined, visibility, evidenceUrls: urls } });
      setDone(`Sent to ${r.kudos.toName}.`);
      setTo("");
      setMessage("");
      setTag("");
      setLinks("");
      setQuery("");
      onSent(r);
    } catch (err) {
      // the server's message already names the limit that was hit (429) or what is wrong with the form
      setProblem((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Give kudos" hint={<Pill tone={out ? "attention" : "accent"}>{allowanceText(you)}</Pill>}>
      <form onSubmit={send} className="space-y-4" aria-label="Give kudos">
        <p className="text-small text-fg-muted">{limitsText(you)}</p>
        {problem && <ErrorBox message={problem} />}
        {done && <p role="status" className="text-small text-[var(--ink-teal)]">{done}</p>}

        <div>
          <label htmlFor="kudos-search" className="mb-1 block text-small text-fg-muted">Who is it for? (A to Z)</label>
          <input id="kudos-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name or team" className={inputCls} autoComplete="off" />
          <label htmlFor="kudos-to" className="sr-only">Pick a person</label>
          <select id="kudos-to" required size={Math.min(6, Math.max(3, shown.length))} value={to} onChange={(e) => setTo(e.target.value)} className={`${inputCls} mt-2`}>
            {shown.length === 0 && <option disabled value="">No one matches that search</option>}
            {shown.map((p) => <option key={p.id} value={p.id}>{p.name}{p.team ? ` (${p.team})` : ""}</option>)}
          </select>
        </div>

        <div>
          <label htmlFor="kudos-message" className="mb-1 block text-small text-fg-muted">What did they do, and why did it matter?</label>
          <textarea id="kudos-message" required rows={3} maxLength={KUDOS_MESSAGE_MAX} value={message} onChange={(e) => setMessage(e.target.value)} className={inputCls} />
          <p className="mt-1 text-right text-label tabular-nums text-fg-muted">{messageLeft(message)} characters left</p>
        </div>

        <div>
          <p className="mb-1 text-small text-fg-muted">Value (optional)</p>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Value tag">
            {valueTags.map((t) => <button key={t} type="button" aria-pressed={tag === t} onClick={() => setTag(tag === t ? "" : t)} className="chip">{t}</button>)}
          </div>
        </div>

        <div>
          <p className="mb-1 text-small text-fg-muted">Who can see it</p>
          <SegmentedControl label="Who can see it" options={VISIBILITY_OPTIONS.map((o) => ({ value: o.value, label: o.label }))} value={visibility} onChange={setVisibility} />
          <p className="mt-1 text-small text-fg-muted">{help}</p>
        </div>

        <div>
          <label htmlFor="kudos-links" className="mb-1 block text-small text-fg-muted">Links to the work (optional, one per line)</label>
          <textarea id="kudos-links" rows={2} value={links} onChange={(e) => setLinks(e.target.value)} placeholder="https://" className={inputCls} />
        </div>

        <Button type="submit" variant="primary" loading={busy} disabled={out}>Send kudos</Button>
      </form>
    </Card>
  );
}
