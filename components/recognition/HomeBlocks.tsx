"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { Icon, plural, useMe } from "@/components/ui";
import { useApi } from "@/components/cxo/api";
import type { QueueResponse, WinsResponse } from "@/modules/recognition/types";

export const waitingText = (highlights: number, wins: number): string[] => [
  ...(highlights > 0 ? [`${highlights} ${highlights === 1 ? "highlight" : "highlights"} waiting for you`] : []),
  ...(wins > 0 ? [`${plural(wins, "win")} to acknowledge`] : []),
];

function Block({ children, href, cta }: { children: ReactNode; href: string; cta: string }) {
  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-card border border-line bg-surface-1 px-4 py-3 shadow-card" role="status">
      <span className="text-accent"><Icon name="sparkle" size={18} /></span>
      <p className="min-w-0 flex-1 text-body text-fg">{children}</p>
      <Link href={href} className="ui-focus inline-flex items-center gap-1 text-body text-accent hover:underline">
        {cta}
        <Icon name="arrow-right" size={14} />
      </Link>
    </div>
  );
}

// Managers and leadership: what is waiting for them in Recognition. Renders nothing when nothing waits.
export function ManagerHomeBlock() {
  const { seesTeam } = useMe();
  const queue = useApi<QueueResponse>(seesTeam ? "/api/recognition/queue" : null);
  const wins = useApi<WinsResponse>(seesTeam ? "/api/recognition/wins?toAcknowledge=1" : null);
  const parts = waitingText(queue.data?.items.length ?? 0, wins.data?.wins.length ?? 0);
  if (!parts.length) return null;
  return <Block href="/recognition" cta="Open Recognition">{parts.join(" · ")}</Block>;
}

// On your own page: a manager's question on one of your wins is waiting for an answer.
export function MyHomeBlock() {
  const wins = useApi<WinsResponse>("/api/recognition/wins");
  const asked = (wins.data?.wins ?? []).filter((w) => w.status === "question").length;
  if (!asked) return null;
  return <Block href="/recognition" cta="Open">{asked === 1 ? "Your manager asked a question about one of your wins." : `Your manager asked questions about ${asked} of your wins.`}</Block>;
}
