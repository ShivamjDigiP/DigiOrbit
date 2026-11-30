"use client";

import Link from "next/link";
import { useEffect } from "react";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Skeleton } from "@/components/ui/Skeleton";
import { Tile } from "@/components/ui/Tile";
import { api, useApi } from "@/components/cxo/api";
import { ErrorBox } from "@/components/cxo/ui";
import type { DigestResponse, EmployeeWeekDigest, ManagerMondayDigest, StoredDigest } from "@/modules/digests/types";

// "Your week" and (for managers) the Monday digest. Built from facts only: every number here is a count from your own data.
export function DigestView() {
  const { data, error, reload } = useApi<DigestResponse>("/api/kudos/digest");
  if (error && !data) return <ErrorBox message={error} onRetry={reload} />;
  if (!data) return <Skeleton variant="card" />;
  if (!data.employee && !data.manager) {
    return <EmptyState variant="nothing-in-period" title="No digest yet" body="Your week is put together on Friday afternoon, and a manager's Monday digest on Monday morning. It will appear here, and you can read it any time." />;
  }
  return (
    <div className="space-y-4">
      {data.employee && <EmployeeWeek d={data.employee} />}
      {data.manager && <ManagerMonday d={data.manager} />}
      <p className="text-small text-fg-muted">Digests are shown here in the app. Email and push delivery are not set up yet.</p>
    </div>
  );
}

function useMarkRead(d: StoredDigest<EmployeeWeekDigest | ManagerMondayDigest>) {
  useEffect(() => {
    if (d.readAt) return;
    void api("/api/kudos/digest", { method: "POST", body: { id: d.id } }).catch(() => undefined);
  }, [d.id, d.readAt]);
}

function Sections({ sections }: { sections: { title: string; lines: string[] }[] }) {
  return (
    <div className="mt-4 space-y-4">
      {sections.filter((s) => s.lines.length > 0).map((s) => (
        <div key={s.title}>
          <h3 className="text-label font-medium uppercase tracking-[var(--tracking-label)] text-fg-muted">{s.title}</h3>
          <ul className="mt-1.5 list-disc space-y-1 pl-5 text-body">{s.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
        </div>
      ))}
    </div>
  );
}

function EmployeeWeek({ d }: { d: StoredDigest<EmployeeWeekDigest> }) {
  useMarkRead(d);
  const g = d.digest;
  return (
    <Card title="Your week" hint={g.periodLabel}>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <Tile label="Tasks done" value={g.facts.tasksDone} />
        <Tile label="PRs merged" value={g.facts.prsMerged} />
        <Tile label="Kudos for you" value={g.facts.kudosReceived} />
        <Tile label="Highlights confirmed" value={g.facts.highlightsConfirmed} />
        <Tile label="Wins logged" value={g.facts.winsLogged} />
      </div>
      <Sections sections={g.sections} />
      {g.kudos.length > 0 && (
        <ul className="mt-4 space-y-2">
          {g.kudos.map((k, i) => <li key={i} className="rounded-control bg-surface-2 p-3 text-body"><span className="font-medium">{k.fromName}:</span> {k.message}</li>)}
        </ul>
      )}
      {g.logWinPrompt && <p className="mt-4 text-body text-fg-muted">Some of your work does not show up in connected tools. <Link href="/recognition" className="ui-focus text-accent underline-offset-2 hover:underline">Log a win</Link> so it is on record.</p>}
    </Card>
  );
}

function ManagerMonday({ d }: { d: StoredDigest<ManagerMondayDigest> }) {
  useMarkRead(d);
  const g = d.digest;
  return (
    <Card title="Your team, Monday" hint={g.periodLabel}>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Tile label="People" value={g.facts.people} />
        <Tile label="Recognised this month" value={g.facts.recognisedThisMonth} />
        <Tile label="Reviews waiting" value={g.facts.reviewsWaiting} />
        <Tile label="Waiting over 7 days" value={g.facts.reviewsWaitingOver7Days} />
      </div>
      <Sections sections={g.sections} />
      {g.notRecognisedIn30Days.length > 0 && (
        <div className="mt-4">
          <h3 className="text-label font-medium uppercase tracking-[var(--tracking-label)] text-fg-muted">Nothing recognised in 30 days (A to Z)</h3>
          <p className="mt-1 text-small text-fg-muted">A prompt to check in. It says nothing about the person&apos;s work, which may simply not show up in tools.</p>
          <p className="mt-1.5 text-body">{g.notRecognisedIn30Days.join(", ")}</p>
        </div>
      )}
      {g.kudosMessages.length > 0 && (
        <ul className="mt-4 space-y-2">
          {g.kudosMessages.map((k, i) => <li key={i} className="rounded-control bg-surface-2 p-3 text-body"><span className="font-medium">{k.fromName} to {k.toName}:</span> {k.message}</li>)}
        </ul>
      )}
    </Card>
  );
}
