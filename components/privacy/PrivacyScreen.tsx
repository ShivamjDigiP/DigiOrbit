"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Pill } from "@/components/ui/Pill";
import { PageHeader } from "@/components/ui/shell";
import { Skeleton } from "@/components/ui/Skeleton";
import { useApi } from "@/components/cxo/api";
import { ErrorBox } from "@/components/cxo/ui";
import { downloadFile } from "@/components/kudos/download";
import type { whatWeCollect } from "@/modules/privacy";
import type { ConnectorItem } from "@/modules/connectors/service";
import type { CalendarSettings } from "@/modules/calendar/store";
import { healthLabel, healthTone } from "@/components/connections/logic";

type Collect = ReturnType<typeof whatWeCollect>;

// What DigiOrbit collects, in plain words, and a button to download everything stored about you.
export function PrivacyScreen() {
  const { data, error, reload } = useApi<Collect>("/api/cxo/me/data?view=collect");
  const conns = useApi<{ items: ConnectorItem[] }>("/api/connectors");
  const cal = useApi<CalendarSettings>("/api/calendar/settings");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function download() {
    setBusy(true);
    setProblem(null);
    try {
      await downloadFile("/api/cxo/me/data", "my-digiorbit-data.json");
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="Privacy" sub="What DigiOrbit collects about work, what it never collects, and your own copy of your data." />
      <div className="space-y-4">
        <Card title="Download my data" hint="JSON file">
          <p className="max-w-2xl text-body text-fg-muted">A file with everything stored about you: your profile, the tool accounts linked to you, your work counts for 7, 30, 90 and 365 days and for all time, and the wins and kudos you have written or received. It never includes anyone else&apos;s data.</p>
          {problem && <div className="mt-3"><ErrorBox message={problem} /></div>}
          <div className="mt-4"><Button variant="primary" icon="arrow-right" loading={busy} onClick={download}>Download my data</Button></div>
        </Card>

        {error && !data && <ErrorBox message={error} onRetry={reload} />}
        {!data && !error && <Skeleton variant="card" />}
        {data && (
          <>
            <Card title="What we collect from your tools">
              <ul className="grid gap-4 md:grid-cols-3">
                {data.sources.map((s) => (
                  <li key={s.provider} className="min-w-0 rounded-control bg-surface-2 p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-lead font-medium">{s.source}</h3>
                      <Pill tone={s.connected ? "ok" : "neutral"}>{s.connected ? "Connected" : "Not connected"}</Pill>
                    </div>
                    <p className="mt-3 text-label font-medium uppercase tracking-[var(--tracking-label)] text-fg-muted">We store</p>
                    <ul className="mt-1 list-disc space-y-1 pl-5 text-body">{s.stores.map((t) => <li key={t}>{t}</li>)}</ul>
                    <p className="mt-3 text-label font-medium uppercase tracking-[var(--tracking-label)] text-fg-muted">We do not store</p>
                    <ul className="mt-1 list-disc space-y-1 pl-5 text-body text-fg-muted">{s.neverStores.map((t) => <li key={t}>{t}</li>)}</ul>
                  </li>
                ))}
              </ul>
            </Card>

            {conns.data && conns.data.items.length > 0 && (
              <Card title="Calendars and other connected apps" hint={<Link href="/connections" className="ui-focus text-accent underline-offset-2 hover:underline">Manage connections</Link>}>
                {cal.data && (
                  <p className="mb-4 max-w-2xl text-body" data-titles={cal.data.storeTitles ? "on" : "off"}>
                    {cal.data.storeTitles
                      ? "Your org has turned on storing meeting titles. Titles of meetings synced from your calendar are kept with the meeting. An org admin can turn this off, which deletes them."
                      : "Meeting titles are not stored. Only the time, length, number of people, company domains and client tag of a meeting are kept."}
                  </p>
                )}
                <ul className="grid gap-4 md:grid-cols-2">
                  {conns.data.items.map((c) => (
                    <li key={c.id} className="min-w-0 rounded-control bg-surface-2 p-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-lead font-medium">{c.label}</h3>
                        <Pill tone={healthTone(c.health.state)}>{healthLabel(c.health.state)}</Pill>
                      </div>
                      <p className="mt-3 text-label font-medium uppercase tracking-[var(--tracking-label)] text-fg-muted">We store</p>
                      <ul className="mt-1 list-disc space-y-1 pl-5 text-body">{c.stores.map((t) => <li key={t}>{t}</li>)}</ul>
                      <p className="mt-3 text-label font-medium uppercase tracking-[var(--tracking-label)] text-fg-muted">We do not store</p>
                      <ul className="mt-1 list-disc space-y-1 pl-5 text-body text-fg-muted">{c.neverStores.map((t) => <li key={t}>{t}</li>)}</ul>
                    </li>
                  ))}
                </ul>
              </Card>
            )}

            <Card title="What you add in DigiOrbit">
              <ul className="grid gap-3 md:grid-cols-3">
                {data.inDigiOrbit.map((x) => (
                  <li key={x.what} className="rounded-control bg-surface-2 p-4">
                    <h3 className="font-medium">{x.what}</h3>
                    <ul className="mt-1 list-disc space-y-1 pl-5 text-body text-fg-muted">{x.stores.map((t) => <li key={t}>{t}</li>)}</ul>
                  </li>
                ))}
              </ul>
            </Card>

            <Card title="What we never collect">
              <ul className="list-disc space-y-1 pl-5 text-body">{data.never.map((t) => <li key={t}>{t}</li>)}</ul>
            </Card>
          </>
        )}
      </div>
    </>
  );
}
