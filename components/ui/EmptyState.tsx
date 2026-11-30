import type { ReactNode } from "react";
import { Button } from "./Button";
import { Icon, type IconName } from "./Icon";

export type EmptyVariant = "not-connected" | "not-linked" | "nothing-in-period" | "no-matches" | "no-access";

const DEFAULTS: Record<EmptyVariant, { title: string; icon: IconName }> = {
  "not-connected": { title: "Connect a tool to see this", icon: "integrations" },
  "not-linked": { title: "Link your GitHub account", icon: "github" },
  "nothing-in-period": { title: "Nothing from connected tools in this period", icon: "calendar" },
  "no-matches": { title: "No results for these filters", icon: "search" },
  "no-access": { title: "This page is only for people who manage a team", icon: "people" },
};

// Names the cause. Never says "no activity" about a person.
export function EmptyState({ variant, title, body, action }: { variant: EmptyVariant; title?: string; body?: ReactNode; action?: { label: string; href?: string; onClick?: () => void } | null }) {
  const d = DEFAULTS[variant];
  return (
    <div className="grid place-items-center rounded-card border border-line bg-surface-1 px-6 py-12 text-center shadow-card">
      <div className="max-w-[420px]">
        <span className="mx-auto grid h-10 w-10 place-items-center text-fg-subtle">
          <Icon name={d.icon} size={40} />
        </span>
        <h2 className="mt-4 text-lead font-medium text-fg">{title ?? d.title}</h2>
        {body && <p className="mt-2 text-body leading-relaxed text-fg-muted">{body}</p>}
        {action && (
          <div className="mt-5">
            <Button variant="primary" href={action.href} onClick={action.onClick}>
              {action.label}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
