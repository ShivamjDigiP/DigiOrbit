import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { SESSION_TTL_SEC } from "@/lib/auth/config";
import { addAudit, capAudit, type AuditRow } from "./audit";
import { putChatRow, type ChatRow } from "./chats";
import { putDigestRow, type DigestRow } from "./digests";
import { splitKey } from "./keys";
import { kvPush, kvSet } from "./kv";
import { pendingAlive, putPending, type PendingRow } from "./pending";
import { upstashSource, type LegacyEntry } from "./upstash";

// One-time copy of the old KV data (JSON files under data/, and Upstash Redis when configured) into the store tables.
// Idempotent: each source is recorded in store_imports when done and never runs again; rows that already exist are
// left alone. The old files are never deleted or changed.
export const FILES_IMPORT = "kv-files-v1";
export const UPSTASH_IMPORT = "kv-upstash-v1";

const KEY = /^[A-Za-z0-9][A-Za-z0-9/_-]*$/;
const CHAT_ID = /^[A-Za-z0-9-]{8,64}$/;
const SKIP = new Set(["health/ping"]);

export type ImportResult = { name: string; ran: boolean; counts: Record<string, number> };

// Every JSON file under dataDir, as the key the file backend stored it under ("u/1/chats/abc.json" -> "u/1/chats/abc").
export function readKvFiles(dataDir: string): LegacyEntry[] {
  if (!existsSync(dataDir)) return [];
  const out: LegacyEntry[] = [];
  const walk = (dir: string, parts: string[]) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      if (ent.isDirectory()) walk(path.join(dir, ent.name), [...parts, ent.name]);
      else if (ent.isFile() && ent.name.endsWith(".json")) {
        const key = [...parts, ent.name.slice(0, -5)].join("/");
        if (!KEY.test(key) || key.includes("..")) continue;
        try {
          out.push({ key, value: JSON.parse(readFileSync(path.join(dir, ent.name), "utf8")) });
        } catch {
          // unreadable or not JSON: skip, the file stays where it is
        }
      }
    }
  };
  walk(dataDir, []);
  return out;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isAudit = (v: unknown): v is AuditRow => isObj(v) && typeof v.at === "string" && typeof v.event === "string" && typeof v.tool === "string" && typeof v.summary === "string";

function apply(d: DatabaseSync, e: LegacyEntry, now: number, counts: Record<string, number>, touchedAudit: Set<string>) {
  const bump = (k: string) => (counts[k] = (counts[k] ?? 0) + 1);
  if (SKIP.has(e.key) || e.value === null || e.value === undefined) return;
  if (e.expiresAt && e.expiresAt < now) return;
  const { user, rest } = splitKey(e.key);
  let m: RegExpExecArray | null;

  if (rest === "audit" && Array.isArray(e.value)) {
    for (const a of e.value) {
      if (!isAudit(a)) continue;
      addAudit(d, user, { at: a.at, event: a.event, tool: a.tool, summary: a.summary, detail: typeof a.detail === "string" ? a.detail : undefined });
      bump("audit");
    }
    touchedAudit.add(user);
  } else if ((m = /^chats\/(.+)$/.exec(rest)) && CHAT_ID.test(m[1]) && isObj(e.value)) {
    const c = e.value as Partial<ChatRow>;
    const at = typeof c.updatedAt === "string" ? c.updatedAt : new Date(now).toISOString();
    putChatRow(d, user, {
      id: m[1],
      title: typeof c.title === "string" ? c.title : "Chat",
      createdAt: typeof c.createdAt === "string" ? c.createdAt : at,
      updatedAt: at,
      bubbles: Array.isArray(c.bubbles) ? c.bubbles : [],
      history: Array.isArray(c.history) ? c.history : [],
      outcomes: isObj(c.outcomes) ? c.outcomes : {},
    }, true);
    bump("chats");
  } else if ((m = /^pending\/(.+)$/.exec(rest)) && isObj(e.value)) {
    const p = e.value as PendingRow;
    if (typeof p.createdAt === "number" && typeof p.tool === "string" && pendingAlive(p.createdAt, now)) {
      putPending(d, user, { id: m[1], tool: p.tool, args: p.args, summary: String(p.summary ?? ""), details: p.details, createdAt: p.createdAt }, true);
      bump("pending");
    }
  } else if (user === "local" && (m = /^digest\/([^/]+)$/.exec(rest)) && isObj(e.value)) {
    const r = e.value as DigestRow;
    putDigestRow(d, { ...r, userId: m[1], subs: Array.isArray(r.subs) ? r.subs : [], createdAt: r.createdAt ?? new Date(now).toISOString() }, true);
    bump("digests");
  } else if (e.list && Array.isArray(e.value)) {
    for (const v of e.value) kvPush(d, e.key, v, 1000, now);
    bump("lists");
  } else {
    let expiresAt = e.expiresAt ?? null;
    // Sessions had no expiry in the file backend: give them the normal lifetime from when they were created.
    if (expiresAt === null && user === "local" && rest.startsWith("session/") && isObj(e.value) && typeof e.value.createdAt === "number") {
      expiresAt = e.value.createdAt + SESSION_TTL_SEC * 1000;
      if (expiresAt < now) return;
    }
    kvSet(d, e.key, e.value, undefined, { onlyIfMissing: true, expiresAt, now });
    bump("kv");
  }
}

const done = (d: DatabaseSync, name: string) => !!d.prepare("SELECT 1 FROM store_imports WHERE name = ?").get(name);

// Copies the entries in one transaction and records the import. Returns ran: false when it had already run.
export function importEntries(d: DatabaseSync, name: string, entries: LegacyEntry[], now = Date.now()): ImportResult {
  d.exec("BEGIN IMMEDIATE");
  try {
    if (done(d, name)) {
      d.exec("COMMIT");
      return { name, ran: false, counts: {} };
    }
    const counts: Record<string, number> = {};
    const touchedAudit = new Set<string>();
    for (const e of entries) apply(d, e, now, counts, touchedAudit);
    for (const u of touchedAudit) capAudit(d, u);
    d.prepare("INSERT INTO store_imports (name, done_at, detail_json) VALUES (?, ?, ?)").run(name, now, JSON.stringify(counts));
    d.exec("COMMIT");
    return { name, ran: true, counts };
  } catch (e) {
    d.exec("ROLLBACK");
    throw e;
  }
}

export async function importLegacyKv(d: DatabaseSync, opts: { dataDir: string; upstash?: { url: string; token: string }; now?: number }): Promise<ImportResult[]> {
  const now = opts.now ?? Date.now();
  const out: ImportResult[] = [];
  if (!done(d, FILES_IMPORT)) out.push(importEntries(d, FILES_IMPORT, readKvFiles(opts.dataDir), now));
  if (opts.upstash && !done(d, UPSTASH_IMPORT)) {
    const entries = await upstashSource(opts.upstash.url, opts.upstash.token).entries(now);
    out.push(importEntries(d, UPSTASH_IMPORT, entries, now));
  }
  return out;
}

export function importsDone(d: DatabaseSync): { name: string; doneAt: number; counts: Record<string, number> }[] {
  return (d.prepare("SELECT name, done_at, detail_json FROM store_imports ORDER BY done_at").all() as { name: string; done_at: number; detail_json: string }[]).map((r) => ({
    name: r.name,
    doneAt: r.done_at,
    counts: JSON.parse(r.detail_json),
  }));
}
