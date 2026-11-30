"use client";

import { useState, type ReactNode } from "react";
import type { AccountView } from "@/modules/connectors/types";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Pill } from "@/components/ui/Pill";
import { dateText } from "@/components/ui/format";
import { healthLabel, healthTone, syncedText, UNLINK_TEXT } from "./logic";

// One connected account: health pill, last sync, the plain error if any, and sync / pause / unlink.
// Never shows a token. "scope" picks the words of the unlink confirmation.
export function AccountCard({
  account, scope, busy, onSync, onPause, onUnlink, now, children,
}: {
  account: AccountView;
  scope: "person" | "org";
  busy: string | null;
  onSync: (id: string) => void;
  onPause: (id: string, pause: boolean) => void;
  onUnlink: (id: string) => Promise<void>;
  now?: number;
  children?: ReactNode;
}) {
  const [confirm, setConfirm] = useState(false);
  const [removing, setRemoving] = useState(false);
  const paused = account.status === "paused";
  const title = account.label || account.domain || "Connected account";
  const work = busy === account.id;
  return (
    <li className="min-w-0 rounded-control border border-line bg-surface-2 p-4" data-account={account.id}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-body font-medium">{title}</p>
          <p className="truncate text-small text-fg-muted">
            {account.domain && account.label ? `${account.domain} · ` : ""}
            {account.clientTag ? `Client: ${account.clientTag} · ` : ""}
            connected {dateText(account.createdAt)}
          </p>
        </div>
        <Pill tone={healthTone(account.health.state)}>{healthLabel(account.health.state)}</Pill>
      </div>
      <p className="mt-2 text-small text-fg-muted">{syncedText(account.lastSyncAt, now)}</p>
      {account.health.message && account.health.state !== "healthy" && <p className="mt-1 text-small text-fg">{account.health.message}</p>}
      {account.lastError && account.health.message !== account.lastError && <p className="mt-1 text-small text-fg">{account.lastError}</p>}
      {children}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" icon="refresh" disabled={paused || work} loading={work} onClick={() => onSync(account.id)}>Sync now</Button>
        <Button size="sm" variant="ghost" disabled={work} onClick={() => onPause(account.id, !paused)}>{paused ? "Resume" : "Pause"}</Button>
        <Button size="sm" variant="danger" disabled={work} onClick={() => setConfirm(true)}>Unlink</Button>
      </div>
      <ConfirmDialog
        open={confirm}
        title={`Unlink ${title}?`}
        body={scope === "org" ? UNLINK_TEXT.org : UNLINK_TEXT.oauth}
        confirmLabel="Unlink and delete data"
        busy={removing}
        onCancel={() => setConfirm(false)}
        onConfirm={async () => {
          setRemoving(true);
          await onUnlink(account.id);
          setRemoving(false);
          setConfirm(false);
        }}
      />
    </li>
  );
}
