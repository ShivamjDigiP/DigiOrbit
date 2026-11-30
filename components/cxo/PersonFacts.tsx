"use client";

import Link from "next/link";
import type { PersonFacts, Fact } from "@/modules/signals/facts";
import { ago, Card, ErrorBox, fmt, HowCounted, Icon, Skeleton, useMe } from "@/components/ui";
import { useApi } from "./api";

// The role template's facts for one person: plain counts of real work, each with its evidence, how it was counted and
// what was left out. A fact whose source is not connected or synced yet says so; it is never shown as 0.
// This block reads the same data for the person and for their manager.

export const factValueText = (f: Pick<Fact, "value">) => (f.value === null ? "Not collected yet" : fmt(f.value));

export const syncedText = (syncedAt: number | null, now = Date.now()) => (syncedAt === null ? "not synced yet" : `synced ${ago(syncedAt, now)}`);

export function howCountedOf(f: Fact) {
  return {
    counts: f.howCounted,
    leavesOut: f.exclusions.length ? f.exclusions.map((e) => `${fmt(e.count)} ${e.label}`).join("; ") : "Nothing is left out.",
    source: f.value === null ? "Not collected yet: the source is not connected or has not synced." : `${f.syncedAt === null ? "Logged in DigiOrbit" : `Connected tool, ${syncedText(f.syncedAt)}`}.`,
  };
}

function FactCard({ f, now }: { f: Fact; now: number }) {
  const missing = f.value === null;
  return (
    <div className="flex min-w-0 flex-col rounded-card border border-line bg-surface-1 p-4 shadow-card">
      <div className="flex items-center justify-between gap-2">
        <h3 className="truncate text-label font-medium uppercase tracking-[var(--tracking-label)] text-fg-muted">{f.label}</h3>
        <HowCounted metric={f.label.toLowerCase()} text={howCountedOf(f)} />
      </div>
      <p className={`mt-2 tabular-nums ${missing ? "text-body text-fg-muted" : "text-stat font-light text-fg"}`} data-fact={f.key}>
        {factValueText(f)}
        {!missing && <span className="ml-1.5 text-small text-fg-muted">{f.unit}</span>}
      </p>
      {f.exclusions.length > 0 && (
        <ul className="mt-1 space-y-0.5 text-small text-fg-muted">
          {f.exclusions.map((e) => (
            <li key={e.label}>{fmt(e.count)} {e.label} left out</li>
          ))}
        </ul>
      )}
      {f.evidence.length > 0 && (
        <details className="mt-3 text-small">
          <summary className="ui-focus cursor-pointer select-none text-accent underline-offset-2 hover:underline">Show what is behind it ({f.evidence.length})</summary>
          <ul className="mt-2 space-y-1">
            {f.evidence.map((e) => (
              <li key={e.url} className="min-w-0">
                <a href={e.url} target="_blank" rel="noreferrer" className="ui-focus inline-flex max-w-full items-center gap-1 hover:underline">
                  <span className="truncate">{e.label}</span>
                  <Icon name="external" size={12} className="text-fg-subtle" />
                </a>
              </li>
            ))}
          </ul>
        </details>
      )}
      <p className="mt-auto pt-3 text-label text-fg-subtle">{missing ? "Not collected yet" : syncedText(f.syncedAt, now)}</p>
    </div>
  );
}

export function PersonFactsView({ facts, mine = false, now }: { facts: PersonFacts; mine?: boolean; now: number }) {
  return (
    <div className="space-y-4">
      {facts.logYourWinsHint && (
        <Card surface="glass" title="Log your wins">
          <p className="text-body text-fg-muted">
            The connected tools show only part of this role&apos;s work. Logged wins, with a link as evidence, and kudos from colleagues fill in the rest.
            {mine && <> <Link href="/recognition" className="ui-focus text-accent underline-offset-2 hover:underline">Log a win</Link></>}
          </p>
        </Card>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {facts.facts.map((f) => (
          <FactCard key={f.key} f={f} now={now} />
        ))}
      </div>
      <p className="text-label text-fg-subtle">Plain counts of real work with links to what is behind them. {syncedText(facts.syncedAt, now) === "not synced yet" ? "Nothing synced yet." : `Latest ${syncedText(facts.syncedAt, now)}.`}</p>
    </div>
  );
}

export function PersonFactsBlock({ personId, query, now }: { personId: string; query: string; now: number }) {
  const { data, error, reload } = useApi<PersonFacts>(`/api/cxo/people/${personId}/facts?${query}`);
  const { me } = useMe();
  if (error && !data) return <ErrorBox message={error} onRetry={reload} />;
  if (!data) return <Skeleton variant="card" />;
  return (
    <Card title="What the tools show" hint={data.roleLabel ?? "No role set"}>
      <PersonFactsView facts={data} mine={me?.personId === personId} now={now} />
    </Card>
  );
}
