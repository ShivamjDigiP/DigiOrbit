"use client";

import { Card } from "@/components/ui/Card";
import { Pill } from "@/components/ui/Pill";
import { api } from "@/components/cxo/api";
import { useEffect, useState } from "react";
import type { NominatedByResponse } from "@/modules/kudos/types";
import { dayText, KIND_LABEL, OUTCOME_LABEL, safeHref } from "./logic";

// "Nominated by" for one person: every nomination is kept whatever the outcome. Shows nothing when there are none or when
// the viewer may not see them (the server answers with an empty list or an error, and this stays quiet).
export function NominatedBy({ personId }: { personId: string }) {
  const [data, setData] = useState<NominatedByResponse | null>(null);
  useEffect(() => {
    let live = true;
    api<NominatedByResponse>(`/api/kudos/nominated/${encodeURIComponent(personId)}`)
      .then((d) => live && setData(d))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [personId]);
  if (!data || data.entries.length === 0) return null;
  return (
    <Card title="Nominated by">
      <ul className="space-y-3">
        {data.entries.map((e) => (
          <li key={e.nominationId} className="rounded-control bg-surface-2 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{e.nominatedByName}</span>
              <span className="text-small text-fg-muted">for {KIND_LABEL[e.cycleKind]}: {e.cycleTitle}{e.periodLabel ? `, ${e.periodLabel}` : ""}</span>
              {e.outcome && <Pill tone={e.outcome === "selected" ? "ok" : "neutral"}>{OUTCOME_LABEL[e.outcome]}</Pill>}
            </div>
            <p className="mt-1 whitespace-pre-wrap break-words text-body">{e.citation}</p>
            <p className="mt-1 flex flex-wrap gap-3 text-small text-fg-muted">
              {e.decidedAt && <span>Announced {dayText(e.decidedAt)}</span>}
              {e.evidenceUrls.map((u) => {
                const href = safeHref(u);
                return href ? <a key={u} href={href} target="_blank" rel="noreferrer noopener" className="ui-focus text-accent underline-offset-2 hover:underline">Link to the work</a> : null;
              })}
            </p>
            {e.outcomeNote && <p className="mt-1 text-small text-fg-muted">{e.outcomeNote}</p>}
          </li>
        ))}
      </ul>
    </Card>
  );
}
