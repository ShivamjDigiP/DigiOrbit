"use client";

import { useEffect, useRef, useState } from "react";
import {
  ago,
  Button,
  Card,
  ConfirmDialog,
  ErrorBox,
  Icon,
  Kpi,
  KpiGrid,
  PageHeader,
  Pill,
  pollJobs,
  readSyncAnswer,
  Skeleton,
  useMe,
  type IconName,
  type JobStatus,
  type PillTone,
} from "@/components/ui";
import { api, useApi } from "./api";
import { RepoPicker, type RepoInfo } from "./RepoPicker";
import { inputCls } from "./ui";

type Integration = { id: string; provider: "clickup" | "github" | "jira"; label: string; config: Record<string, unknown>; status: string; lastSyncAt: number | null; lastError: string | null; partialNote: string | null };
type AuditCheck = { label: string; live: number | string; stored: number | string; status: "match" | "explained" | "mismatch"; note?: string };
type AuditStep = { label: string; value: number; note?: string; kind?: "total" | "minus" | "result" };
type AuditSource = { integrationId: string; provider: string; label: string; lastSyncAt: number | null; checks: AuditCheck[]; waterfall: AuditStep[]; examples: string[]; error?: string };
type AuditReport = { generatedAt: number; sources: AuditSource[] };
type SyncOutcome = { ok: true; counts: Record<string, number>; notes: string[] } | { ok: false; error: string };

const PROVIDERS = {
  clickup: {
    name: "ClickUp",
    icon: "clickup",
    gives: "Tasks: who is assigned what, what was finished, when, and how late.",
    steps: [
      "In ClickUp, click your avatar (bottom left), then Settings, then Apps.",
      "Under API Token, press Generate (or Copy if you already have one). It starts with pk_. Paste it below.",
      "Workspace ID is optional. It is the number right after app.clickup.com/ in your browser address. Leave it empty to use your first workspace.",
      "The app sees what your account sees, so use an account that can open the lists you want covered.",
    ],
    unverified: false,
  },
  github: {
    name: "GitHub",
    icon: "github",
    gives: "Commits and pull requests per repository and per person: what each change was, and how it was reviewed.",
    steps: [
      "Open github.com/settings/tokens and create a token.",
      "Classic token: tick repo and read:org. Fine-grained token: choose the organization and give Read access to Contents, Pull requests and Metadata.",
      "If the organization uses SSO, press Authorize next to the token and pick the organization.",
      "Paste the token below. Organization is optional: leave it empty to list your own repositories, or type its name (the part after github.com/) to list its repositories.",
      "Press Find repositories, then tick the ones to include. Only those are read.",
    ],
    unverified: false,
  },
  jira: {
    name: "Jira",
    icon: "jira",
    gives: "Issues with real start, finish and reopen history from Jira's change log.",
    steps: [
      "Jira site: the address you open Jira at, for example yourcompany.atlassian.net. Only *.atlassian.net sites are supported.",
      "Atlassian account e-mail: the e-mail you sign in with. It must be the account that owns the token.",
      "API token: open id.atlassian.com/manage-profile/security/api-tokens, press Create API token, give it a name, and copy it. Atlassian shows it only once.",
      "Project keys are optional: the letters before the number in an issue ID (ABC in ABC-123). Separate several with commas. Leave empty to read every project the account can see.",
      "The app sees what that account sees, so use an account that can browse the projects you want covered.",
    ],
    unverified: true,
  },
} as const satisfies Record<string, { name: string; icon: IconName; gives: string; steps: readonly string[]; unverified: boolean }>;
type ProviderKey = keyof typeof PROVIDERS;

const STATUS: Record<string, { tone: PillTone; text: string }> = {
  ok: { tone: "ok", text: "Connected" },
  partial: { tone: "attention", text: "Partly read" },
  error: { tone: "critical", text: "Sync failed" },
};
const statusOf = (s: string) => STATUS[s] ?? { tone: "info" as const, text: "Waiting for first sync" };

function ConnectForm({ provider, onDone, onCancel }: { provider: ProviderKey; onDone: (id: string) => void; onCancel: () => void }) {
  const [v, setV] = useState({ secret: "", teamId: "", org: "", repos: "", maxRepos: "25", site: "", email: "", projects: "" });
  const [excludeMerges, setExcludeMerges] = useState(true); // recommended, and the default everywhere
  const [found, setFound] = useState<RepoInfo[] | null>(null); // GitHub: the repositories the token can read
  const [picked, setPicked] = useState<string[]>([]);
  const [finding, setFinding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV((s) => ({ ...s, [k]: e.target.value }));
  const list = (s: string) => s.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);

  async function findRepos() {
    setFinding(true);
    setError(null);
    try {
      const out = await api<{ repos: RepoInfo[]; selected: string[] }>("/api/cxo/github/repos", { method: "POST", body: { secret: v.secret, ...(v.org.trim() ? { org: v.org.trim() } : {}) } });
      setFound(out.repos);
      setPicked(out.selected);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setFinding(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (provider === "github" && !found) return void findRepos(); // GitHub is two steps: find the repositories, then choose
    if (provider === "github" && picked.length === 0) return setError("Choose at least one repository.");
    setBusy(true);
    setError(null);
    const config =
      provider === "clickup" ? (v.teamId.trim() ? { teamId: v.teamId.trim() } : {})
      : provider === "github" ? { ...(v.org.trim() ? { org: v.org.trim() } : {}), repos: picked, excludeMergeCommits: excludeMerges }
      : { site: v.site, email: v.email, ...(list(v.projects).length ? { projects: list(v.projects) } : {}) };
    try {
      const out = await api<{ id: string }>("/api/cxo/integrations", { method: "POST", body: { provider, secret: v.secret, config } });
      setV((s) => ({ ...s, secret: "" })); // the token is not kept in the page once it has been sent
      onDone(out.id);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  const field = (label: string, input: React.ReactNode) => (
    <label className="block text-small text-fg-muted">
      {label}
      <span className="mt-1 block">{input}</span>
    </label>
  );

  return (
    <Card title={`Connect ${PROVIDERS[provider].name}`}>
      <form onSubmit={submit} className="grid gap-6 lg:grid-cols-2">
        <div>
          <p className="mb-2 text-body font-medium">How to get what this needs</p>
          <ol className="list-decimal space-y-1.5 pl-5 text-small leading-relaxed text-fg-muted">
            {PROVIDERS[provider].steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
        </div>
        <div className="space-y-3">
          {error && <ErrorBox message={error} />}
          {provider === "jira" && (
            <>
              {field("Jira site", <input className={inputCls} placeholder="yourcompany.atlassian.net" required value={v.site} onChange={set("site")} />)}
              {field("Atlassian account e-mail", <input className={inputCls} type="email" required value={v.email} onChange={set("email")} />)}
            </>
          )}
          {field(`${PROVIDERS[provider].name} API token`, <input className={inputCls} type="password" autoComplete="off" required value={v.secret} onChange={set("secret")} />)}
          {provider === "github" && (
            <>
              {field("Organization (optional)", <input className={inputCls} placeholder="Empty means your own repositories" value={v.org} onChange={(e) => { set("org")(e); setFound(null); }} />)}
              {found && (
                <div>
                  <p className="mb-2 text-small text-fg-muted">Choose the repositories to include. Only these are read. You can change this later.</p>
                  <RepoPicker repos={found} selected={picked} onChange={setPicked} />
                </div>
              )}
              <label className="flex items-start gap-2 text-small text-fg-muted">
                <input type="checkbox" checked={excludeMerges} onChange={(e) => setExcludeMerges(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[var(--accent)]" />
                <span><span className="font-medium text-fg">Do not count merge commits</span> (recommended). They only join branches together, so they are left out of every number and list.</span>
              </label>
            </>
          )}
          {provider === "clickup" && field("Workspace ID (optional)", <input className={inputCls} placeholder="Empty means your first workspace" value={v.teamId} onChange={set("teamId")} />)}
          {provider === "jira" && field("Only these project keys (optional)", <input className={inputCls} placeholder="ABC, PAY" value={v.projects} onChange={set("projects")} />)}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button type="submit" variant="primary" loading={busy || finding}>
              {busy ? "Checking the token…" : finding ? "Finding repositories…" : provider === "github" && !found ? "Find repositories" : "Connect and sync"}
            </Button>
            <Button variant="ghost" onClick={onCancel}>Cancel</Button>
          </div>
        </div>
      </form>
    </Card>
  );
}

const CHECK_ICON: Record<AuditCheck["status"], { icon: IconName; color: string; label: string }> = {
  match: { icon: "check", color: "var(--ink-teal)", label: "Matches" },
  explained: { icon: "info", color: "var(--ink-sky)", label: "Explained" },
  mismatch: { icon: "warning", color: "var(--ink-coral)", label: "Does not match" },
};

export function IntegrationsScreen() {
  const { canManage } = useMe();
  const { data, error, loading, reload } = useApi<{ integrations: Integration[] }>("/api/cxo/integrations");
  const [adding, setAdding] = useState<ProviderKey | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [syncing, setSyncing] = useState<Record<string, "queued" | "running">>({});
  const [outcomes, setOutcomes] = useState<Record<string, SyncOutcome>>({});
  const [audit, setAudit] = useState<AuditReport | null>(null);
  const [auditing, setAuditing] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Integration | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  async function runAudit() {
    setAuditing(true);
    setAuditError(null);
    try {
      setAudit(await api<AuditReport>("/api/cxo/audit", { method: "POST", body: {} }));
    } catch (e) {
      setAuditError((e as Error).message);
    } finally {
      setAuditing(false);
    }
  }

  // Queues a sync job, then follows it until it is done or failed.
  async function sync(id: string, full = false) {
    setSyncing((s) => ({ ...s, [id]: "queued" }));
    try {
      const answer = readSyncAnswer(await api<unknown>(`/api/cxo/integrations/${id}/sync${full ? "?full=1" : ""}`, { method: "POST", body: {} }), id);
      const outs =
        "outcomes" in answer
          ? answer.outcomes
          : (
              await pollJobs(answer.jobs, (jid) => api<JobStatus>(`/api/cxo/jobs/${jid}`), {
                cancelled: () => !alive.current,
                onProgress: (p) => alive.current && setSyncing((s) => ({ ...s, [id]: p.running ? "running" : "queued" })),
              })
            ).outcomes;
      const o = outs[0];
      if (o) setOutcomes((m) => ({ ...m, [id]: o.ok ? { ok: true, counts: o.result?.counts ?? {}, notes: o.result?.notes ?? [] } : { ok: false, error: o.error ?? "The sync failed." } }));
    } catch (e) {
      setOutcomes((m) => ({ ...m, [id]: { ok: false, error: (e as Error).message } }));
    } finally {
      setSyncing((s) => {
        const next = { ...s };
        delete next[id];
        return next;
      });
      void reload();
    }
  }

  async function setMerges(i: Integration, exclude: boolean) {
    setBusyId(i.id);
    try {
      await api(`/api/cxo/integrations/${i.id}`, { method: "PATCH", body: { excludeMergeCommits: exclude } });
    } catch (e) {
      setOutcomes((o) => ({ ...o, [i.id]: { ok: false, error: (e as Error).message } }));
    } finally {
      setBusyId(null);
      void reload();
    }
  }

  const [editing, setEditing] = useState<{ id: string; repos: RepoInfo[]; picked: string[]; loading: boolean; error: string | null } | null>(null);

  async function editRepos(i: Integration) {
    setEditing({ id: i.id, repos: [], picked: [], loading: true, error: null });
    try {
      const out = await api<{ repos: RepoInfo[]; selected: string[] }>("/api/cxo/github/repos", { method: "POST", body: { integrationId: i.id } });
      setEditing({ id: i.id, repos: out.repos, picked: out.selected, loading: false, error: null });
    } catch (e) {
      setEditing({ id: i.id, repos: [], picked: [], loading: false, error: (e as Error).message });
    }
  }

  async function saveRepos() {
    if (!editing || editing.picked.length === 0) return;
    const { id, picked } = editing;
    setBusyId(id);
    try {
      await api(`/api/cxo/integrations/${id}`, { method: "PATCH", body: { repos: picked } });
      setEditing(null);
      setBusyId(null);
      await sync(id, true); // a full read drops the repositories that are no longer chosen
    } catch (e) {
      setEditing((x) => (x ? { ...x, error: (e as Error).message } : x));
      setBusyId(null);
    }
  }

  async function confirmRemove() {
    if (!removing) return;
    setRemoveBusy(true);
    try {
      await api(`/api/cxo/integrations/${removing.id}`, { method: "DELETE" });
    } catch (e) {
      setOutcomes((o) => ({ ...o, [removing.id]: { ok: false, error: (e as Error).message } }));
    } finally {
      setRemoveBusy(false);
      setRemoving(null);
      void reload();
    }
  }

  const items = data?.integrations ?? [];
  const describe = (i: Integration) => {
    const c = i.config as { org?: string; repos?: string[]; site?: string; projects?: string[] };
    return [c.org && `org ${c.org}`, c.repos?.length && `${c.repos.length} repos`, c.site, c.projects?.length && `projects ${c.projects.join(", ")}`].filter(Boolean).join(" · ");
  };
  const editingFor = editing && items.find((i) => i.id === editing.id);

  return (
    <>
      <PageHeader title="Integrations" sub={canManage ? "Connect your tools once. They stay connected for this organisation, even after you sign out." : "The tools connected for this organisation. Ask an admin to change them."} />
      <div className="space-y-6">
        {error && <ErrorBox message={error} onRetry={reload} />}
        {loading && !data && <><Skeleton variant="kpi" rows={3} /><Skeleton variant="card" /></>}

        {data && (
          <KpiGrid count={3}>
            <Kpi label="Connected" metric="integrations" value={items.length} period="right now" sub={items.length ? `${new Set(items.map((i) => i.provider)).size} of 3 tools` : "nothing connected yet"} />
            <Kpi label="Healthy" metric="integrations" value={items.filter((i) => i.status === "ok").length} period="right now" sub="synced without problems" />
            <Kpi
              label="Needs attention"
              metric="integrations"
              value={items.filter((i) => i.status === "error" || i.status === "partial").length}
              period="right now"
              pill={items.some((i) => i.status === "error") ? { text: `${items.filter((i) => i.status === "error").length} failed`, tone: "critical" } : null}
              sub={items.some((i) => i.status === "error") ? undefined : "failed or partly read syncs"}
            />
          </KpiGrid>
        )}

        {data && (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {(Object.keys(PROVIDERS) as ProviderKey[]).map((key) => {
              const p = PROVIDERS[key];
              const mine = items.filter((i) => i.provider === key);
              return (
                <Card key={key} as="article" className="flex flex-col">
                  <div className="flex items-center gap-3">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-control bg-surface-2 text-fg"><Icon name={p.icon} size={20} /></span>
                    <div className="min-w-0 flex-1">
                      <h2 className="text-lead font-medium">{p.name}</h2>
                      <p className="text-small text-fg-muted">{mine.length ? `${mine.length} connected` : "Not connected"}</p>
                    </div>
                  </div>
                  <p className="mt-3 text-small text-fg-muted">{p.gives}</p>
                  {p.unverified && <p className="mt-3"><Pill tone="info" wrap>Built to Atlassian&apos;s documentation, not yet run against a live Jira. Compare the numbers after connecting.</Pill></p>}

                  <ul className="mt-4 space-y-3">
                    {mine.map((i) => {
                      const out = outcomes[i.id];
                      const st = statusOf(i.status);
                      const phase = syncing[i.id];
                      const busy = !!phase || busyId === i.id;
                      return (
                        <li key={i.id} className="rounded-control bg-surface-2 p-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="min-w-0 flex-1 truncate text-body font-medium">{i.label}</p>
                            <Pill tone={st.tone}>{st.text}</Pill>
                          </div>
                          <p className="mt-1 truncate text-small text-fg-muted">{describe(i) || "default settings"} · synced {ago(i.lastSyncAt)}</p>
                          {phase && <p role="status" className="mt-1 text-small text-fg-muted">{phase === "queued" ? "Waiting to start…" : "Syncing…"}</p>}
                          {canManage && (
                            <div className="mt-3 flex flex-wrap gap-2">
                              <Button variant="secondary" size="sm" icon="refresh" loading={!!phase} disabled={busy} onClick={() => sync(i.id)}>{phase ? "Syncing…" : "Sync now"}</Button>
                              <Button variant="ghost" size="sm" disabled={busy} onClick={() => sync(i.id, true)} title="Re-read the whole history instead of only what changed">Full re-sync</Button>
                              {i.provider === "github" && <Button variant="ghost" size="sm" disabled={busy} onClick={() => editRepos(i)}>Choose repositories</Button>}
                              <Button variant="danger" size="sm" disabled={busy} onClick={() => setRemoving(i)}>Disconnect</Button>
                            </div>
                          )}
                          {i.provider === "github" && (
                            <label className="mt-3 flex items-start gap-2 text-small text-fg-muted">
                              <input type="checkbox" disabled={!canManage || busy} checked={i.config.excludeMergeCommits !== false} onChange={(e) => setMerges(i, e.target.checked)} className="mt-0.5 h-4 w-4 accent-[var(--accent)]" />
                              <span><span className="font-medium text-fg">Do not count merge commits</span>. Applies at once, no re-sync needed.</span>
                            </label>
                          )}
                          {i.status === "error" && i.lastError && <div className="mt-3"><ErrorBox message={i.lastError} /></div>}
                          {i.status === "partial" && i.partialNote && <p className="mt-3 text-small text-fg-muted"><span className="font-medium text-fg">Partly read, so counts may be incomplete.</span> {i.partialNote}</p>}
                          {out && out.ok && (
                            <p role="status" className="mt-3 text-small text-fg-muted">
                              Synced: {Object.entries(out.counts).map(([k, n]) => `${n.toLocaleString()} ${k}`).join(", ") || "nothing new"}.
                              {out.notes.map((n, k) => <span key={k} className="mt-1 block">{n}</span>)}
                            </p>
                          )}
                          {out && !out.ok && <div className="mt-3"><ErrorBox message={out.error} /></div>}
                        </li>
                      );
                    })}
                  </ul>

                  {canManage && !adding && (
                    <div className="mt-auto pt-4">
                      <Button variant={mine.length ? "ghost" : "secondary"} size="sm" icon="plus" onClick={() => setAdding(key)}>{mine.length ? "Connect another" : "Connect"}</Button>
                    </div>
                  )}
                </Card>
              );
            })}
          </div>
        )}

        {adding && (
          <ConnectForm
            provider={adding}
            onCancel={() => setAdding(null)}
            onDone={(id) => {
              setAdding(null);
              void reload().then(() => sync(id, true)); // the first sync reads the history
            }}
          />
        )}

        {editing && (
          <Card title={`Choose repositories${editingFor ? ` · ${editingFor.label}` : ""}`}>
            <div className="space-y-3">
              {editing.loading && <Skeleton variant="text" rows={3} />}
              {editing.error && <ErrorBox message={editing.error} />}
              {!editing.loading && editing.repos.length > 0 && (
                <>
                  <RepoPicker repos={editing.repos} selected={editing.picked} onChange={(next) => setEditing((x) => (x ? { ...x, picked: next } : x))} />
                  <p className="text-small text-fg-muted">Saving re-reads the whole history of the chosen repositories and removes the data of the ones you unticked.</p>
                </>
              )}
              <div className="flex items-center gap-2">
                <Button variant="primary" disabled={busyId === editing.id || editing.loading || editing.picked.length === 0} onClick={saveRepos}>Save and re-sync</Button>
                <Button variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
              </div>
            </div>
          </Card>
        )}

        {items.length > 0 && (
          <Card
            title="Data check"
            hint="is this data right?"
            actions={canManage ? <Button variant="ghost" size="sm" loading={auditing} onClick={runAudit}>{auditing ? "Checking…" : audit ? "Check again" : "Check my data"}</Button> : undefined}
          >
            <p className="text-body text-fg-muted">Re-counts everything directly from ClickUp and GitHub by a different route than the sync uses, then shows how those totals become the numbers on your dashboards. Differences are explained, never hidden. It can take a minute.</p>
            {auditError && <div className="mt-3"><ErrorBox message={auditError} /></div>}
            {audit && (
              <div className="mt-4 space-y-4">
                <p className="text-small text-fg-muted">Checked {new Date(audit.generatedAt).toLocaleString()}</p>
                {audit.sources.map((src) => (
                  <div key={src.integrationId} className="rounded-control bg-surface-2 p-4">
                    <p className="text-body font-medium">{src.label}</p>
                    {src.error && <div className="mt-2"><ErrorBox message={src.error} /></div>}
                    {src.waterfall.length > 0 && (
                      <ul className="mt-3 space-y-1 text-body">
                        {src.waterfall.map((w, i) => (
                          <li key={i} className={`flex items-baseline justify-between gap-4 ${w.kind === "result" ? "border-t border-line pt-1.5 font-medium" : ""}`}>
                            <span className={w.kind === "minus" ? "text-fg-muted" : ""}>
                              {w.kind === "minus" ? "minus " : w.kind === "result" ? "= " : ""}
                              {w.label}
                              {w.note && <span className="block text-small text-fg-muted">{w.note}</span>}
                            </span>
                            <span className="shrink-0 tabular-nums">{w.value.toLocaleString()}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {src.checks.length > 0 && (
                      <ul className="mt-4 space-y-2 border-t border-line pt-3 text-small">
                        {src.checks.map((c, i) => (
                          <li key={i} className="flex gap-3">
                            <span className="mt-0.5 shrink-0" style={{ color: CHECK_ICON[c.status].color }} role="img" aria-label={CHECK_ICON[c.status].label}>
                              <Icon name={CHECK_ICON[c.status].icon} size={16} />
                            </span>
                            <span className="min-w-0 flex-1">
                              {c.label}
                              <span className="block text-fg-muted">{c.live} at the source · {c.stored} stored{c.note ? ` · ${c.note}` : ""}</span>
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {src.examples.map((e, i) => <p key={i} className="mt-2 text-small text-fg-muted">{e}</p>)}
                  </div>
                ))}
              </div>
            )}
          </Card>
        )}

        <p className="text-small leading-relaxed text-fg-muted">
          Tokens are encrypted on the server and never shown again. After the first sync, open People to confirm which GitHub account belongs to which person, then Projects to group repositories.
        </p>
      </div>

      <ConfirmDialog
        open={!!removing}
        title={removing ? `Disconnect ${removing.label}?` : "Disconnect?"}
        body={
          removing?.provider === "github"
            ? "Data already synced stays, but it will stop updating."
            : `Its tasks, and the people who exist only because of ${removing ? PROVIDERS[removing.provider].name : "it"}, are removed from the dashboards. Commits and pull requests are not affected.`
        }
        confirmLabel="Disconnect"
        busy={removeBusy}
        onCancel={() => setRemoving(null)}
        onConfirm={confirmRemove}
      />
    </>
  );
}
