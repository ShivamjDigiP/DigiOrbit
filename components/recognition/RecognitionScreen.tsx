"use client";

import { useCallback, useMemo, useState } from "react";
import type { QueueResponse, ReviewAction, ReviewResponse, WinsResponse } from "@/modules/recognition/types";
import { Card, EmptyState, ErrorBox, PageHeader, Skeleton, useMe } from "@/components/ui";
import { api, useApi } from "@/components/cxo/api";
import { HighlightCard } from "./HighlightCard";
import { MyWins, WinFormCard, WinsToAcknowledge } from "./Wins";

// /recognition: reviewers decide the highlights waiting for them; everyone logs and follows their own wins; managers
// acknowledge their team's wins. Nothing here compares people or scores anyone.
export function RecognitionScreen() {
  const { me, seesTeam } = useMe();
  const queue = useApi<QueueResponse>("/api/recognition/queue");
  const mine = useApi<WinsResponse>(me?.personId ? "/api/recognition/wins" : null);
  const toAck = useApi<WinsResponse>(seesTeam ? "/api/recognition/wins?toAcknowledge=1" : null);
  const people = useApi<{ people: { id: string; name: string }[] }>(seesTeam ? "/api/cxo/people" : null);
  const names = useMemo(() => new Map((people.data?.people ?? []).map((p) => [p.id, p.name])), [people.data]);
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const reloadQueue = queue.reload;

  const act = useCallback(
    async (id: string, a: ReviewAction) => {
      setBusy(id);
      setErrors((e) => ({ ...e, [id]: "" }));
      try {
        await api<ReviewResponse>(`/api/recognition/highlights/${id}`, { method: "POST", body: a });
        await reloadQueue();
        return true;
      } catch (e) {
        setErrors((x) => ({ ...x, [id]: (e as Error).message }));
        return false;
      } finally {
        setBusy(null);
      }
    },
    [reloadQueue],
  );

  const header = <PageHeader title="Recognition" sub="Highlights for you to review, and wins you log yourself." />;
  if (queue.error && !queue.data) return <>{header}<ErrorBox message={queue.error} onRetry={queue.reload} /></>;
  if (!queue.data) return <>{header}<Skeleton variant="card" /></>;

  const items = queue.data.items;
  const waiting = toAck.data?.wins ?? [];
  return (
    <>
      {header}
      <div className="space-y-6">
        {items.length > 0 && (
          <Card title="Highlights waiting for you" hint={`${items.length} to decide`}>
            <p className="mb-4 text-body text-fg-muted">DigiOrbit spotted these from real work. Nothing is published until you confirm it, and you can change the wording first.</p>
            <div className="space-y-4">
              {items.map((h) => (
                <HighlightCard key={h.id} h={h} onAct={act} busy={busy === h.id} error={errors[h.id]} />
              ))}
            </div>
          </Card>
        )}
        {queue.data.reviewerPersonId && items.length === 0 && <p className="text-body text-fg-muted" role="status">No highlights waiting for you.</p>}
        {waiting.length > 0 && <WinsToAcknowledge wins={waiting} names={names} onChanged={() => void toAck.reload()} />}
        {me?.personId ? (
          <div className="grid items-start gap-6 lg:grid-cols-2">
            <WinFormCard onLogged={() => void mine.reload()} />
            {mine.error && !mine.data ? <ErrorBox message={mine.error} onRetry={mine.reload} /> : <MyWins wins={mine.data?.wins ?? []} onChanged={() => void mine.reload()} />}
          </div>
        ) : (
          me && <EmptyState variant="not-linked" title="Your login is not linked to a person yet" body="Ask your admin to link your account, then you can log wins here." />
        )}
      </div>
    </>
  );
}
