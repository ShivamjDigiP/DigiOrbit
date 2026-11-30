"use client";

import { useCallback, useState, useSyncExternalStore } from "react";
import { useSearchParams } from "next/navigation";
import type { ConnectorItem } from "@/modules/connectors/service";
import type { AccountView } from "@/modules/connectors/types";
import type { CalendarHealth, CalendarSettings } from "@/modules/calendar/store";
import { AccountCard } from "@/components/connections/AccountCard";
import { Lists } from "@/components/connections/CalendarLinks";
import { healthLabel, healthTone, resultNote, splitIds, startUrl } from "@/components/connections/logic";
import { useAction, useLoad } from "@/components/connections/useLoad";
import { Button, buttonClass } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorBox } from "@/components/ui/ErrorBox";
import { Pill } from "@/components/ui/Pill";
import { PageHeader } from "@/components/ui/shell";
import { Skeleton } from "@/components/ui/Skeleton";
import { plural } from "@/components/ui/format";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { inputCls } from "@/components/cxo/ui";
import { TitlesCard } from "./TitlesCard";
import { DataCheck, SettingsBlock, setupSteps } from "./parts";

const noSubscribe = () => () => {};

// /admin/connectors: what the server still needs (names only, never values), health, the Data check of each connection and the
// two opt-in switches (meeting titles, Slack activity counts). The APIs refuse anyone below leadership; a few switches need an org admin.
export function ConnectorsAdminScreen() {
  const search = useSearchParams();
  const conns = useLoad<{ items: ConnectorItem[] }>("/api/connectors");
  const cal = useLoad<CalendarSettings>("/api/calendar/settings");
  const health = useLoad<CalendarHealth>("/api/calendar/health");
  const [rc, rs, rh] = [conns.reload, cal.reload, health.reload];
  const reloadAll = useCallback(() => {
    rc();
    rs();
    rh();
  }, [rc, rs, rh]);
  const act = useAction(reloadAll);
  const origin = useSyncExternalStore(noSubscribe, () => window.location.origin, () => "");

  const header = <PageHeader title="Connectors" sub="Which tools are set up on this server, their health, and what is stored." />;
  const note = resultNote(`?${search.toString()}`, (id) => conns.data?.items.find((i) => i.id === id)?.label ?? "The tool");

  if (conns.status === 403) return <>{header}<EmptyState variant="no-access" title="Connectors are for admins and leadership" body="Ask an org admin if you need something changed here." /></>;
  if (conns.error && !conns.data) return <>{header}<ErrorBox message={conns.error} onRetry={reloadAll} /></>;
  if (!conns.data) return <>{header}<div className="space-y-4"><Skeleton variant="card" /><Skeleton variant="card" /></div></>;

  const items = conns.data.items;
  const ready = items.filter((i) => i.configured).length;

  return (
    <>
      {header}
      <div className="space-y-4">
        {note && (
          <div role={note.tone === "critical" ? "alert" : "status"} className={`rounded-card border px-4 py-3 text-body ${note.tone === "critical" ? "border-coral bg-[color-mix(in_srgb,var(--coral)_10%,transparent)]" : "border-line bg-surface-1"}`}>
            {note.text}
          </div>
        )}
        {act.problem && <ErrorBox message={act.problem} />}

        <p className="text-body text-fg-muted" data-summary>
          {ready} of {items.length} connectors are set up on this server. A connector that is not set up collects nothing and says so on every page that uses it.
        </p>

        <TitlesCard
          settings={cal.data}
          error={cal.error}
          health={health.data}
          busy={act.busy === "titles"}
          onChange={async (patch) => !!(await act.run("titles", "/api/calendar/settings", "PATCH", patch))}
        />

        <div className="grid gap-4 xl:grid-cols-2">
          {items.map((i) => (
            <ConnectorCard key={i.id} item={i} origin={origin} busy={act.busy} run={act.run} />
          ))}
        </div>
      </div>
    </>
  );
}

function ConnectorCard({ item: i, origin, busy, run }: { item: ConnectorItem; origin: string; busy: string | null; run: (id: string, url: string, method: "POST" | "PATCH" | "DELETE", body?: unknown) => Promise<unknown> }) {
  const orgScope = i.scope === "org";
  const steps = setupSteps(i.id, origin);
  return (
    <Card as="article" title={i.label} hint={orgScope ? "Org connection" : "Each person connects their own"} actions={<Pill tone={healthTone(i.health.state)}>{healthLabel(i.health.state)}</Pill>}>
      <div data-connector={i.id} className="space-y-4">
        <p className="text-body text-fg-muted">{i.description}</p>
        <p className="text-small text-fg">{i.health.message}</p>

        {!i.configured && (
          <div className="rounded-control border border-line bg-surface-2 p-4">
            <p className="font-medium">Not configured</p>
            <p className="mt-1 text-small text-fg-muted">These keys are missing on the server. Only their names are shown, never the values. Set them in the server environment and restart.</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {i.missingEnv.length ? i.missingEnv.map((k) => <code key={k} className="chip">{k}</code>) : <span className="text-small text-fg-muted">Ask an org admin which keys are missing.</span>}
            </div>
          </div>
        )}

        <details className="rounded-control bg-surface-2 p-4">
          <summary className="ui-focus cursor-pointer select-none font-medium">How to set it up</summary>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-body text-fg-muted">{steps.map((s) => <li key={s}>{s}</li>)}</ol>
        </details>

        <details className="rounded-control bg-surface-2 p-4">
          <summary className="ui-focus cursor-pointer select-none font-medium">What it stores and never stores</summary>
          <div className="mt-2 grid gap-3 md:grid-cols-2">
            <Lists title="We store" items={i.stores} />
            <Lists title="We never store" items={i.neverStores} muted />
          </div>
        </details>

        {orgScope ? <OrgAccounts item={i} busy={busy} run={run} /> : <PersonNote item={i} />}
      </div>
    </Card>
  );
}

function PersonNote({ item: i }: { item: ConnectorItem }) {
  const mine = i.accounts.length;
  return (
    <p className="text-small text-fg-muted">
      Every person connects this on their own Connections page, and sees only their own calendar there.
      {mine > 0 ? ` You have ${plural(mine, "connection")} yourself.` : ""}
    </p>
  );
}

function OrgAccounts({ item: i, busy, run }: { item: ConnectorItem; busy: string | null; run: (id: string, url: string, method: "POST" | "PATCH" | "DELETE", body?: unknown) => Promise<unknown> }) {
  return (
    <div className="space-y-3">
      {i.accounts.length === 0 ? (
        <p className="text-body text-fg-muted">Not connected yet.</p>
      ) : (
        <ul className="space-y-3">
          {i.accounts.map((a) => (
            <AccountCard
              key={a.id}
              account={a}
              scope="org"
              busy={busy}
              onSync={(id) => void run(id, `/api/connectors/accounts/${id}/sync`, "POST")}
              onPause={(id, pause) => void run(id, `/api/connectors/accounts/${id}`, "PATCH", { status: pause ? "paused" : "active" })}
              onUnlink={async (id) => void (await run(id, `/api/connectors/accounts/${id}`, "DELETE"))}
            >
              <DataCheck check={a.check} />
              <AccountSettings connector={i.id} account={a} busy={busy} run={run} />
            </AccountCard>
          ))}
        </ul>
      )}
      {i.canConnect ? (
        <a href={startUrl(i.id)} className={buttonClass(i.accounts.length ? "secondary" : "primary", "md")}>{i.accounts.length ? `Connect another ${i.label} workspace` : `Connect ${i.label}`}</a>
      ) : (
        <p className="text-small text-fg-muted">{i.configured ? "Your access does not allow connecting this." : "Set the keys above first, then connect."}</p>
      )}
    </div>
  );
}

// Slack and Figma settings. Slack activity counts and posting are off until someone turns them on here.
function AccountSettings({ connector, account, busy, run }: { connector: string; account: AccountView; busy: string | null; run: (id: string, url: string, method: "POST" | "PATCH" | "DELETE", body?: unknown) => Promise<unknown> }) {
  const [confirmCounts, setConfirmCounts] = useState(false);
  const patch = (settings: Record<string, unknown>) => run(account.id, `/api/connectors/accounts/${account.id}`, "PATCH", { settings });
  const [channel, setChannel] = useState(account.settings.channelId ?? "");
  const [projects, setProjects] = useState((account.settings.projectIds ?? []).join(", "));
  const work = busy === account.id;
  if (connector === "slack") {
    return (
      <div className="mt-3 space-y-3 border-t border-line pt-3">
        <SettingsBlock
          id={`${account.id}-counts`}
          label="Count Slack messages per person per day"
          on={!!account.settings.activityCounts}
          disabled={work}
          help="Off by default. When on, only a number per person per day is stored: never message text, channel names or who talked to whom."
          onToggle={(v) => (v ? setConfirmCounts(true) : void patch({ activityCounts: false }))}
        />
        <SettingsBlock
          id={`${account.id}-post`}
          label="Post confirmed highlights in a channel"
          on={!!account.settings.postHighlights}
          disabled={work}
          help="Off by default. Only highlights a manager has confirmed are posted, with the person's name."
          onToggle={(v) => void patch({ postHighlights: v })}
        />
        <form
          className="flex flex-col gap-2 sm:flex-row sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            void patch({ channelId: channel.trim() });
          }}
        >
          <label className="block min-w-0 flex-1 text-small text-fg-muted">
            Channel id for highlights (for example C0123ABCD)
            <input value={channel} onChange={(e) => setChannel(e.target.value)} className={`${inputCls} mt-1`} autoComplete="off" spellCheck={false} />
          </label>
          <Button type="submit" variant="secondary" disabled={work || channel.trim() === (account.settings.channelId ?? "")}>Save channel</Button>
        </form>
        <ConfirmDialog
          open={confirmCounts}
          title="Count Slack messages?"
          body="DigiOrbit will store one number per person per day, from now on. No message text is read or kept. You can turn this off again at any time."
          confirmLabel="Turn on counts"
          tone="primary"
          onCancel={() => setConfirmCounts(false)}
          onConfirm={() => {
            setConfirmCounts(false);
            void patch({ activityCounts: true });
          }}
        />
      </div>
    );
  }
  if (connector === "figma") {
    return (
      <form
        className="mt-3 flex flex-col gap-2 border-t border-line pt-3 sm:flex-row sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          void patch({ projectIds: splitIds(projects) });
        }}
      >
        <label className="block min-w-0 flex-1 text-small text-fg-muted">
          Figma project ids to read, separated by commas
          <input value={projects} onChange={(e) => setProjects(e.target.value)} className={`${inputCls} mt-1`} autoComplete="off" spellCheck={false} />
        </label>
        <Button type="submit" variant="secondary" disabled={work}>Save projects</Button>
      </form>
    );
  }
  return null;
}

