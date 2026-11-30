"use client";

import { useState } from "react";
import type { CalendarHealth, CalendarSettings } from "@/modules/calendar/store";
import { splitDomains } from "@/components/connections/logic";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { ErrorBox } from "@/components/ui/ErrorBox";
import { Pill } from "@/components/ui/Pill";
import { isOrgAdminClient, useMe } from "@/components/ui/shell";
import { Skeleton } from "@/components/ui/Skeleton";
import { plural, ago } from "@/components/ui/format";
import { inputCls } from "@/components/cxo/ui";
import { SettingsBlock } from "./parts";

// Calendar privacy for the org: meeting titles are NOT stored unless an org admin opts in here.
export function TitlesCard({
  settings, error, health, busy, onChange,
}: {
  settings: CalendarSettings | null;
  error: string | null;
  health: CalendarHealth | null;
  busy: boolean;
  onChange: (patch: { storeTitles?: boolean; internalDomains?: string[] }) => Promise<boolean>;
}) {
  const { me } = useMe();
  const isAdmin = isOrgAdminClient(me);
  const [ask, setAsk] = useState<"on" | "off" | null>(null);
  const [domains, setDomains] = useState<string | null>(null);

  if (error && !settings) return <ErrorBox message={error} />;
  if (!settings) return <Skeleton variant="card" rows={2} />;
  const typed = domains ?? settings.internalDomains.join(", ");
  const changed = splitDomains(typed).join(",") !== settings.internalDomains.join(",");

  return (
    <Card title="Calendar privacy" hint={settings.storeTitles ? "Titles are stored" : "Titles are not stored"}>
      <div className="space-y-4">
        <SettingsBlock
          id="store-titles"
          label="Store meeting titles"
          on={settings.storeTitles}
          disabled={!isAdmin || busy}
          help="Off by default. DigiOrbit keeps only the time, length, number of people, company domains and client tag of each meeting. Turn this on only if your org wants the title kept as well, for example to show what a client call was about. It is never used to name or compare people."
          onToggle={(v) => setAsk(v ? "on" : "off")}
        />
        {!isAdmin && <p className="text-small text-fg-muted">Only an org admin can change this.</p>}

        <form
          className="flex flex-col gap-2 border-t border-line pt-4 sm:flex-row sm:items-end"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await onChange({ internalDomains: splitDomains(typed) })) setDomains(null);
          }}
        >
          <label className="block min-w-0 flex-1 text-small text-fg-muted">
            Your own company domains, separated by commas. A meeting with only these is counted as internal.
            <input value={typed} onChange={(e) => setDomains(e.target.value)} disabled={!isAdmin} placeholder="company.com" className={`${inputCls} mt-1`} autoCapitalize="off" spellCheck={false} />
          </label>
          <Button type="submit" variant="secondary" disabled={!isAdmin || busy || !changed}>Save domains</Button>
        </form>

        {health && (
          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4 text-small text-fg-muted" data-calendar-health>
            <span>Calendars linked by link: {plural(health.sources, "calendar")}</span>
            <Pill tone={health.withErrors ? "attention" : "ok"}>{health.withErrors ? `${plural(health.withErrors, "needs", "need")} attention` : "All syncing"}</Pill>
            <span>{health.lastSyncAt ? `Last sync ${ago(health.lastSyncAt)}` : "Nothing synced yet"}</span>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={ask !== null}
        tone={ask === "off" ? "danger" : "primary"}
        title={ask === "on" ? "Store meeting titles?" : "Stop storing meeting titles?"}
        body={ask === "on" ? "From the next sync, the title of each meeting is kept with it. People are told on their Privacy page. You can turn this off again at any time." : "Every title already stored is deleted right away and none are kept from now on."}
        confirmLabel={ask === "on" ? "Store titles" : "Delete titles and stop"}
        busy={busy}
        onCancel={() => setAsk(null)}
        onConfirm={async () => {
          const next = ask === "on";
          setAsk(null);
          await onChange({ storeTitles: next });
        }}
      />
    </Card>
  );
}
