import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { db, openDb } from "@/lib/db";
import { importLegacyKv } from "./importer";

// The one store: chats, approvals, the action log, digest settings and the rest of the old KV data live in SQLite.
// KV_BACKEND=memory (the tests) gives a private in-memory database instead of the shared file.
const g = globalThis as unknown as { __storeMemDb?: DatabaseSync; __storeImport?: Promise<void> };

export const memoryMode = () => process.env.KV_BACKEND === "memory";

export function storeDb(): DatabaseSync {
  if (memoryMode()) return (g.__storeMemDb ??= openDb(":memory:"));
  return db();
}

// Wait for this before the first read or write: copies old KV files (and Upstash, when configured) in once.
// Import errors are logged, never thrown: the app keeps working and the import is tried again on the next start.
export function storeReady(): Promise<void> {
  if (memoryMode() || process.env.PLATFORM_DB === ":memory:" || process.env.STORE_IMPORT === "off") return Promise.resolve();
  return (g.__storeImport ??= importLegacyKv(storeDb(), { dataDir: path.join(process.cwd(), "data"), upstash: upstashEnv() })
    .then(() => undefined)
    .catch((e) => console.error("[store] import of old data failed:", (e as Error).message)));
}

export function upstashEnv(): { url: string; token: string } | undefined {
  const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url, token } : undefined;
}

export { splitKey } from "./keys";
