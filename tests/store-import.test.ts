import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { openDb } from "../lib/db";
import { FILES_IMPORT, UPSTASH_IMPORT, importLegacyKv, importsDone, readKvFiles } from "../modules/store/importer";
import { getChatRow, listChatRows } from "../modules/store/chats";
import { listAuditRows } from "../modules/store/audit";
import { getDigestRow } from "../modules/store/digests";
import { takePending } from "../modules/store/pending";
import { kvGet, kvList } from "../modules/store/kv";

// The one-time copy of old KV data (data/** JSON files, and Upstash) into the store tables.
const NOW = Date.UTC(2026, 10, 27, 12);
const tmp = mkdtempSync(path.join(tmpdir(), "store-import-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
afterEach(() => vi.unstubAllGlobals());

function dataDir(files: Record<string, unknown>) {
  const dir = mkdtempSync(path.join(tmp, "data-"));
  for (const [rel, v] of Object.entries(files)) {
    const f = path.join(dir, rel);
    mkdirSync(path.dirname(f), { recursive: true });
    writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v));
  }
  return dir;
}

const CHAT = "7f49999e-8a7d-4632-900f-6377e9567764";
const chat = (title: string) => ({ id: CHAT, title, createdAt: "2026-11-01T00:00:00Z", updatedAt: "2026-11-02T00:00:00Z", bubbles: [{ role: "user", text: title }], history: [], outcomes: {} });
const auditEntry = (n: number) => ({ at: `2026-11-0${n}T00:00:00Z`, event: "executed", tool: "update_task", summary: `s${n}` });

const legacy = {
  [`chats/${CHAT}.json`]: chat("local chat"),
  [`u/106891960/chats/${CHAT}.json`]: chat("signed-in chat"),
  "u/106891960/audit.json": [auditEntry(1), auditEntry(2)], // the file backend kept lists oldest first
  "u/106891960/pending/11111111-1111-1111-1111-111111111111.json": { id: "x", tool: "update_task", args: { a: 1 }, summary: "Live", createdAt: NOW - 60_000 },
  "u/106891960/pending/22222222-2222-2222-2222-222222222222.json": { id: "y", tool: "update_task", args: {}, summary: "Old", createdAt: NOW - 3_600_000 },
  "u/106891960/profile.json": { name: "Asha" },
  "u/106891960/connections/cache/local.json": [{ id: "c1" }],
  "digest/106891960.json": { userId: "106891960", name: "Asha", scheme: "raw", hour: 9, tz: "Asia/Kolkata", weekdaysOnly: true, createdAt: "2026-10-01T00:00:00Z", subs: [{ endpoint: "https://push.example/1", keys: { p256dh: "p", auth: "a" }, createdAt: "2026-10-01T00:00:00Z" }] },
  "session/live.json": { userId: "1", createdAt: NOW - 86_400_000 },
  "session/expired.json": { userId: "1", createdAt: NOW - 90 * 86_400_000 },
  "settings.json": { readOnly: true },
  "health/ping.json": { probe: "1" },
  "broken.json": "{not json",
  "notes.txt": "ignored",
};

describe("reading old files", () => {
  it("turns file paths back into keys and skips what is not JSON", () => {
    const keys = readKvFiles(dataDir(legacy)).map((e) => e.key).sort();
    expect(keys).toContain("u/106891960/chats/" + CHAT);
    expect(keys).toContain("settings");
    expect(keys).not.toContain("broken");
    expect(keys.some((k) => k.includes("notes"))).toBe(false);
    expect(readKvFiles(path.join(tmp, "missing"))).toEqual([]);
  });
});

describe("importing", () => {
  it("copies each kind of data into its table, keeps the files, and runs once", async () => {
    const dir = dataDir(legacy);
    const before = readFileSync(path.join(dir, "u/106891960/audit.json"), "utf8");
    const d = openDb(":memory:");

    const [res] = await importLegacyKv(d, { dataDir: dir, now: NOW });
    expect(res).toMatchObject({ name: FILES_IMPORT, ran: true, counts: { chats: 2, audit: 2, pending: 1, digests: 1 } });

    expect(getChatRow(d, "local", CHAT)?.title).toBe("local chat");
    expect(getChatRow(d, "106891960", CHAT)?.title).toBe("signed-in chat");
    expect(listAuditRows(d, "106891960", 10).map((a) => a.summary)).toEqual(["s2", "s1"]);
    expect(takePending(d, "106891960", "11111111-1111-1111-1111-111111111111", NOW)).toMatchObject({ tool: "update_task", args: { a: 1 }, summary: "Live" });
    expect(takePending(d, "106891960", "22222222-2222-2222-2222-222222222222", NOW)).toBeNull(); // expired ones are not copied
    expect(getDigestRow(d, "106891960")).toMatchObject({ name: "Asha", hour: 9, subs: [{ endpoint: "https://push.example/1" }] });
    expect(kvGet(d, "u/106891960/profile", NOW)).toEqual({ name: "Asha" });
    expect(kvGet(d, "u/106891960/connections/cache/local", NOW)).toEqual([{ id: "c1" }]);
    expect(kvGet(d, "settings", NOW)).toEqual({ readOnly: true });
    expect(kvGet(d, "session/live", NOW)).toMatchObject({ userId: "1" });
    expect(kvGet(d, "session/expired", NOW)).toBeNull();
    expect(kvGet(d, "health/ping", NOW)).toBeNull();

    // the old files are untouched
    expect(existsSync(path.join(dir, "chats", CHAT + ".json"))).toBe(true);
    expect(readFileSync(path.join(dir, "u/106891960/audit.json"), "utf8")).toBe(before);

    // second run: recorded as done, nothing copied twice
    expect(await importLegacyKv(d, { dataDir: dir, now: NOW })).toEqual([]);
    expect(listAuditRows(d, "106891960", 10)).toHaveLength(2);
    expect(importsDone(d).map((i) => i.name)).toEqual([FILES_IMPORT]);
  });

  it("never overwrites rows that already exist", async () => {
    const d = openDb(":memory:");
    const { putChatRow } = await import("../modules/store/chats");
    putChatRow(d, "local", { ...chat("newer"), updatedAt: "2026-11-20T00:00:00Z" });
    await importLegacyKv(d, { dataDir: dataDir({ ["chats/" + CHAT + ".json"]: chat("older") }), now: NOW });
    expect(listChatRows(d, "local").map((c) => c.title)).toEqual(["newer"]);
  });

  it("copies Upstash data once when it is configured, reading only", async () => {
    const cmds: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_u: string, init: { body: string }) => {
        const cmd = JSON.parse(init.body);
        cmds.push(cmd[0]);
        const k = String(cmd[1] ?? "");
        const result =
          cmd[0] === "SCAN" ? ["0", ["clickup-assistant:u/5/audit", "clickup-assistant:u/5/sync/r1"]]
          : cmd[0] === "TYPE" ? (k.endsWith("audit") ? "list" : "string")
          : cmd[0] === "PTTL" ? (k.endsWith("sync/r1") ? 60_000 : -1)
          : cmd[0] === "LRANGE" ? [JSON.stringify(auditEntry(2)), JSON.stringify(auditEntry(1))] // Redis lists are newest first
          : JSON.stringify({ id: "r1" });
        return new Response(JSON.stringify({ result }), { status: 200 });
      }),
    );
    const d = openDb(":memory:");
    const opts = { dataDir: path.join(tmp, "none"), upstash: { url: "https://x.upstash.io", token: "t" }, now: NOW };
    const res = await importLegacyKv(d, opts);
    expect(res.map((r) => r.name)).toEqual([FILES_IMPORT, UPSTASH_IMPORT]);
    expect(listAuditRows(d, "5", 10).map((a) => a.summary)).toEqual(["s2", "s1"]);
    expect(kvGet(d, "u/5/sync/r1", NOW)).toEqual({ id: "r1" });
    expect(kvGet(d, "u/5/sync/r1", NOW + 61_000)).toBeNull(); // its Redis lifetime carried over
    expect(cmds.every((c) => ["SCAN", "TYPE", "PTTL", "GET", "LRANGE"].includes(c))).toBe(true);
    expect(await importLegacyKv(d, opts)).toEqual([]);
    expect(kvList(d, "u/5/audit", 10)).toEqual([]); // audit went to its own table, not the generic list
  });

  it("does not record an Upstash import that failed, so it is tried again", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "WRONGPASS" }), { status: 401 })));
    const d = openDb(":memory:");
    await expect(importLegacyKv(d, { dataDir: path.join(tmp, "none"), upstash: { url: "https://x", token: "bad" }, now: NOW })).rejects.toThrow(/WRONGPASS/);
    expect(importsDone(d).map((i) => i.name)).toEqual([FILES_IMPORT]);
  });
});

describe("first use of the store", () => {
  it("imports the local data folder once, on its own", async () => {
    const dir = dataDir({ ["u/77/chats/" + CHAT + ".json"]: chat("from file") });
    const cwd = process.cwd();
    const dbFile = path.join(tmp, `auto-${Date.now()}.db`);
    vi.resetModules();
    process.env.PLATFORM_DB = dbFile;
    delete process.env.KV_BACKEND;
    delete (globalThis as { __platformDb?: unknown }).__platformDb;
    delete (globalThis as { __storeImport?: unknown }).__storeImport;
    // the importer reads <cwd>/data
    const root = path.dirname(dir);
    rmSync(path.join(root, "data"), { recursive: true, force: true });
    const { renameSync } = await import("node:fs");
    renameSync(dir, path.join(root, "data"));
    process.chdir(root);
    try {
      const { runAs } = await import("../lib/auth/context");
      const { getChat } = await import("../lib/chats");
      const got = await runAs({ userId: "77", token: "t", scheme: "raw" }, () => getChat(CHAT));
      expect(got?.title).toBe("from file");
    } finally {
      process.chdir(cwd);
      (globalThis as { __platformDb?: { close(): void } }).__platformDb?.close();
      delete (globalThis as { __platformDb?: unknown }).__platformDb;
      delete (globalThis as { __storeImport?: unknown }).__storeImport;
      delete process.env.PLATFORM_DB;
    }
  });
});
