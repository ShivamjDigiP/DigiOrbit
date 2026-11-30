"use client";

import { useSearchParams } from "next/navigation";
import { useCallback } from "react";
import type { ConnectorItem } from "@/modules/connectors/service";
import type { CalendarClient, CalendarTag, SourceView } from "@/modules/calendar/store";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorBox } from "@/components/ui/ErrorBox";
import { Pill } from "@/components/ui/Pill";
import { PageHeader, useMe } from "@/components/ui/shell";
import { Skeleton } from "@/components/ui/Skeleton";
import { AccountCard } from "./AccountCard";
import { CalendarLinks } from "./CalendarLinks";
import { ClientTags, type ClientInput } from "./ClientTags";
import { ConnectWizard } from "./ConnectWizard";
import { healthLabel, healthTone, resultNote } from "./logic";
import { useAction, useLoad } from "./useLoad";

// /connections: the signed-in person's own connections. Nobody else's calendars are listed here, whatever the access level.
export function ConnectionsScreen() {
  const { canManage } = useMe();
  const search = useSearchParams();
  const conns = useLoad<{ items: ConnectorItem[] }>("/api/connectors");
  const srcs = useLoad<{ sources: SourceView[] }>("/api/calendar/sources");
  const cls = useLoad<{ clients: CalendarClient[] }>("/api/calendar/clients");
  const tags = useLoad<{ tags: CalendarTag[] }>("/api/calendar/tags");

  const [rc, rs, rcl, rt] = [conns.reload, srcs.reload, cls.reload, tags.reload];
  const reloadAll = useCallback(() => {
    rc();
    rs();
    rcl();
    rt();
  }, [rc, rs, rcl, rt]);
  const act = useAction(reloadAll);

  const header = <PageHeader title="Connections" sub="The tools and calendars linked to you, what each one collects, and how to unlink it." />;
  const items = (conns.data?.items ?? []).filter((i) => i.scope === "person");
  const note = resultNote(`?${search.toString()}`, (id) => conns.data?.items.find((i) => i.id === id)?.label ?? "The tool");

  if (conns.status === 403 || srcs.status === 403) return <>{header}<EmptyState variant="no-access" title="You do not have access to this page" body="Ask an admin if you think you should." /></>;
  const failure = conns.error ?? srcs.error;
  if (failure && !conns.data && !srcs.data) return <>{header}<ErrorBox message={failure} onRetry={reloadAll} /></>;
  if (!conns.data || !srcs.data) return <>{header}<div className="space-y-4"><Skeleton variant="card" /><Skeleton variant="card" /></div></>;

  const clients = cls.data?.clients ?? [];
  const sources = srcs.data.sources;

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

        <Card title="Your connections" hint="Health of each connection">
          {items.length === 0 ? (
            <p className="text-body text-fg-muted">No tools can be connected to a person yet.</p>
          ) : (
            <ul className="grid gap-4 lg:grid-cols-2">
              {items.map((i) => (
                <li key={i.id} className="min-w-0 rounded-card border border-line p-4" data-connector={i.id}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-lead font-medium">{i.label}</h3>
                    <Pill tone={healthTone(i.health.state)}>{healthLabel(i.health.state)}</Pill>
                  </div>
                  <p className="mt-1 text-small text-fg-muted">{i.description}</p>
                  {i.accounts.length === 0 ? (
                    <p className="mt-3 text-body text-fg-muted">{i.health.message || "Nothing connected yet."}</p>
                  ) : (
                    <ul className="mt-3 space-y-3">
                      {i.accounts.map((a) => (
                        <AccountCard
                          key={a.id}
                          account={a}
                          scope="person"
                          busy={act.busy}
                          onSync={(id) => void act.run(id, `/api/connectors/accounts/${id}/sync`, "POST")}
                          onPause={(id, pause) => void act.run(id, `/api/connectors/accounts/${id}`, "PATCH", { status: pause ? "paused" : "active" })}
                          onUnlink={async (id) => void (await act.run(id, `/api/connectors/accounts/${id}`, "DELETE"))}
                        />
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <ConnectWizard items={items} clients={clients} />

        <CalendarLinks
          sources={sources}
          clients={clients}
          busy={act.busy}
          problem={null}
          onAdd={async (b) => !!(await act.run("add", "/api/calendar/sources", "POST", b))}
          onSync={(id) => void act.run(id, `/api/calendar/sources/${id}/sync`, "POST")}
          onRemove={async (id) => void (await act.run(id, `/api/calendar/sources/${id}`, "DELETE"))}
        />

        {cls.error && !cls.data ? (
          <ErrorBox message={cls.error} onRetry={cls.reload} />
        ) : (
          <ClientTags
            clients={clients}
            tags={tags.data?.tags ?? []}
            canEdit={canManage}
            busy={act.busy}
            problem={null}
            onSaveClient={async (c: ClientInput) => !!(await act.run("client", c.id ? `/api/calendar/clients/${c.id}` : "/api/calendar/clients", c.id ? "PATCH" : "POST", { name: c.name, domains: c.domains, projectId: c.projectId }))}
            onDeleteClient={async (id) => void (await act.run(id, `/api/calendar/clients/${id}`, "DELETE"))}
            onAddTag={async (clientId, pattern) => !!(await act.run("tag", "/api/calendar/tags", "POST", { clientId, pattern }))}
            onDeleteTag={(id) => void act.run(id, `/api/calendar/tags/${id}`, "DELETE")}
          />
        )}
      </div>
    </>
  );
}
