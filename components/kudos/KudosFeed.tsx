"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Avatar } from "@/components/ui/Avatar";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { ago } from "@/components/ui/format";
import { Pill } from "@/components/ui/Pill";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { Skeleton } from "@/components/ui/Skeleton";
import { api } from "@/components/cxo/api";
import { ErrorBox, inputCls } from "@/components/cxo/ui";
import type { KudosFeedResponse, KudosItem } from "@/modules/kudos/types";
import { safeHref, visibilityLabel } from "./logic";

export type FeedScope = "all" | "team" | "sent" | "received" | "hidden";
const SCOPE_LABEL: Record<FeedScope, string> = { all: "Everyone", team: "My team", sent: "Sent by me", received: "For me", hidden: "Hidden" };

// The kudos feed. The server only returns kudos this login may see; "Hidden" is for moderators. A change elsewhere on the page bumps `version`.
export function KudosFeed({ canModerate, version, onChanged }: { canModerate: boolean; version: number; onChanged: () => void }) {
  const [scope, setScope] = useState<FeedScope>("all");
  const [items, setItems] = useState<KudosItem[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const r = await api<KudosFeedResponse>(`/api/kudos/feed?scope=${scope}&limit=20`);
      if (mine !== seq.current) return;
      setItems(r.items);
      setNext(r.nextBefore);
      setError(null);
    } catch (e) {
      if (mine === seq.current) setError((e as Error).message);
    }
  }, [scope]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reload on a scope change or after a send
    void load();
  }, [load, version]);

  async function loadMore() {
    if (next === null) return;
    setMore(true);
    try {
      const r = await api<KudosFeedResponse>(`/api/kudos/feed?scope=${scope}&limit=20&before=${next}`);
      setItems((cur) => [...(cur ?? []), ...r.items]);
      setNext(r.nextBefore);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setMore(false);
    }
  }

  const scopes: FeedScope[] = canModerate ? ["all", "team", "sent", "received", "hidden"] : ["all", "team", "sent", "received"];
  // after a hide the row is reloaded from the server: what a viewer may see of a hidden kudos is decided there
  const changed = () => {
    onChanged();
    void load();
  };

  return (
    <Card title="Kudos feed" hint={<SegmentedControl label="Which kudos" options={scopes.map((s) => ({ value: s, label: SCOPE_LABEL[s] }))} value={scope} onChange={(s) => { setItems(null); setScope(s); }} />}>
      {error && <ErrorBox message={error} onRetry={() => void load()} />}
      {!items && !error && <Skeleton variant="list" rows={4} />}
      {items && items.length === 0 && (
        <EmptyState variant="nothing-in-period" title={scope === "hidden" ? "Nothing is hidden" : "No kudos here yet"} body={scope === "all" ? "When someone thanks a colleague, it shows up here (if they chose to share it with the org)." : "Nothing to show for this view."} />
      )}
      {items && items.length > 0 && (
        <ul className="divide-y divide-[var(--border)]">
          {items.map((k) => <KudosRow key={k.id} k={k} onChanged={changed} />)}
        </ul>
      )}
      {next !== null && <div className="mt-4 text-center"><Button variant="secondary" loading={more} onClick={loadMore}>Show older kudos</Button></div>}
    </Card>
  );
}

function KudosRow({ k, onChanged }: { k: KudosItem; onChanged: () => void }) {
  const [hiding, setHiding] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function hide(e: React.FormEvent) {
    e.preventDefault();
    if (!reason.trim()) return setProblem("Say why, so there is a record of the decision.");
    setBusy(true);
    setProblem(null);
    try {
      await api<{ kudos: KudosItem }>(`/api/kudos/${k.id}/hide`, { method: "POST", body: { reason: reason.trim() } });
      setHiding(false);
      onChanged();
    } catch (err) {
      setProblem((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="flex gap-3 py-4 first:pt-0 last:pb-0">
      <Avatar name={k.fromName} id={k.fromPersonId} size={36} />
      <div className="min-w-0 flex-1">
        <p className="text-body">
          <span className="font-medium">{k.fromName}</span> <span className="text-fg-muted">thanked</span> <span className="font-medium">{k.toName}</span>
        </p>
        <p className="mt-1 whitespace-pre-wrap break-words text-body text-fg">{k.message}</p>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-small text-fg-muted">
          <time dateTime={new Date(k.createdAt).toISOString()}>{ago(k.createdAt)}</time>
          {k.valueTag && <Pill tone="accent">{k.valueTag}</Pill>}
          {k.visibility !== "org" && <Pill>{visibilityLabel(k.visibility)}</Pill>}
          {k.hidden && <Pill tone="attention">Hidden</Pill>}
          {k.evidenceUrls.map((u) => {
            const href = safeHref(u);
            return href ? <a key={u} href={href} target="_blank" rel="noreferrer noopener" className="ui-focus text-accent underline-offset-2 hover:underline">Link to the work</a> : null;
          })}
        </div>
        {k.hidden && k.hiddenReason && <p className="mt-1 text-small text-fg-muted">Hidden because: {k.hiddenReason}</p>}
        {k.hidden && k.mine === "sent" && !k.hiddenReason && <p className="mt-1 text-small text-fg-muted">This kudos was hidden by a moderator, so only you and HR can see it.</p>}
        {k.canHide && !k.hidden && !hiding && <button type="button" onClick={() => setHiding(true)} className="ui-focus mt-2 text-small text-fg-muted underline-offset-2 hover:text-fg hover:underline">Hide with a reason</button>}
        {hiding && (
          <form onSubmit={hide} className="mt-3 space-y-2" aria-label="Hide this kudos">
            {problem && <ErrorBox message={problem} />}
            <label htmlFor={`hide-${k.id}`} className="block text-small text-fg-muted">Why is this being hidden? It is recorded, and the sender and HR can see the reason.</label>
            <input id={`hide-${k.id}`} required maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls} />
            <div className="flex gap-2">
              <Button type="submit" variant="danger" size="sm" loading={busy}>Hide kudos</Button>
              <Button size="sm" variant="ghost" onClick={() => setHiding(false)}>Cancel</Button>
            </div>
          </form>
        )}
      </div>
    </li>
  );
}
