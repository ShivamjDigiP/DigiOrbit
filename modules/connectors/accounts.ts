import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { open, seal } from "@/lib/integrations/store";
import { audit } from "@/modules/audit";
import { ConnectorError } from "./oauth";
import { CONNECTORS, CONNECTOR_IDS, connectorDef, isConfigured, type ConnectorDef } from "./registry";
import { calendarSink, purgeHooks } from "./sinks";
import type { AccountSettings, AccountView, ConnectorId, DataCheckResult, Health } from "./types";

// Connector accounts: the rows in connector_accounts, their sealed tokens, health, and unlinking.
// Tokens are only ever read by server code through accountTokens(); AccountView (what routes return) has none.
export type Tokens = { access: string; refresh?: string; expiresAt?: number };
export type Deps = { fetch?: typeof fetch; now?: number };

export type AccountRow = {
  id: string; workspaceId: string; personId: string | null; connector: ConnectorId; status: "active" | "paused" | "error"; externalId: string; externalDomain: string | null;
  label: string | null; clientTag: string | null; tokensSealed: string | null; scopes: string; settings: AccountSettings; cursor: Record<string, unknown> | null;
  lastSyncAt: number | null; lastOkAt: number | null; lastError: string | null; check: DataCheckResult | null; createdBy: string | null; createdAt: number; updatedAt: number;
};

type Raw = {
  id: string; workspace_id: string; person_id: string | null; connector: ConnectorId; status: "active" | "paused" | "error"; external_id: string; external_domain: string | null; label: string | null;
  client_tag: string | null; tokens_sealed: string | null; scopes: string; settings_json: string; cursor_json: string | null; last_sync_at: number | null; last_ok_at: number | null;
  last_error: string | null; last_check_json: string | null; created_by: string | null; created_at: number; updated_at: number;
};

const parse = <T,>(s: string | null | undefined, fallback: T): T => {
  try {
    return s ? (JSON.parse(s) as T) : fallback;
  } catch {
    return fallback;
  }
};

const rowOf = (r: Raw): AccountRow => ({
  id: r.id, workspaceId: r.workspace_id, personId: r.person_id, connector: r.connector, status: r.status, externalId: r.external_id, externalDomain: r.external_domain, label: r.label,
  clientTag: r.client_tag, tokensSealed: r.tokens_sealed, scopes: r.scopes, settings: parse<AccountSettings>(r.settings_json, {}), cursor: parse<Record<string, unknown> | null>(r.cursor_json, null),
  lastSyncAt: r.last_sync_at, lastOkAt: r.last_ok_at, lastError: r.last_error, check: parse<DataCheckResult | null>(r.last_check_json, null), createdBy: r.created_by, createdAt: r.created_at, updatedAt: r.updated_at,
});

// Always scoped to the org: an account id from another org reads as "not found".
export const getAccount = (workspaceId: string, id: string): AccountRow | null => {
  const r = db().prepare("SELECT * FROM connector_accounts WHERE id = ? AND workspace_id = ?").get(id, workspaceId) as Raw | undefined;
  return r ? rowOf(r) : null;
};

export function listAccounts(workspaceId: string, opts: { connector?: ConnectorId; personId?: string | null } = {}): AccountRow[] {
  const where = ["workspace_id = ?"];
  const args: (string | null)[] = [workspaceId];
  if (opts.connector) {
    where.push("connector = ?");
    args.push(opts.connector);
  }
  if (opts.personId !== undefined) {
    where.push(opts.personId === null ? "person_id IS NULL" : "person_id = ?");
    if (opts.personId !== null) args.push(opts.personId);
  }
  return (db().prepare(`SELECT * FROM connector_accounts WHERE ${where.join(" AND ")} ORDER BY connector, created_at, id`).all(...args) as Raw[]).map(rowOf);
}

export const connectedConnectors = (workspaceId: string): string[] =>
  (db().prepare("SELECT DISTINCT connector FROM connector_accounts WHERE workspace_id = ?").all(workspaceId) as { connector: string }[]).map((r) => r.connector);

export const accountTokens = (a: Pick<AccountRow, "tokensSealed">): Tokens | null => {
  if (!a.tokensSealed) return null;
  try {
    return JSON.parse(open(a.tokensSealed)) as Tokens;
  } catch {
    return null;
  }
};

export const saveTokens = (accountId: string, t: Tokens, now = Date.now()) =>
  void db().prepare("UPDATE connector_accounts SET tokens_sealed = ?, updated_at = ? WHERE id = ?").run(seal(JSON.stringify(t)), now, accountId);

export type UpsertInput = {
  workspaceId: string; personId: string | null; connector: ConnectorId; externalId: string; externalDomain?: string | null; label?: string | null; clientTag?: string | null;
  tokens: Tokens; scopes?: string; settings?: AccountSettings; createdBy: string | null; now?: number;
};

// Connecting the same account again refreshes its tokens and clears an error, instead of making a second row.
export function upsertAccount(i: UpsertInput): AccountRow {
  const now = i.now ?? Date.now();
  const d = db();
  const existing = d.prepare("SELECT id FROM connector_accounts WHERE workspace_id = ? AND connector = ? AND COALESCE(person_id, '') = ? AND external_id = ?").get(i.workspaceId, i.connector, i.personId ?? "", i.externalId) as { id: string } | undefined;
  const sealed = seal(JSON.stringify(i.tokens));
  if (i.connector === "slack" && i.personId === null) {
    const other = d.prepare("SELECT 1 FROM connector_accounts WHERE connector = 'slack' AND person_id IS NULL AND external_id = ? AND workspace_id != ?").get(i.externalId, i.workspaceId);
    if (other) throw new ConnectorError("This Slack workspace is already connected to another organisation.", false, 409);
  }
  if (existing) {
    d.prepare("UPDATE connector_accounts SET tokens_sealed = ?, status = 'active', last_error = NULL, external_domain = COALESCE(?, external_domain), label = COALESCE(?, label), client_tag = COALESCE(?, client_tag), scopes = ?, updated_at = ? WHERE id = ?").run(
      sealed, i.externalDomain ?? null, i.label ?? null, i.clientTag ?? null, i.scopes ?? "", now, existing.id,
    );
    return getAccount(i.workspaceId, existing.id)!;
  }
  const id = randomUUID();
  d.prepare(
    "INSERT INTO connector_accounts (id, workspace_id, person_id, connector, status, external_id, external_domain, label, client_tag, tokens_sealed, scopes, settings_json, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(id, i.workspaceId, i.personId, i.connector, i.externalId, i.externalDomain ?? null, i.label ?? i.externalDomain ?? null, i.clientTag ?? null, sealed, i.scopes ?? "", JSON.stringify(i.settings ?? {}), i.createdBy, now, now);
  return getAccount(i.workspaceId, id)!;
}

export const SETTINGS_KEYS = ["channelId", "postHighlights", "activityCounts", "kudosEmoji", "projectIds", "mirrorTags"] as const;

// Only known keys with the right type are kept. Anything else (for example a "storeTitles" flag) is dropped here.
export function cleanSettings(raw: unknown): AccountSettings {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out: AccountSettings = {};
  if (typeof o.channelId === "string" && /^[A-Z0-9]{3,32}$/i.test(o.channelId.trim())) out.channelId = o.channelId.trim();
  if (typeof o.postHighlights === "boolean") out.postHighlights = o.postHighlights;
  if (typeof o.activityCounts === "boolean") out.activityCounts = o.activityCounts;
  if (typeof o.mirrorTags === "boolean") out.mirrorTags = o.mirrorTags;
  if (typeof o.kudosEmoji === "string" && /^[a-z0-9_+-]{1,40}$/i.test(o.kudosEmoji.trim().replace(/^:|:$/g, ""))) out.kudosEmoji = o.kudosEmoji.trim().replace(/^:|:$/g, "").toLowerCase();
  if (Array.isArray(o.projectIds)) out.projectIds = [...new Set(o.projectIds.filter((p): p is string => typeof p === "string" && /^[0-9A-Za-z_-]{1,40}$/.test(p)))].slice(0, 50);
  return out;
}

export function updateSettings(a: AccountRow, patch: { settings?: unknown; label?: unknown; clientTag?: unknown; status?: unknown }, now = Date.now()): AccountRow {
  const settings = patch.settings === undefined ? a.settings : { ...a.settings, ...cleanSettings(patch.settings) };
  const label = typeof patch.label === "string" ? patch.label.trim().slice(0, 60) || null : a.label;
  const clientTag = patch.clientTag === null ? null : typeof patch.clientTag === "string" ? patch.clientTag.trim().slice(0, 60) || null : a.clientTag;
  // switching message counts off removes the counts already kept (as switching titles off removes titles), not only stops new ones
  if (a.settings.activityCounts && settings.activityCounts === false) {
    const removed = Number(db().prepare("DELETE FROM connector_activity WHERE account_id = ? AND connector = 'slack'").run(a.id).changes);
    audit(a.workspaceId, null, "connector.activity_counts_deleted", { kind: "connector_account", id: a.id }, { connector: a.connector, rowsRemoved: removed }, now);
  }
  const status = patch.status === "paused" || patch.status === "active" ? patch.status : a.status;
  db().prepare("UPDATE connector_accounts SET settings_json = ?, label = ?, client_tag = ?, status = ?, last_error = CASE WHEN ? = 'active' AND status = 'paused' THEN NULL ELSE last_error END, updated_at = ? WHERE id = ?").run(
    JSON.stringify(settings), label, clientTag, status, status, now, a.id,
  );
  return getAccount(a.workspaceId, a.id)!;
}

// ---- Health -----------------------------------------------------------------------------------------------------------
const HOUR = 3_600_000;

export function accountHealth(a: AccountRow, now = Date.now(), env: NodeJS.ProcessEnv = process.env): Health {
  const def = CONNECTORS[a.connector];
  if (!isConfigured(def, env)) return { state: "not_configured", message: `${def.label} is not set up on this server, so nothing is being collected.` };
  if (a.status === "paused") return { state: "paused", message: "Paused. Nothing is collected until it is resumed." };
  if (a.status === "error" || a.lastError) return { state: "needs_attention", message: a.lastError || "The last sync did not work. Reconnect it." };
  if (a.check && !a.check.ok) return { state: "needs_attention", message: a.check.message };
  if (def.syncEveryMinutes) {
    const limit = Math.max(24 * HOUR, 3 * def.syncEveryMinutes * 60_000);
    const since = a.lastOkAt ?? a.createdAt;
    if (now - since > limit) return { state: "needs_attention", message: a.lastOkAt ? "It has not synced for over a day. Try Sync now, or reconnect it." : "It has not synced yet. Try Sync now." };
  }
  return { state: "healthy", message: a.lastOkAt ? "Working. Last synced successfully." : "Connected. The first sync is queued." };
}

// One connector's overall health from its accounts: needs attention beats paused beats healthy.
export function connectorHealth(def: ConnectorDef, accounts: AccountRow[], now = Date.now(), env: NodeJS.ProcessEnv = process.env): Health {
  if (!isConfigured(def, env)) return { state: "not_configured", message: `${def.label} is not set up on this server yet. An admin needs to register the app and add its keys.` };
  if (!accounts.length) return { state: "not_connected", message: def.scope === "person" ? "Not connected. Connect your account to start." : "Not connected yet. An admin can connect it." };
  const hs = accounts.map((a) => accountHealth(a, now, env));
  const bad = hs.find((h) => h.state === "needs_attention");
  if (bad) return bad;
  const paused = hs.find((h) => h.state === "paused");
  if (paused && hs.every((h) => h.state === "paused")) return paused;
  return hs.find((h) => h.state === "healthy") ?? hs[0];
}

export const viewOf = (a: AccountRow, now = Date.now()): AccountView => ({
  id: a.id, connector: a.connector, personId: a.personId, status: a.status, label: a.label, domain: a.externalDomain, clientTag: a.clientTag, settings: a.settings,
  lastSyncAt: a.lastSyncAt, lastOkAt: a.lastOkAt, lastError: a.lastError, check: a.check, health: accountHealth(a, now), createdAt: a.createdAt,
});

// ---- Run outcome ------------------------------------------------------------------------------------------------------
export function recordSync(id: string, o: { ok: boolean; cursor?: Record<string, unknown> | null; error?: string | null; check?: DataCheckResult | null; needsReconnect?: boolean; now?: number }) {
  const now = o.now ?? Date.now();
  const d = db();
  if (o.ok) {
    d.prepare("UPDATE connector_accounts SET last_sync_at = ?, last_ok_at = ?, last_error = NULL, status = CASE WHEN status = 'error' THEN 'active' ELSE status END, cursor_json = COALESCE(?, cursor_json), last_check_json = COALESCE(?, last_check_json), updated_at = ? WHERE id = ?").run(
      now, now, o.cursor === undefined ? null : JSON.stringify(o.cursor), o.check ? JSON.stringify(o.check) : null, now, id,
    );
  } else {
    d.prepare("UPDATE connector_accounts SET last_sync_at = ?, last_error = ?, status = CASE WHEN ? = 1 THEN 'error' ELSE status END, updated_at = ? WHERE id = ?").run(now, (o.error ?? "The sync failed.").slice(0, 300), o.needsReconnect ? 1 : 0, now, id);
  }
}

// ---- Unlinking --------------------------------------------------------------------------------------------------------
// Unlinking removes the account row at once (so a sync already queued finds nothing and does nothing: collection stops within
// one sync), deletes its counts (ON DELETE CASCADE), the calendar module's cached events (sink) and any purge hooks.
// Revoking at the provider is attempted by the caller (revokeAtProvider in oauth.ts) before this runs.
export function purgeAccount(a: AccountRow): { purged: string[] } {
  const purged: string[] = [];
  const ref = { workspaceId: a.workspaceId, accountId: a.id, personId: a.personId, connector: a.connector };
  const sink = calendarSink();
  if (sink) {
    sink.purgeAccount({ ...ref, clientTag: a.clientTag });
    purged.push("calendar events");
  }
  for (const h of purgeHooks()) h(ref);
  db().prepare("DELETE FROM connector_accounts WHERE id = ? AND workspace_id = ?").run(a.id, a.workspaceId); // connector_activity goes with it
  purged.push("counts");
  return { purged };
}

export function recordUnlink(a: AccountRow, actorUserId: string | null, purged: string[], revoked: boolean, now = Date.now()) {
  audit(a.workspaceId, actorUserId, "connector.unlinked", { kind: "connector_account", id: a.id }, { connector: a.connector, personId: a.personId, purged, revokedAtProvider: revoked }, now);
}

export const accountConnectorDef = (a: Pick<AccountRow, "connector">) => connectorDef(a.connector)!;
export const knownConnectors = CONNECTOR_IDS;
