"use client";

import { Banner } from "@/components/ui/Banner";
import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/shell";
import { Skeleton } from "@/components/ui/Skeleton";
import { Table, type Column } from "@/components/ui/Table";
import { useApi } from "@/components/cxo/api";
import { ErrorBox } from "@/components/cxo/ui";
import { fmt } from "@/components/ui/format";
import { capRatio, JOB_LABEL, monthText, moneyText, type AiUsage } from "./aiUsage";

type Row = AiUsage["runsByJob"][number];

// A money amount is text, so it does not go through Tile (which formats counts).
const Stat = ({ label, text }: { label: string; text: string }) => (
  <dl className="min-w-0 rounded-control bg-surface-2 p-4">
    <dt className="text-label font-medium uppercase tracking-[var(--tracking-label)] text-fg-muted">{label}</dt>
    <dd className="mt-1 text-stat font-light tabular-nums text-fg">{text}</dd>
  </dl>
);

// Admin: what AI has cost this month against the cap. Spend is a budget for the whole org, never a number about a person.
export function AiUsageScreen() {
  const { data, error, reload } = useApi<AiUsage>("/api/ai/usage");
  const header = <PageHeader title="AI usage" sub="What AI has cost this month, against the monthly cap." />;
  if (error && !data) return <>{header}<ErrorBox message={error} onRetry={reload} /></>;
  if (!data) return <>{header}<Skeleton variant="card" /></>;

  const ratio = capRatio(data);
  const notes = [
    ...(data.capReached ? [{ key: "cap", tone: "attention" as const, text: "The monthly cap is reached. AI is paused until next month, and drafts use the plain rule-based text instead. Nothing is lost." }] : []),
    ...(!data.provider ? [{ key: "provider", tone: "info" as const, text: "No AI provider is set up on the server, so drafts use the plain rule-based text." }] : []),
  ];
  const columns: Column<Row>[] = [
    { key: "job", header: "What it was used for", mobile: "title", sortValue: (r) => JOB_LABEL[r.job] ?? r.job, cell: (r) => <span className="font-medium">{JOB_LABEL[r.job] ?? r.job}</span> },
    { key: "runs", header: "Runs", numeric: true, cell: (r) => fmt(r.runs) },
    { key: "used", header: "Used", numeric: true, cell: (r) => fmt(r.used) },
    { key: "ungrounded", header: "Not used: numbers did not match", numeric: true, hideBelow: "md", cell: (r) => fmt(r.ungrounded) },
    { key: "failed", header: "Failed", numeric: true, hideBelow: "sm", cell: (r) => fmt(r.failed) },
    { key: "refused", header: "Skipped", numeric: true, hideBelow: "sm", cell: (r) => fmt(r.refused) },
    { key: "cost", header: "Cost", numeric: true, cell: (r) => moneyText(r.costUsd) },
  ];

  return (
    <>
      {header}
      <div className="space-y-4">
        <Banner items={notes} />
        <Card title={monthText(data.month)} hint={data.provider ? `Provider: ${data.provider.id}, ${data.provider.model}` : "No provider"}>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Stat label="Spent" text={moneyText(data.spentUsd)} />
            <Stat label="Monthly cap" text={moneyText(data.capUsd)} />
            <Stat label="Left this month" text={moneyText(data.remainingUsd)} />
          </div>
          <div className="mt-4" role="img" aria-label={`Spent ${moneyText(data.spentUsd)} of the ${moneyText(data.capUsd)} cap`}>
            <div className="h-2 overflow-hidden rounded-full bg-[var(--viz-track)]"><div className="h-full rounded-full" style={{ width: `${Math.round(ratio * 100)}%`, background: data.capReached ? "var(--amber)" : "var(--accent-fill)" }} /></div>
          </div>
          <p className="mt-3 text-small text-fg-muted">The cap is set on the server (AI_MONTHLY_CAP_USD). When it is reached no AI call is made. AI only suggests wording from facts already in DigiOrbit; a reply with a number that is not in those facts is thrown away, and nothing is shown to anyone until a person confirms it. Prompts and replies are never stored.</p>
        </Card>
        <Card title="By use" padding="none">
          <Table caption="AI runs this month by use" columns={columns} rows={data.runsByJob} rowKey={(r) => r.job} minWidth={560} empty={<p className="px-5 pb-5 text-body text-fg-muted">No AI runs this month.</p>} />
        </Card>
      </div>
    </>
  );
}
