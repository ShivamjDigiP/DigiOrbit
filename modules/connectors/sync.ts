import { db } from "@/lib/db";
import { envAllowedDomains } from "@/lib/platform/auth";
import { getOrg } from "@/modules/identity/members";
import { enqueue, registerHandler, type Job } from "@/modules/jobs";
import { ADAPTERS } from "./adapters";
import type { SyncInput } from "./adapters/types";
import { getAccount, recordSync, type AccountRow } from "./accounts";
import { connectorDeps } from "./deps";
import { ConnectorError, freshAccessToken } from "./oauth";
import { CONNECTORS, isConfigured } from "./registry";
import { calendarSink } from "./sinks";
import type { AdapterDeps } from "./adapters/types";
import type { DataCheckResult } from "./types";

// Syncing one connector account, as a job ("connector.sync", payload { accountId }), and queuing the due ones.
export const CONNECTOR_SYNC = "connector.sync";
const MIN = 60_000;

export type ConnectorSyncResult = {
  ok: boolean;
  skipped?: "missing" | "paused" | "not_configured" | "needs_reconnect";
  counts?: Record<string, number>;
  notes?: string[];
  error?: string;
  reconnect?: boolean;
  check?: DataCheckResult | null;
};

// The org's own e-mail domains: what makes a meeting "internal".
export const orgDomains = (workspaceId: string): string[] => [...new Set([...(getOrg(workspaceId)?.joinDomains ?? []), ...envAllowedDomains()])].sort();

const internalDomainsOf = (a: AccountRow) => [...new Set([...orgDomains(a.workspaceId), ...(a.clientTag || !a.externalDomain ? [] : [a.externalDomain])])].sort();

export async function syncAccount(workspaceId: string, accountId: string, over: Partial<AdapterDeps> = {}): Promise<ConnectorSyncResult> {
  const deps = connectorDeps(over);
  const a = getAccount(workspaceId, accountId);
  // an unlinked account has no row: a sync that was already queued finds nothing and collects nothing
  if (!a) return { ok: true, skipped: "missing" };
  const def = CONNECTORS[a.connector];
  if (a.status === "paused") return { ok: true, skipped: "paused" };
  if (!isConfigured(def, deps.env)) return { ok: true, skipped: "not_configured" };
  if (a.status === "error") return { ok: false, skipped: "needs_reconnect", error: a.lastError ?? "Reconnect this account.", reconnect: true };
  const adapter = ADAPTERS[a.connector];
  try {
    const token = await freshAccessToken(a, def, { fetch: deps.fetch, now: deps.now }, deps.env);
    const input: SyncInput = { account: a, def, token, deps, internalDomains: internalDomainsOf(a) };
    const out = await adapter.sync(input);
    // unlinked while this run was reading: drop what was read
    const still = getAccount(workspaceId, accountId);
    if (!still) return { ok: true, skipped: "missing" };
    const notes = [...out.notes];
    const ref = { workspaceId: a.workspaceId, accountId: a.id, personId: a.personId, connector: a.connector, clientTag: a.clientTag };
    if (out.events || out.removedIds) {
      const sink = calendarSink();
      if (sink) {
        if (out.events) sink.upsertEvents(ref, out.events); // also when empty: the calendar is then known as synced, with no meetings
        if (out.removedIds?.length) sink.removeEvents(ref, out.removedIds);
      } else notes.push("The calendar store is not connected yet, so meetings were counted but not saved.");
    }
    let check: DataCheckResult | null = null;
    if (adapter.dataCheck) {
      try {
        check = await adapter.dataCheck(input, out);
      } catch {
        check = { ok: false, message: "The Data check could not run this time.", checkedAt: deps.now };
      }
    }
    recordSync(a.id, { ok: true, cursor: out.cursor, check, now: deps.now });
    return { ok: true, counts: out.counts, notes, check };
  } catch (e) {
    const reconnect = e instanceof ConnectorError && e.reconnect;
    const message = e instanceof ConnectorError ? e.message : "The sync did not finish. It will try again.";
    recordSync(a.id, { ok: false, error: message, needsReconnect: reconnect, now: deps.now });
    return { ok: false, error: message, reconnect };
  }
}

export function registerConnectorJobs() {
  registerHandler(CONNECTOR_SYNC, async (job: Job) => {
    const { accountId } = job.payload as { accountId: string };
    const r = await syncAccount(job.workspaceId, accountId);
    if (!r.ok && !r.reconnect) throw new Error(r.error ?? "The sync failed."); // retried with backoff; a reconnect is not retried
    return r;
  });
}
registerConnectorJobs();

export const syncDedupeKey = (accountId: string) => `connector.sync:${accountId}`;

export const enqueueAccountSync = (workspaceId: string, accountId: string, opts: { now?: number; maxAttempts?: number } = {}) =>
  enqueue(workspaceId, CONNECTOR_SYNC, { accountId }, { dedupeKey: syncDedupeKey(accountId), maxAttempts: opts.maxAttempts ?? 3, now: opts.now });

// Queues a sync for every active account not synced within its connector's interval. An account that already had a job in that
// window (one that keeps failing, say) is skipped, so a broken token is not retried every few minutes. Called by the worker.
export function scheduleConnectorSyncs(now = Date.now(), env: NodeJS.ProcessEnv = process.env): string[] {
  const queued: string[] = [];
  const recent = db().prepare("SELECT 1 FROM jobs WHERE workspace_id = ? AND kind = ? AND json_extract(payload_json, '$.accountId') = ? AND created_at > ? LIMIT 1");
  const rows = db().prepare("SELECT id, workspace_id, connector, last_sync_at, created_at FROM connector_accounts WHERE status = 'active'").all() as { id: string; workspace_id: string; connector: keyof typeof CONNECTORS; last_sync_at: number | null; created_at: number }[];
  for (const r of rows) {
    const def = CONNECTORS[r.connector];
    if (!def?.syncEveryMinutes || !isConfigured(def, env)) continue;
    const window = def.syncEveryMinutes * MIN;
    if (now - (r.last_sync_at ?? r.created_at) < window) continue;
    if (recent.get(r.workspace_id, CONNECTOR_SYNC, r.id, now - window)) continue;
    const j = enqueueAccountSync(r.workspace_id, r.id, { now });
    if (!j.deduped) queued.push(j.id);
  }
  return queued;
}
