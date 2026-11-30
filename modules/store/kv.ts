import type { DatabaseSync } from "node:sqlite";
import { splitKey } from "./keys";

// SQL behind the generic key/value calls (sessions, profiles, settings, secrets, caches, sync reports).
type Raw = { value_json: string; expires_at: number | null };
const alive = (r: Raw | undefined, now: number) => !!r && (r.expires_at === null || r.expires_at >= now);

export function kvGet<T>(d: DatabaseSync, key: string, now = Date.now()): T | null {
  const r = d.prepare("SELECT value_json, expires_at FROM store_kv WHERE key = ?").get(key) as Raw | undefined;
  if (!r) return null;
  if (!alive(r, now)) {
    d.prepare("DELETE FROM store_kv WHERE key = ? AND expires_at < ?").run(key, now);
    return null;
  }
  return JSON.parse(r.value_json) as T;
}

export function kvSet(d: DatabaseSync, key: string, value: unknown, ttlSec?: number, opts: { onlyIfMissing?: boolean; expiresAt?: number | null; now?: number } = {}) {
  const now = opts.now ?? Date.now();
  const exp = opts.expiresAt !== undefined ? opts.expiresAt : ttlSec ? now + ttlSec * 1000 : null;
  d.prepare(
    `INSERT INTO store_kv (key, user_key, value_json, expires_at, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (key) DO ${opts.onlyIfMissing ? "NOTHING" : "UPDATE SET value_json = excluded.value_json, expires_at = excluded.expires_at, updated_at = excluded.updated_at"}`,
  ).run(key, splitKey(key).user, JSON.stringify(value ?? null), exp, now);
}

export function kvTake<T>(d: DatabaseSync, key: string, now = Date.now()): T | null {
  const r = d.prepare("DELETE FROM store_kv WHERE key = ? RETURNING value_json, expires_at").get(key) as Raw | undefined;
  return alive(r, now) ? (JSON.parse(r!.value_json) as T) : null;
}

export function kvDel(d: DatabaseSync, key: string) {
  d.prepare("DELETE FROM store_kv WHERE key = ?").run(key);
}

// All live keys starting with prefix (any depth, like the Redis and memory backends).
export function kvKeys(d: DatabaseSync, prefix: string, now = Date.now()): string[] {
  const rows = d
    .prepare("SELECT key FROM store_kv WHERE substr(key, 1, ?) = ? AND (expires_at IS NULL OR expires_at >= ?) ORDER BY key")
    .all(prefix.length, prefix, now) as { key: string }[];
  return rows.map((r) => r.key);
}

export function kvPush(d: DatabaseSync, key: string, value: unknown, max: number, now = Date.now()) {
  d.prepare("INSERT INTO store_kv_list (key, user_key, value_json, created_at) VALUES (?, ?, ?, ?)").run(key, splitKey(key).user, JSON.stringify(value ?? null), now);
  d.prepare("DELETE FROM store_kv_list WHERE key = ? AND id NOT IN (SELECT id FROM store_kv_list WHERE key = ? ORDER BY id DESC LIMIT ?)").run(key, key, max);
}

// Newest first.
export function kvList<T>(d: DatabaseSync, key: string, n: number): T[] {
  const rows = d.prepare("SELECT value_json FROM store_kv_list WHERE key = ? ORDER BY id DESC LIMIT ?").all(key, n) as { value_json: string }[];
  return rows.map((r) => JSON.parse(r.value_json) as T);
}
