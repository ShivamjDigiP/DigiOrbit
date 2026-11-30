"use client";

import { useState } from "react";
import type { CalendarClient, CalendarTag } from "@/modules/calendar/store";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { inputCls } from "@/components/cxo/ui";
import { byName, clientColor, splitDomains } from "./logic";

export type ClientInput = { id?: string; name: string; domains: string[]; projectId: string | null };

// Clients, the company domains that map a meeting to one, and the person's own tag patterns such as [Acme].
// Anyone can read the clients and manage their own tags; only admins and leadership change clients and domains.
export function ClientTags({
  clients, tags, canEdit, busy, problem, onSaveClient, onDeleteClient, onAddTag, onDeleteTag,
}: {
  clients: CalendarClient[];
  tags: CalendarTag[];
  canEdit: boolean;
  busy: string | null;
  problem: string | null;
  onSaveClient: (c: ClientInput) => Promise<boolean>;
  onDeleteClient: (id: string) => Promise<void>;
  onAddTag: (clientId: string, pattern: string) => Promise<boolean>;
  onDeleteTag: (id: string) => void;
}) {
  const sorted = byName(clients);
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [name, setName] = useState("");
  const [domains, setDomains] = useState("");
  const [removeId, setRemoveId] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const [tagClient, setTagClient] = useState("");
  const [pattern, setPattern] = useState("");
  const target = clients.find((c) => c.id === removeId) ?? null;

  function open(c: CalendarClient | null) {
    setEditing(c ? c.id : "new");
    setName(c?.name ?? "");
    setDomains(c?.domains.join(", ") ?? "");
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    const cur = clients.find((c) => c.id === editing);
    const ok = await onSaveClient({ id: cur?.id, name: name.trim(), domains: splitDomains(domains), projectId: cur?.projectId ?? null });
    if (ok) setEditing(null);
  }

  async function addTag(e: React.FormEvent) {
    e.preventDefault();
    const client = tagClient || sorted[0]?.id;
    if (!client || pattern.trim().length < 2) return;
    if (await onAddTag(client, pattern.trim())) setPattern("");
  }

  return (
    <Card title="Client tags" hint="Which meetings count as client time">
      <p className="max-w-2xl text-body text-fg-muted">
        A meeting is tagged to a client by the calendar you linked it from, then by one of your tags, then by the company domain of the people invited. Only the tag is kept, never the title.
      </p>

      {sorted.length === 0 ? (
        <p className="mt-4 text-body text-fg-muted">{canEdit ? "No clients yet. Add the first one below." : "No clients yet. An admin or leadership adds them."}</p>
      ) : (
        <ul className="mt-4 grid gap-3 md:grid-cols-2" aria-label="Clients">
          {sorted.map((c) => {
            const own = tags.filter((t) => t.clientId === c.id);
            return (
              <li key={c.id} className="min-w-0 rounded-control border border-line bg-surface-2 p-4" data-client={c.id}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="flex min-w-0 items-center gap-2 text-body font-medium">
                    <span aria-hidden className="h-3 w-3 shrink-0 rounded-full" style={{ background: clientColor(c.name) }} />
                    <span className="truncate">{c.name}</span>
                  </p>
                  {canEdit && (
                    <span className="flex gap-2">
                      <Button size="sm" variant="ghost" onClick={() => open(c)}>Edit</Button>
                      <Button size="sm" variant="danger" onClick={() => setRemoveId(c.id)}>Delete</Button>
                    </span>
                  )}
                </div>
                <p className="mt-2 text-label font-medium uppercase tracking-[var(--tracking-label)] text-fg-muted">Company domains</p>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {c.domains.length ? c.domains.map((d) => <span key={d} className="chip">@{d}</span>) : <span className="text-small text-fg-muted">None added</span>}
                </div>
                <p className="mt-3 text-label font-medium uppercase tracking-[var(--tracking-label)] text-fg-muted">Your tags</p>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {own.length ? (
                    own.map((t) => (
                      <span key={t.id} className="chip inline-flex items-center gap-1.5">
                        {t.pattern}
                        <button type="button" aria-label={`Remove tag ${t.pattern}`} disabled={busy === t.id} onClick={() => onDeleteTag(t.id)} className="ui-focus rounded-full px-1 text-fg-muted hover:text-fg">x</button>
                      </span>
                    ))
                  ) : (
                    <span className="text-small text-fg-muted">None yet</span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {sorted.length > 0 && (
        <form onSubmit={addTag} className="mt-5 flex flex-col gap-3 border-t border-line pt-5 sm:flex-row sm:items-end" aria-label="Add a tag">
          <label className="block text-small text-fg-muted sm:w-56">
            Client
            <select value={tagClient || sorted[0].id} onChange={(e) => setTagClient(e.target.value)} className={`${inputCls} mt-1`}>
              {sorted.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className="block min-w-0 flex-1 text-small text-fg-muted">
            Tag to look for, for example [Acme]
            <input minLength={2} maxLength={60} value={pattern} onChange={(e) => setPattern(e.target.value)} placeholder="[Acme]" className={`${inputCls} mt-1`} autoCapitalize="off" spellCheck={false} />
          </label>
          <Button type="submit" variant="secondary" icon="plus" loading={busy === "tag"} disabled={pattern.trim().length < 2}>Add tag</Button>
        </form>
      )}

      {canEdit && editing === null && (
        <div className="mt-4"><Button variant="secondary" icon="plus" onClick={() => open(null)}>Add a client</Button></div>
      )}
      {canEdit && editing !== null && (
        <form onSubmit={save} className="mt-5 space-y-3 border-t border-line pt-5" aria-label={editing === "new" ? "Add a client" : "Edit client"}>
          <h3 className="text-lead font-medium">{editing === "new" ? "Add a client" : "Edit client"}</h3>
          <label className="block max-w-md text-small text-fg-muted">
            Client name
            <input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} className={`${inputCls} mt-1`} />
          </label>
          <label className="block max-w-md text-small text-fg-muted">
            Company domains, separated by commas
            <input value={domains} onChange={(e) => setDomains(e.target.value)} placeholder="acme.com, acme.co.uk" className={`${inputCls} mt-1`} autoCapitalize="off" spellCheck={false} />
          </label>
          {splitDomains(domains).length > 0 && <div className="flex flex-wrap gap-1.5">{splitDomains(domains).map((d) => <span key={d} className="chip">@{d}</span>)}</div>}
          <div className="flex gap-2">
            <Button type="submit" variant="primary" loading={busy === "client"} disabled={!name.trim()}>Save client</Button>
            <Button variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
          </div>
        </form>
      )}
      {problem && <p role="alert" className="mt-3 text-body text-[var(--ink-coral)]">{problem}</p>}

      <ConfirmDialog
        open={!!target}
        title={`Delete ${target?.name ?? "this client"}?`}
        body="Meetings already collected stay, but they are no longer tagged to this client, and the tags that pointed at it are removed."
        confirmLabel="Delete client"
        busy={removing}
        onCancel={() => setRemoveId(null)}
        onConfirm={async () => {
          if (!removeId) return;
          setRemoving(true);
          await onDeleteClient(removeId);
          setRemoving(false);
          setRemoveId(null);
        }}
      />
    </Card>
  );
}
