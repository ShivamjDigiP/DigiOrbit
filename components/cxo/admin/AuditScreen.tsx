"use client";

import { useState } from "react";
import type { AuditEntry } from "@/modules/audit";
import { api, useApi } from "../api";
import { Empty, ErrorBox, PageHeader, Section, TableSkeleton } from "../ui";
import { dateTime } from "./shared";

const PAGE = 100;

// Plain words for the actions the platform writes; anything else is shown as stored.
const ACTION: Record<string, string> = {
  "invite.create": "Invited someone",
  "invite.revoke": "Revoked an invite",
  "invite.accept": "Accepted an invite",
  "member.access": "Changed access",
  "member.link": "Linked a login to a person",
  "member.unlink": "Unlinked a login from a person",
  "member.join_domain": "Joined by e-mail domain",
  "org.create": "Started the org",
  "org.rename": "Renamed the org",
  "org.join_domains": "Changed join domains",
  "person.update": "Changed a person's role, manager or designation",
  "role_template.update": "Changed a role template",
  "sync.requested": "Asked for a sync",
  "job.done": "Background job finished",
  "job.retry": "Background job will retry",
  "job.failed": "Background job failed",
  "integrations.secrets_resealed": "Re-encrypted stored tokens",
};

const detailText = (d: unknown) => {
  if (d === null || d === undefined) return "";
  const s = JSON.stringify(d);
  return s.length > 160 ? `${s.slice(0, 157)}…` : s;
};

// The audit log: who changed what, and when, newest first. "System" is the app itself (background jobs).
export function AuditScreen() {
  const { data, error, reload } = useApi<{ entries: AuditEntry[] }>(`/api/cxo/audit-log?limit=${PAGE}`);
  const [older, setOlder] = useState<AuditEntry[]>([]);
  const [more, setMore] = useState<"idle" | "loading" | "end">("idle");
  const [problem, setProblem] = useState<string | null>(null);

  const header = <PageHeader title="Audit log" sub="Who changed what, and when. Nothing here can be edited or deleted." />;
  if (error && !data) return <>{header}<ErrorBox message={error} onRetry={reload} /></>;
  if (!data) return <>{header}<TableSkeleton rows={8} /></>;
  const entries = [...data.entries, ...older];
  if (!entries.length) return <>{header}<Empty title="Nothing recorded yet">Changes to members, invites, roles and org settings appear here.</Empty></>;
  const done = more === "end" || data.entries.length < PAGE;

  async function loadOlder() {
    setMore("loading");
    setProblem(null);
    try {
      const last = entries[entries.length - 1];
      const res = await api<{ entries: AuditEntry[] }>(`/api/cxo/audit-log?limit=${PAGE}&before=${last.at}&beforeId=${encodeURIComponent(last.id)}`);
      setOlder((o) => [...o, ...res.entries]);
      setMore(res.entries.length < PAGE ? "end" : "idle");
    } catch (e) {
      setProblem((e as Error).message);
      setMore("idle");
    }
  }

  return (
    <>
      {header}
      <Section title="Changes" hint={`${entries.length} shown · newest first`}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="text-left text-[10px] uppercase tracking-widest text-[var(--muted)]">
              <tr><th className="pb-2 font-normal">When</th><th className="pb-2 font-normal">Who</th><th className="pb-2 font-normal">What</th><th className="pb-2 font-normal">Details</th></tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id} className="border-t border-[var(--glass-border)] align-top">
                  <td className="whitespace-nowrap py-2.5 pr-3 text-[var(--muted)]">{dateTime(e.at)}</td>
                  <td className="py-2.5 pr-3">{e.actorName ?? (e.actorUserId ? "A removed login" : "System")}</td>
                  <td className="py-2.5 pr-3">{ACTION[e.action] ?? e.action}<span className="block text-[11px] text-[var(--muted)]">{e.action}{e.subjectKind ? ` · ${e.subjectKind}` : ""}</span></td>
                  <td className="max-w-[360px] break-words py-2.5 font-mono text-[11px] text-[var(--muted)]" title={e.detail ? JSON.stringify(e.detail) : undefined}>{detailText(e.detail)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {problem && <div className="mt-3"><ErrorBox message={problem} /></div>}
        <div className="mt-3 flex justify-end">
          {done ? <span className="text-xs text-[var(--muted)]">That is everything on record.</span> : <button onClick={loadOlder} disabled={more === "loading"} className="chip">{more === "loading" ? "Loading…" : "Show older"}</button>}
        </div>
      </Section>
    </>
  );
}
