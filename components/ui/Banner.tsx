"use client";

import { Fragment, useState, useSyncExternalStore, type ReactNode } from "react";
import { Button, IconButton } from "./Button";
import { Icon } from "./Icon";
import { toneColor } from "./Pill";

export type BannerTone = "info" | "attention" | "critical";
export type BannerItem = { key: string; text: ReactNode; tone: BannerTone };
export type BannerProps = {
  items: BannerItem[];
  action?: { label: string; href?: string; onClick?: () => void } | null;
  dismissKey?: string;
  onDismiss?: () => void;
};

const RANK: Record<BannerTone, number> = { info: 0, attention: 1, critical: 2 };
export const bannerTone = (items: BannerItem[]): BannerTone => items.reduce<BannerTone>((t, i) => (RANK[i.tone] > RANK[t] ? i.tone : t), "info");

// The session key includes the item keys, so a new note brings the banner back.
export const bannerStorageKey = (dismissKey: string, items: BannerItem[]) => `banner:${dismissKey}:${items.map((i) => i.key).sort().join("|")}`;

const listeners = new Set<() => void>();
function readDismissed(key: string) {
  try {
    return sessionStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}
function writeDismissed(key: string) {
  try {
    sessionStorage.setItem(key, "1");
  } catch {
    /* storage blocked: it just comes back on the next load */
  }
  listeners.forEach((l) => l());
}
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};

// One banner per page that joins every data note. role=status: it is information, not an alarm.
export function Banner({ items, action, dismissKey, onDismiss }: BannerProps) {
  const key = dismissKey ? bannerStorageKey(dismissKey, items) : "";
  const dismissed = useSyncExternalStore(subscribe, () => (key ? readDismissed(key) : false), () => false);
  const [expanded, setExpanded] = useState(false);
  if (items.length === 0 || dismissed) return null;
  const tone = bannerTone(items);
  const color = toneColor(tone);
  return (
    <div
      role="status"
      className="ui-glass flex flex-col gap-3 rounded-card px-4 py-3 sm:flex-row sm:items-center"
      style={{ borderColor: `color-mix(in srgb, ${color} 35%, transparent)` }}
    >
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span style={{ color }} className="mt-px">
          <Icon name={tone === "info" ? "info" : "warning"} size={20} />
        </span>
        <p className={`min-w-0 flex-1 text-body text-fg ${expanded ? "" : "line-clamp-3 sm:line-clamp-none"}`}>
          {items.map((i, n) => (
            <Fragment key={i.key}>
              {n > 0 && <span className="text-fg-muted"> · </span>}
              {i.text}
            </Fragment>
          ))}
        </p>
        {dismissKey && (
          <IconButton
            icon="close"
            size="sm"
            label="Hide these notes"
            tooltip={false}
            className="-my-0.5 sm:hidden"
            onClick={() => {
              writeDismissed(key);
              onDismiss?.();
            }}
          />
        )}
      </div>
      <div className="flex items-center gap-2 pl-8 sm:pl-0">
        {items.length > 1 && (
          <button type="button" onClick={() => setExpanded((v) => !v)} className="ui-focus rounded-[var(--radius-xs)] text-small text-accent sm:hidden">
            {expanded ? "Show less" : "Show all"}
          </button>
        )}
        {action && (
          <Button variant="secondary" size="sm" iconRight="arrow-right" href={action.href} onClick={action.onClick}>
            {action.label}
          </Button>
        )}
        {dismissKey && (
          <IconButton
            icon="close"
            size="sm"
            label="Hide these notes"
            tooltip={false}
            className="hidden sm:inline-grid"
            onClick={() => {
              writeDismissed(key);
              onDismiss?.();
            }}
          />
        )}
      </div>
    </div>
  );
}
