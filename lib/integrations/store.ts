import { randomUUID } from "node:crypto";
import { db, tx } from "../db";
import { authEnabled } from "../auth/config";
import { dataKeyVersion, decrypt, encrypt, hasDataKey, openWithDataKey, sealedKeyVersion, sealWithDataKey } from "../auth/crypto";
import { audit } from "@/modules/audit";
import { isTracker, type Provider } from "./types";

export const DEFAULT_WORKSPACE = "ws_default";

export function ensureWorkspace(id = DEFAULT_WORKSPACE, name = "My workspace") {
  db().prepare("INSERT OR IGNORE INTO workspaces (id, name, created_at) VALUES (?, ?, ?)").run(id, name, Date.now());
  return id;
}

// How a tool token is stored:
//   DATA_KEY set              enc2:<keyVersion>:...   (the dedicated data key; preferred)
//   only AUTH_SECRET set      enc:...                 (older format, key derived from AUTH_SECRET)
//   neither, development      plain:...               (allowed locally, with a warning in the log)
//   neither, production       refused
export const PLAIN_REFUSED = "Refusing to store a tool token unencrypted in production. Set DATA_KEY (32 random bytes: openssl rand -base64 32) and restart.";
const warned = new Set<string>();
const warnOnce = (k: string, msg: string) => {
  if (warned.has(k)) return;
  warned.add(k);
  console.warn(msg);
};

export function seal(v: string): string {
  if (hasDataKey()) return sealWithDataKey(v);
  if (authEnabled()) {
    warnOnce("no-data-key", "[integrations] DATA_KEY is not set: tokens are sealed with a key derived from AUTH_SECRET. Set DATA_KEY.");
    return `enc:${encrypt(v)}`;
  }
  // status 400 so the API guard shows this message instead of a generic error
  if (process.env.NODE_ENV === "production") throw Object.assign(new Error(PLAIN_REFUSED), { status: 400 });
  warnOnce("plain", "[integrations] No DATA_KEY or AUTH_SECRET: storing tool tokens as plain text (development only).");
  return `plain:${v}`;
}

export function open(v: string): string {
  if (v.startsWith("enc2:")) return openWithDataKey(v);
  if (v.startsWith("enc:")) return decrypt(v.slice(4));
  return v.replace(/^plain:/, "");
}

// One-time, idempotent: re-seals every token not yet under the current DATA_KEY (old enc:/plain: values, or enc2 under an
// older key version). Does nothing without DATA_KEY. Tokens that cannot be read are left as they are and counted.
export function resealSecrets(now = Date.now()): { resealed: number; unreadable: number } {
  if (!hasDataKey()) return { resealed: 0, unreadable: 0 };
  const current = dataKeyVersion();
  const rows = db().prepare("SELECT id, workspace_id, secret FROM integrations").all() as { id: string; workspace_id: string; secret: string }[];
  const perWs = new Map<string, { resealed: number; unreadable: number }>();
  const upd = db().prepare("UPDATE integrations SET secret = ? WHERE id = ? AND secret = ?");
  for (const r of rows) {
    if (sealedKeyVersion(r.secret) === current) continue;
    const tally = perWs.get(r.workspace_id) ?? { resealed: 0, unreadable: 0 };
    perWs.set(r.workspace_id, tally);
    try {
      if (Number(upd.run(sealWithDataKey(open(r.secret)), r.id, r.secret).changes)) tally.resealed++;
    } catch {
      tally.unreadable++;
    }
  }
  const total = { resealed: 0, unreadable: 0 };
  for (const [ws, t] of perWs) {
    total.resealed += t.resealed;
    total.unreadable += t.unreadable;
    audit(ws, null, "integrations.secrets_resealed", null, { ...t, keyVersion: current }, now);
  }
  return total;
}

export type IntegrationRow = {
  id: string;
  workspaceId: string;
  provider: Provider;
  label: string;
  config: Record<string, unknown>;
  status: string; // new | ok | partial | error
  lastSyncAt: number | null;
  lastError: string | null;
  partialNote: string | null; // why the last sync was incomplete (status "partial")
};

const rowOf = (r: any): IntegrationRow => ({
  id: r.id,
  workspaceId: r.workspace_id,
  provider: r.provider,
  label: r.label,
  config: JSON.parse(r.config_json || "{}"),
  status: r.status,
  lastSyncAt: r.last_sync_at,
  lastError: r.last_error,
  partialNote: r.partial_note ?? null,
});

export function saveIntegration(i: { workspaceId: string; provider: Provider; label: string; config: Record<string, unknown>; secret: string }): string {
  const existing = db().prepare("SELECT id FROM integrations WHERE workspace_id = ? AND provider = ? AND label = ?").get(i.workspaceId, i.provider, i.label) as { id: string } | undefined;
  if (existing) {
    db().prepare("UPDATE integrations SET config_json = ?, secret = ?, status = 'new', last_error = NULL WHERE id = ?").run(JSON.stringify(i.config), seal(i.secret), existing.id);
    return existing.id;
  }
  const id = randomUUID();
  db()
    .prepare("INSERT INTO integrations (id, workspace_id, provider, label, config_json, secret, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(id, i.workspaceId, i.provider, i.label, JSON.stringify(i.config), seal(i.secret), Date.now());
  return id;
}

// Never includes the secret: this is what goes to the browser.
export const listIntegrations = (workspaceId: string): IntegrationRow[] =>
  (db().prepare("SELECT * FROM integrations WHERE workspace_id = ? ORDER BY created_at").all(workspaceId) as any[]).map(rowOf);

export function getIntegration(id: string, workspaceId: string): (IntegrationRow & { secret: string }) | null {
  const r = db().prepare("SELECT * FROM integrations WHERE id = ? AND workspace_id = ?").get(id, workspaceId) as any;
  if (!r) return null;
  try {
    return { ...rowOf(r), secret: open(r.secret) };
  } catch {
    // saved under a different key: say what to do instead of failing with a cryptic error
    throw new Error("The saved token can no longer be read (the server's DATA_KEY or AUTH_SECRET changed). Reconnect this integration with a fresh token.");
  }
}

// Integrations whose last sync is older than maxAgeMs (or that never synced), across all workspaces. For scheduled syncs.
export const integrationsDueForSync = (now: number, maxAgeMs: number): { id: string; workspaceId: string }[] =>
  (db().prepare("SELECT id, workspace_id FROM integrations WHERE last_sync_at IS NULL OR last_sync_at < ? ORDER BY created_at").all(now - maxAgeMs) as { id: string; workspace_id: string }[]).map(
    (r) => ({ id: r.id, workspaceId: r.workspace_id }),
  );

// Changes settings of a connected tool without touching its token. Only known, validated keys.
export function updateIntegrationConfig(id: string, workspaceId: string, patch: { excludeMergeCommits?: boolean; repos?: string[] }): boolean {
  const row = db().prepare("SELECT provider, config_json FROM integrations WHERE id = ? AND workspace_id = ?").get(id, workspaceId) as { provider: string; config_json: string } | undefined;
  if (!row) return false;
  if (patch.excludeMergeCommits !== undefined && row.provider !== "github") return false; // merge commits are a GitHub notion
  if (patch.repos !== undefined && row.provider !== "github") return false; // the repository list is a GitHub notion
  const next = { ...JSON.parse(row.config_json || "{}"), ...(patch.excludeMergeCommits !== undefined ? { excludeMergeCommits: patch.excludeMergeCommits } : {}), ...(patch.repos !== undefined ? { repos: [...new Set(patch.repos)] } : {}) };
  db().prepare("UPDATE integrations SET config_json = ? WHERE id = ? AND workspace_id = ?").run(JSON.stringify(next), id, workspaceId);
  return true;
}

export type Removed = { tasks: number; people: number };

// Disconnecting a task tracker also removes everything it supplied: its tasks, its accounts, and the people who exist only
// because of it. Leaving them behind would mix the old tool's numbers into the new one's. People the CXO has already
// classified (role, designation or team) are kept: that is the CXO's own input, not tracker data. Commits and pull requests
// are GitHub's and are not touched. When another integration of the same provider is still connected the data is kept,
// since tasks are not recorded per integration.
export function removeIntegration(id: string, workspaceId: string): Removed {
  return tx(() => {
    const d = db();
    const row = d.prepare("SELECT provider FROM integrations WHERE id = ? AND workspace_id = ?").get(id, workspaceId) as { provider: Provider } | undefined;
    if (!row) return { tasks: 0, people: 0 };
    d.prepare("DELETE FROM integrations WHERE id = ? AND workspace_id = ?").run(id, workspaceId);
    const stillConnected = d.prepare("SELECT 1 FROM integrations WHERE workspace_id = ? AND provider = ?").get(workspaceId, row.provider);
    if (!isTracker(row.provider) || stillConnected) return { tasks: 0, people: 0 };
    const tasks = Number(d.prepare("DELETE FROM tasks WHERE workspace_id = ? AND source = ?").run(workspaceId, row.provider).changes);
    d.prepare("DELETE FROM identities WHERE workspace_id = ? AND provider = ?").run(workspaceId, row.provider);
    const people = Number(
      d
        .prepare("DELETE FROM people WHERE workspace_id = ? AND level = 'mid' AND team IS NULL AND role IS NULL AND NOT EXISTS (SELECT 1 FROM identities i WHERE i.person_id = people.id)")
        .run(workspaceId).changes,
    );
    return { tasks, people };
  });
}
