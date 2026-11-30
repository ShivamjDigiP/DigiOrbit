"use client";

import { useCallback, useEffect, useState } from "react";
import { Card } from "@/components/ui/Card";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { Tile } from "@/components/ui/Tile";
import { PageHeader } from "@/components/ui/shell";
import { api, useApi } from "@/components/cxo/api";
import { ErrorBox } from "@/components/cxo/ui";
import { VALUE_TAG_SUGGESTIONS, type KudosFeedResponse, type KudosYou } from "@/modules/kudos/types";
import { DigestView } from "./DigestView";
import { GiveKudos } from "./GiveKudos";
import { KudosFeed } from "./KudosFeed";
import type { Recipient } from "./logic";

// Kudos: give some, read the feed, and read your weekly digest.
export function KudosScreen() {
  const [tab, setTab] = useState<"kudos" | "week">("kudos");
  const [version, setVersion] = useState(0);
  const [head, setHead] = useState<{ you: KudosYou | null; canModerate: boolean; valueTags: readonly string[] } | null>(null);
  const [headError, setHeadError] = useState<string | null>(null);
  const people = useApi<{ people: Recipient[] }>("/api/kudos/recipients");

  // allowance, received count and who may moderate come with the feed response (limit 1 keeps it small)
  const loadHead = useCallback(async () => {
    try {
      const r = await api<KudosFeedResponse>("/api/kudos/feed?scope=all&limit=1");
      setHead({ you: r.you, canModerate: r.canModerate, valueTags: r.valueTags });
      setHeadError(null);
    } catch (e) {
      setHeadError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial load, and again after a send
    void loadHead();
  }, [loadHead, version]);

  const bump = () => setVersion((v) => v + 1);

  return (
    <>
      <PageHeader title="Kudos" sub="Thank a colleague for something specific. Short, honest and real." right={<SegmentedControl label="View" options={[{ value: "kudos", label: "Kudos" }, { value: "week", label: "Your week" }]} value={tab} onChange={setTab} />} />
      {tab === "week" ? (
        <DigestView />
      ) : (
        <div className="space-y-4">
          {headError && !head && <ErrorBox message={headError} onRetry={() => void loadHead()} />}
          {head?.you && (
            <Card title="Your kudos">
              <div className="grid grid-cols-2 gap-3 sm:max-w-md">
                <Tile label="Left this week" value={head.you.remainingThisWeek} sub={`of ${head.you.weeklyLimit} in any 7 days`} />
                <Tile label="Received" value={head.you.received} sub="kudos for you" />
              </div>
            </Card>
          )}
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            {head && people.data ? (
              <GiveKudos you={head.you} people={people.data.people} valueTags={head.valueTags.length ? head.valueTags : VALUE_TAG_SUGGESTIONS} onSent={bump} />
            ) : people.error ? (
              <ErrorBox message={people.error} onRetry={people.reload} />
            ) : (
              <Card title="Give kudos"><p className="text-small text-fg-muted">Loading the people list.</p></Card>
            )}
            <KudosFeed canModerate={head?.canModerate ?? false} version={version} onChanged={bump} />
          </div>
        </div>
      )}
    </>
  );
}
