"use client";

import Link from "next/link";
import { useState } from "react";
import { Avatar } from "@/components/ui/Avatar";
import { fmt } from "@/components/ui/format";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Pill } from "@/components/ui/Pill";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { PageHeader, useMe } from "@/components/ui/shell";
import { Skeleton } from "@/components/ui/Skeleton";
import { Table, type Column } from "@/components/ui/Table";
import { Tile } from "@/components/ui/Tile";
import { api, useApi } from "@/components/cxo/api";
import { ErrorBox, inputCls } from "@/components/cxo/ui";
import { downloadFile } from "@/components/kudos/download";
import { dayText } from "@/components/kudos/logic";
import { byName } from "@/components/ui/people";
import type { CoveragePerson, CoverageResponse, ReviewerRow, ReviewersResponse, StaleResponse } from "@/modules/kudos/types";
import { appraisalUrl, canSeeHr, inWindow, lastText, validRange, WINDOW_OPTIONS, type Window } from "./logic";

// HR: who has been recognised and who has not (and why that may be), reviews that are waiting too long, how reviews are spread
// across reviewers, and the appraisal export. For HR, leadership and org admins only. Nothing here scores or ranks anyone.
export function HrScreen() {
  const { me, error } = useMe();
  const header = <PageHeader title="HR" sub="Recognition coverage, reviews that are waiting, and the appraisal export." />;
  if (error) return <>{header}<ErrorBox message={error} /></>;
  if (!me) return <>{header}<Skeleton variant="table" rows={4} /></>;
  if (!canSeeHr(me.access)) {
    return (
      <>
        {header}
        <EmptyState variant="no-access" title="This page is for HR" body="These views are for HR, leadership and org admins. Your own recognition is on your page, and you can give kudos from the Kudos page." action={me.personId ? { label: "Go to my page", href: `/people/${me.personId}` } : null} />
      </>
    );
  }
  return (
    <>
      {header}
      <div className="space-y-4">
        <Coverage />
        {/* waiting highlights and reviewer counts are the HR audit: HR only (leadership and admins see coverage and the export) */}
        {me.access.includes("hr") && (
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <Stale />
            <Reviewers />
          </div>
        )}
        <Appraisal />
      </div>
    </>
  );
}

function Coverage() {
  const { data, error, reload } = useApi<CoverageResponse>("/api/hr/coverage");
  const [w, setW] = useState<Window>("all");
  if (error && !data) return <ErrorBox message={error} onRetry={reload} />;
  if (!data) return <Skeleton variant="table" rows={6} />;

  const rows = inWindow(data.people, w);
  const columns: Column<CoveragePerson>[] = [
    { key: "name", header: "Person", mobile: "title", sortValue: (p) => p.name, cell: (p) => <span className="flex min-w-0 items-center gap-2.5"><Avatar name={p.name} id={p.personId} size={28} /><span className="truncate font-medium">{p.name}</span></span> },
    { key: "role", header: "Role", hideBelow: "md", mobile: "subtitle", sortValue: (p) => p.role ?? "", cell: (p) => p.role ?? "–" },
    { key: "last", header: "Last recognised", cell: (p) => <span className="text-fg-muted">{lastText(p, dayText)}</span> },
    { key: "why", header: "Why there may be nothing", hideBelow: "lg", cell: (p) => (p.reason ? <span className="text-fg-muted">{p.reason.text}</span> : p.nothingIn ? <Pill>Nothing in {p.nothingIn} days</Pill> : "–") },
  ];

  return (
    <>
      {!data.recognitionAvailable && <p className="mb-3 text-small text-fg-muted">Highlights and wins are not set up yet, so this list shows kudos and nominations only.</p>}
      <Card
        title="Coverage"
        hint={`${data.summary.activePeople} active people, A to Z`}
        actions={<SegmentedControl label="Show" options={WINDOW_OPTIONS} value={String(w) as "all" | "30" | "60" | "90"} onChange={(v) => setW(v === "all" ? "all" : (Number(v) as Window))} />}
      >
        <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Tile label="Active people" value={data.summary.activePeople} />
          <Tile label="Nothing in 30 days" value={data.summary.nothingIn30} />
          <Tile label="Nothing in 60 days" value={data.summary.nothingIn60} />
          <Tile label="Nothing in 90 days" value={data.summary.nothingIn90} />
        </div>
        <p className="mb-3 text-small text-fg-muted">&ldquo;Nothing recognised&rdquo; says what is on record, not how someone works. Some jobs leave little trace in tools, so the reason is shown where it is known.</p>
        <div className="-mx-4 sm:-mx-5">
          <Table
            caption="Recognition coverage, every active person A to Z"
            rowsArePeople
            columns={columns}
            rows={rows}
            rowKey={(p) => p.personId}
            empty={<div className="px-5 py-6"><EmptyState variant="no-matches" title={w === "all" ? "No active people" : `Everyone was recognised in the last ${w} days`} body={w === "all" ? "People appear once they are added to the org." : "Nobody matches this filter."} /></div>}
          />
        </div>
      </Card>
    </>
  );
}

function Stale() {
  const { data, error, reload } = useApi<StaleResponse>("/api/hr/stale");
  if (error && !data) return <ErrorBox message={error} onRetry={reload} />;
  if (!data) return <Skeleton variant="card" />;
  return (
    <Card title="Waiting reviews" hint={`${data.thresholdDays} days or more`}>
      <p className="mb-3 text-small text-fg-muted">AI-drafted highlights stay private until a manager confirms them. These have been waiting a long time, oldest first. HR can see them but cannot decide them.</p>
      {data.items.length === 0 ? (
        <p className="text-body text-fg-muted">{data.recognitionAvailable ? "No highlight has been waiting this long." : "Highlights are not set up yet."}</p>
      ) : (
        <ul className="divide-y divide-[var(--border)]">
          {data.items.map((i) => (
            <li key={i.highlightId} className="py-3 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{i.personName}</span>
                <Pill tone="attention">{i.ageDays} days waiting</Pill>
              </div>
              <p className="mt-0.5 text-small text-fg-muted">Reviewer: {i.reviewerName ?? "not assigned"}{i.escalatedAt ? ` · passed up ${dayText(i.escalatedAt)}` : ""}</p>
              {i.text && <p className="mt-1 line-clamp-2 text-body">{i.text}</p>}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-small"><Link href="/recognition" className="ui-focus text-accent underline-offset-2 hover:underline">Open the review queue</Link></p>
    </Card>
  );
}

function Reviewers() {
  const { data, error, reload } = useApi<ReviewersResponse>("/api/hr/reviewers");
  if (error && !data) return <ErrorBox message={error} onRetry={reload} />;
  if (!data) return <Skeleton variant="card" />;
  const rows = [...data.reviewers].sort((a, b) => byName(a.name, b.name));
  const columns: Column<ReviewerRow>[] = [
    { key: "name", header: "Reviewer", mobile: "title", sortValue: (r) => r.name, cell: (r) => <span className="font-medium">{r.name}</span> },
    { key: "pending", header: "Waiting", numeric: true, cell: (r) => fmt(r.pending) },
    { key: "confirmed", header: "Confirmed", numeric: true, cell: (r) => fmt(r.confirmed) },
    { key: "dismissed", header: "Dismissed", numeric: true, cell: (r) => fmt(r.dismissed) },
    { key: "snoozed", header: "Snoozed", numeric: true, hideBelow: "sm", cell: (r) => fmt(r.snoozed) },
  ];
  return (
    <Card title="Reviewer spread" hint="A to Z" padding="none">
      <p className="px-4 pb-3 text-small text-fg-muted sm:px-5">How many highlights each reviewer has, so a long queue can be shared out. It says nothing about how well anyone reviews.</p>
      <Table
        caption="Highlights by reviewer, A to Z"
        rowsArePeople
        columns={columns}
        rows={rows}
        rowKey={(r) => r.personId}
        minWidth={420}
        empty={<p className="px-5 pb-5 text-body text-fg-muted">{data.recognitionAvailable ? "No highlights have been assigned to a reviewer yet." : "Highlights are not set up yet."}</p>}
      />
    </Card>
  );
}

function Appraisal() {
  const people = useApi<{ people: { id: string; name: string; active: boolean }[] }>("/api/cxo/people");
  const [person, setPerson] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState<"csv" | "json" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [counts, setCounts] = useState<string | null>(null);

  const list = (people.data?.people ?? []).filter((p) => p.active).sort((a, b) => byName(a.name, b.name));
  const rangeOk = validRange(from, to);

  async function go(format: "csv" | "json") {
    if (!person) return setProblem("Pick a person first.");
    if (!rangeOk) return setProblem("The start date is after the end date.");
    setBusy(format);
    setProblem(null);
    try {
      if (format === "json") {
        // a quick look at what is in the file before it is saved
        const a = await api<{ highlights: unknown[]; wins: unknown[]; kudosReceived: unknown[]; nominations: unknown[] }>(appraisalUrl(person, from, to, "json"));
        setCounts(`${a.highlights.length} confirmed highlights, ${a.wins.length} wins, ${a.kudosReceived.length} kudos received, ${a.nominations.length} nominations.`);
        const blob = new Blob([JSON.stringify(a, null, 2)], { type: "application/json" });
        const href = URL.createObjectURL(blob);
        const el = document.createElement("a");
        el.href = href;
        el.download = "recognition-record.json";
        document.body.appendChild(el);
        el.click();
        el.remove();
        setTimeout(() => URL.revokeObjectURL(href), 1000);
      } else {
        setCounts(null);
        await downloadFile(appraisalUrl(person, from, to, "csv"), "recognition-record.csv");
      }
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card title="Appraisal export" hint="Confirmed highlights, wins, kudos received and nominations">
      <p className="mb-4 text-small text-fg-muted">A record of what was recognised in a date range, for an appraisal conversation. Highlights that are still waiting or were dismissed are never included. Leave the dates empty for everything on record.</p>
      {problem && <div className="mb-3"><ErrorBox message={problem} /></div>}
      {people.error && !people.data && <div className="mb-3"><ErrorBox message={people.error} onRetry={people.reload} /></div>}
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block text-small text-fg-muted">
          Person
          <select value={person} onChange={(e) => setPerson(e.target.value)} className={`${inputCls} mt-1`}>
            <option value="">{people.data ? "Pick a person (A to Z)" : "Loading people"}</option>
            {list.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label className="block text-small text-fg-muted">
          From
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={`${inputCls} mt-1`} />
        </label>
        <label className="block text-small text-fg-muted">
          To
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={`${inputCls} mt-1`} />
        </label>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant="primary" loading={busy === "csv"} disabled={!person || !rangeOk || busy !== null} onClick={() => go("csv")}>Download CSV</Button>
        <Button variant="secondary" loading={busy === "json"} disabled={!person || !rangeOk || busy !== null} onClick={() => go("json")}>Download JSON</Button>
      </div>
      {counts && <p role="status" className="mt-3 text-small text-fg-muted">Saved: {counts}</p>}
    </Card>
  );
}
