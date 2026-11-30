import { afterEach, describe, expect, it, vi } from "vitest";

async function load(env: Record<string, string | undefined>) {
  vi.resetModules();
  for (const k of ["KV_BACKEND", "KV_REST_API_URL", "KV_REST_API_TOKEN", "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "VERCEL"]) delete process.env[k];
  process.env.PLATFORM_DB = ":memory:"; // the sqlite backend opens a private in-memory database, never data/
  delete (globalThis as { __platformDb?: unknown }).__platformDb;
  Object.assign(process.env, env);
  return (await import("../lib/kv")).kv();
}
afterEach(() => vi.unstubAllGlobals());

describe("memory backend", () => {
  it("stores, expires and takes values once", async () => {
    const kv = await load({ KV_BACKEND: "memory" });
    expect(kv.kind).toBe("memory");
    await kv.set("a/b", { n: 1 });
    expect(await kv.get("a/b")).toEqual({ n: 1 });
    expect(await kv.take("a/b")).toEqual({ n: 1 });
    expect(await kv.take("a/b")).toBeNull(); // single use
    await kv.set("t", 1, 1);
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 5000);
    expect(await kv.get("t")).toBeNull(); // expired
    vi.useRealTimers();
  });

  it("keeps a capped list, newest first", async () => {
    const kv = await load({ KV_BACKEND: "memory" });
    for (const n of [1, 2, 3, 4]) await kv.push("log", n, 3);
    expect(await kv.list("log", 10)).toEqual([4, 3, 2]);
    expect(await kv.list("log", 1)).toEqual([4]);
  });

  it("lists keys by prefix and rejects unsafe keys", async () => {
    const kv = await load({ KV_BACKEND: "memory" });
    await kv.set("chats/one", 1);
    await kv.set("chats/two", 2);
    await kv.set("settings", 3);
    expect((await kv.keys("chats/")).sort()).toEqual(["chats/one", "chats/two"]);
    await expect(kv.get("../etc/passwd")).rejects.toThrow(/Invalid/);
  });
});

describe("backend choice", () => {
  // Changed on purpose: everything goes to SQLite now. Upstash is only read once, by the importer.
  it("uses SQLite by default, even when Upstash or a serverless host is configured", async () => {
    expect((await load({})).kind).toBe("sqlite");
    expect((await load({ KV_REST_API_URL: "https://x.upstash.io", KV_REST_API_TOKEN: "t" })).kind).toBe("sqlite");
    expect((await load({ VERCEL: "1" })).kind).toBe("sqlite");
  });
  it("still honours a forced backend", async () => {
    expect((await load({ KV_BACKEND: "file" })).kind).toBe("file");
    expect((await load({ KV_BACKEND: "memory" })).kind).toBe("memory");
  });
});

describe("sqlite backend", () => {
  it("stores, expires and takes values once", async () => {
    const kv = await load({});
    await kv.set("a/b", { n: 1 });
    expect(await kv.get("a/b")).toEqual({ n: 1 });
    await kv.set("a/b", { n: 2 }); // overwrite
    expect(await kv.take("a/b")).toEqual({ n: 2 });
    expect(await kv.take("a/b")).toBeNull();
    await kv.set("t", 1, 1);
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 5000);
    expect(await kv.get("t")).toBeNull();
    expect(await kv.keys("t")).toEqual([]);
    vi.useRealTimers();
  });

  it("keeps a capped list, newest first, and lists keys by prefix", async () => {
    const kv = await load({});
    for (const n of [1, 2, 3, 4]) await kv.push("log", n, 3);
    expect(await kv.list("log", 10)).toEqual([4, 3, 2]);
    await kv.set("u/7/chats/one", 1);
    await kv.set("u/7/chats/two", 2);
    await kv.set("u/8/chats/three", 3);
    expect(await kv.keys("u/7/chats/")).toEqual(["u/7/chats/one", "u/7/chats/two"]);
    await kv.del("u/7/chats/one");
    expect(await kv.keys("u/7/")).toEqual(["u/7/chats/two"]);
    await expect(kv.set("../etc/passwd", 1)).rejects.toThrow(/Invalid/);
  });

  it("records which person a key belongs to", async () => {
    const kv = await load({});
    await kv.set("u/42/profile", { a: 1 });
    await kv.set("session/abc", { b: 1 });
    const { db } = await import("../lib/db");
    const rows = db().prepare("SELECT key, user_key FROM store_kv ORDER BY key").all();
    expect(rows).toEqual([{ key: "session/abc", user_key: "local" }, { key: "u/42/profile", user_key: "42" }]);
  });
});

describe("upstash source (read-only, for the importer)", () => {
  it("only sends read commands and returns entries oldest first", async () => {
    const calls: unknown[][] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: { body: string; headers: Record<string, string> }) => {
        const cmd = JSON.parse(init.body);
        calls.push(cmd);
        expect(init.headers.Authorization).toBe("Bearer tok");
        const k = String(cmd[1] ?? "");
        const result =
          cmd[0] === "SCAN" ? ["0", ["clickup-assistant:audit", "clickup-assistant:chats/x", "clickup-assistant:rl/ip"]]
          : cmd[0] === "TYPE" ? (k.endsWith("audit") ? "list" : "string")
          : cmd[0] === "PTTL" ? (k.endsWith("chats/x") ? 5000 : -1)
          : cmd[0] === "LRANGE" ? ['{"n":2}', '{"n":1}']
          : cmd[0] === "GET" ? '{"id":"x"}'
          : null;
        return new Response(JSON.stringify({ result }), { status: 200 });
      }),
    );
    const { upstashSource } = await import("../lib/kv");
    const entries = await upstashSource("https://x.upstash.io", "tok").entries(1000);
    expect(entries).toEqual([
      { key: "audit", value: [{ n: 1 }, { n: 2 }], list: true, expiresAt: null },
      { key: "chats/x", value: { id: "x" }, expiresAt: 6000 },
    ]);
    const used = new Set(calls.map((c) => c[0]));
    expect([...used].every((c) => ["SCAN", "TYPE", "PTTL", "GET", "LRANGE"].includes(String(c)))).toBe(true);
  });

  it("surfaces storage errors", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "WRONGPASS" }), { status: 401 })));
    const { upstashSource } = await import("../lib/kv");
    await expect(upstashSource("https://x.upstash.io", "bad").get("settings")).rejects.toThrow(/WRONGPASS/);
  });
});
