import { promises as fs } from "fs";
import path from "path";
import { storeDb, storeReady } from "../modules/store/db";
import { kvDel, kvGet, kvKeys, kvList, kvPush, kvSet, kvTake } from "../modules/store/kv";

export { upstashSource } from "../modules/store/upstash";

// One small storage interface for the generic things the app remembers (sessions, profiles, secrets, caches).
// Chats, approvals, the action log and digest settings have their own tables (modules/store); this covers the rest.
//
//   sqlite - the store_kv / store_kv_list tables in the platform database. The default everywhere.
//   file   - JSON files under ./data (the old local backend). Only when forced with KV_BACKEND=file.
//   memory - per-process, for the tests (KV_BACKEND=memory).
//
// Upstash Redis is no longer written to. If KV_REST_API_URL / KV_REST_API_TOKEN are still set, its data is copied into
// SQLite once on first use (see modules/store/importer.ts); old local data/ files are copied the same way.
export interface KV {
  readonly kind: "sqlite" | "file" | "memory";
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown, ttlSec?: number): Promise<void>;
  take<T>(key: string): Promise<T | null>; // read and delete in one step, so a value can only be used once
  del(key: string): Promise<void>;
  keys(prefix: string): Promise<string[]>;
  push(key: string, value: unknown, max: number): Promise<void>; // append to a capped list
  list<T>(key: string, n: number): Promise<T[]>; // newest first
  incr(key: string, ttlSec: number): Promise<number>; // atomic counter that expires (used for rate limits)
}

const KEY = /^[A-Za-z0-9][A-Za-z0-9/_-]*$/;
const safe = (key: string) => {
  if (!KEY.test(key) || key.includes("..")) throw new Error(`Invalid storage key: ${key}`);
  return key;
};

// Counters are short-lived and only matter per server, so every backend shares one in-memory implementation.
function counters() {
  const g = globalThis as unknown as { __kvCounters?: Map<string, { n: number; exp: number }> };
  const m = (g.__kvCounters ??= new Map());
  return async (k: string, ttl: number) => {
    const now = Date.now();
    const e = m.get(safe(k));
    if (!e || e.exp < now) {
      m.set(k, { n: 1, exp: now + ttl * 1000 });
      return 1;
    }
    return ++e.n;
  };
}

// ---------- Files (local) ----------
function files(): KV {
  const root = () => path.join(process.cwd(), "data"); // read at use time so tests can change directory
  const fileOf = (k: string) => path.join(root(), ...safe(k).split("/")) + ".json";
  const get = async <T,>(k: string): Promise<T | null> => {
    try {
      return JSON.parse(await fs.readFile(fileOf(k), "utf8")) as T;
    } catch {
      return null;
    }
  };
  const set = async (k: string, v: unknown) => {
    const f = fileOf(k);
    await fs.mkdir(path.dirname(f), { recursive: true });
    await fs.writeFile(f, JSON.stringify(v));
  };
  return {
    kind: "file",
    get,
    set, // ttl is not needed locally: expiry is also checked by whoever reads the value
    take: async (k) => {
      const v = await get(k);
      if (v !== null) await fs.rm(fileOf(k), { force: true });
      return v as never;
    },
    del: async (k) => void (await fs.rm(fileOf(k), { force: true })),
    keys: async (prefix) => {
      const dir = path.join(root(), ...prefix.split("/").filter(Boolean));
      try {
        return (await fs.readdir(dir)).filter((n) => n.endsWith(".json")).map((n) => prefix.replace(/\/?$/, "/") + n.slice(0, -5));
      } catch {
        return [];
      }
    },
    push: async (k, v, max) => set(k, [...((await get<unknown[]>(k)) ?? []), v].slice(-max)),
    list: async <T,>(k: string, n: number) => ((await get<T[]>(k)) ?? []).slice(-n).reverse(),
    incr: counters(),
  };
}

// ---------- SQLite (default) ----------
function sqlite(): KV {
  // The database is opened on first use, not when kv() is called.
  const run = async <T,>(fn: (d: ReturnType<typeof storeDb>) => T): Promise<T> => {
    await storeReady();
    return fn(storeDb());
  };
  return {
    kind: "sqlite",
    get: <T,>(k: string) => run((d) => kvGet<T>(d, safe(k))),
    set: (k, v, ttl) => run((d) => kvSet(d, safe(k), v, ttl)),
    take: <T,>(k: string) => run((d) => kvTake<T>(d, safe(k))),
    del: (k) => run((d) => kvDel(d, safe(k))),
    keys: (prefix) => run((d) => kvKeys(d, prefix)),
    push: (k, v, max) => run((d) => kvPush(d, safe(k), v, max)),
    list: <T,>(k: string, n: number) => run((d) => kvList<T>(d, safe(k), n)),
    incr: counters(),
  };
}

// ---------- Memory (tests) ----------
function memory(): KV {
  const g = globalThis as unknown as { __kvMem?: { kv: Map<string, { v: string; exp?: number }>; lists: Map<string, string[]> } };
  const m = (g.__kvMem ??= { kv: new Map(), lists: new Map() }); // survives hot reloads
  const live = (k: string) => {
    const e = m.kv.get(safe(k));
    if (e?.exp && e.exp < Date.now()) {
      m.kv.delete(k);
      return undefined;
    }
    return e;
  };
  return {
    kind: "memory",
    get: async <T,>(k: string) => (live(k) ? (JSON.parse(live(k)!.v) as T) : null),
    set: async (k, v, ttl) => void m.kv.set(safe(k), { v: JSON.stringify(v), exp: ttl ? Date.now() + ttl * 1000 : undefined }),
    take: async <T,>(k: string) => {
      const e = live(k);
      m.kv.delete(k);
      return e ? (JSON.parse(e.v) as T) : null;
    },
    del: async (k) => void m.kv.delete(safe(k)),
    keys: async (prefix) => [...m.kv.keys()].filter((k) => k.startsWith(prefix) && live(k)),
    push: async (k, v, max) => void m.lists.set(safe(k), [JSON.stringify(v), ...(m.lists.get(k) ?? [])].slice(0, max)),
    list: async <T,>(k: string, n: number) => (m.lists.get(k) ?? []).slice(0, n).map((s: string) => JSON.parse(s) as T),
    incr: counters(),
  };
}

let chosen: KV | undefined;
export function kv(): KV {
  if (chosen) return chosen;
  const forced = process.env.KV_BACKEND;
  if (forced === "memory") chosen = memory();
  else if (forced === "file") chosen = files();
  else chosen = sqlite();
  return chosen;
}
