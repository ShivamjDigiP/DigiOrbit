"use client";

import { Card, dateText, ErrorBox, Icon, Pill, Skeleton } from "@/components/ui";
import { useApi } from "@/components/cxo/api";
import type { PersonRecognitionResponse } from "@/modules/recognition/types";
import { EvidenceLinks } from "./Wins";

// Confirmed highlights and wins on a person's page. The same for the person and for their manager: an unconfirmed
// or dismissed highlight never comes back from this endpoint.
export function PersonRecognition({ personId }: { personId: string }) {
  const { data, error, reload } = useApi<PersonRecognitionResponse>(`/api/recognition/person/${personId}`);
  if (error && !data) return <ErrorBox message={error} onRetry={reload} />;
  if (!data) return <Skeleton variant="card" />;
  const { highlights, wins } = data;
  return (
    <Card title="Recognition" hint="Confirmed by a manager, and wins logged with evidence">
      {highlights.length === 0 && wins.length === 0 ? (
        <p className="text-body text-fg-muted">Nothing confirmed or logged yet.</p>
      ) : (
        <div className="space-y-5">
          {highlights.length > 0 && (
            <div>
              <h3 className="mb-2 text-label font-medium uppercase tracking-[var(--tracking-label)] text-fg-muted">Highlights</h3>
              <ul className="space-y-4">
                {highlights.map((h) => (
                  <li key={h.id} data-highlight={h.id}>
                    <div className="flex flex-wrap items-center gap-2">
                      <Pill>{h.ruleLabel}</Pill>
                      <span className="text-small text-fg-muted">Confirmed {dateText(h.confirmedAt)}{h.confirmedBy ? ` by ${h.confirmedBy.name}` : ""}</span>
                    </div>
                    <p className="mt-1 text-body text-fg">{h.text}</p>
                    {h.evidence.items.length > 0 && (
                      <ul className="mt-1 space-y-0.5 text-small">
                        {h.evidence.items.map((e) => (
                          <li key={e.url} className="min-w-0">
                            <a href={e.url} target="_blank" rel="noreferrer" className="ui-focus inline-flex max-w-full items-center gap-1 text-accent hover:underline">
                              <span className="truncate">{e.label}</span>
                              <Icon name="external" size={12} />
                            </a>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {wins.length > 0 && (
            <div>
              <h3 className="mb-2 text-label font-medium uppercase tracking-[var(--tracking-label)] text-fg-muted">Wins</h3>
              <ul className="space-y-4">
                {wins.map((w) => (
                  <li key={w.id}>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-body font-medium text-fg">{w.title}</span>
                      {w.status === "acknowledged" && <Pill tone="ok">Acknowledged</Pill>}
                      <span className="ml-auto text-small text-fg-muted">{dateText(Date.parse(`${w.occurredOn}T00:00:00Z`))}</span>
                    </div>
                    {w.description && <p className="mt-1 text-body text-fg-muted">{w.description}</p>}
                    <EvidenceLinks win={w} />
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
