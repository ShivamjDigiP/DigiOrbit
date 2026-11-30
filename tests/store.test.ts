import { beforeEach, describe, expect, it, vi } from "vitest";

// Chats, approvals, the action log and digest settings in SQLite (an in-memory store per test).
process.env.KV_BACKEND = "memory";
process.env.AUTH_SECRET = "store-test-secret-store-test-secret-12345";

type G = { __storeMemDb?: { close(): void } };
beforeEach(() => {
  (globalThis as G).__storeMemDb?.close();
  delete (globalThis as G).__storeMemDb;
});

const { runAs } = await import("../lib/auth/context");
const as = <T,>(userId: string, fn: () => T) => runAs({ userId, token: "t", scheme: "raw" }, fn);
const { audit, readAudit } = await import("../lib/store");
const chats = await import("../lib/chats");
const { propose, resolve, TTL_MS } = await import("../lib/approval/gate");
const push = await import("../lib/push/store");
const { storeDb } = await import("../modules/store/db");

const ID = "22222222-aaaa-bbbb-cccc-000000000001";
const chat = (id: string, q: string) => ({ id, bubbles: [{ role: "user", text: q }], history: [], outcomes: {} });
const deps = () => ({ run: vi.fn(async () => "done"), audit: vi.fn(async () => {}) });

describe("action log", () => {
  it("is newest first, per person, and capped at 500", async () => {
    await as("1", async () => {
      for (let i = 0; i < 505; i++) await audit({ event: "proposed", tool: "t", summary: `s${i}` });
    });
    await as("2", () => audit({ event: "failed", tool: "t", summary: "other", detail: "why" }));
    const mine = await as("1", () => readAudit(1000));
    expect(mine).toHaveLength(500);
    expect(mine[0].summary).toBe("s504");
    expect(mine[0]).not.toHaveProperty("detail");
    expect(await as("2", () => readAudit())).toEqual([expect.objectContaining({ summary: "other", detail: "why", event: "failed" })]);
    expect(await readAudit()).toEqual([]); // "local" sees neither
  });
});

describe("chats", () => {
  it("are kept per person", async () => {
    await as("1", () => chats.saveChat(chat(ID, "mine")));
    expect(await as("2", () => chats.getChat(ID))).toBeNull();
    expect(await as("2", () => chats.listChats())).toEqual([]);
    expect((await as("1", () => chats.listChats()))[0]).toMatchObject({ id: ID, title: "mine", messages: 1 });
    await as("2", () => chats.deleteChat(ID)); // someone else cannot delete it
    expect(await as("1", () => chats.getChat(ID))).not.toBeNull();
  });

  it("keeps only the newest 100 sessions", async () => {
    vi.useFakeTimers();
    for (let i = 0; i < 102; i++) {
      vi.setSystemTime(new Date(Date.UTC(2026, 0, 1, 0, 0, i)));
      await chats.saveChat(chat(`33333333-0000-0000-0000-${String(i).padStart(12, "0")}`, `q${i}`));
    }
    vi.useRealTimers();
    const list = await chats.listChats();
    expect(list).toHaveLength(100);
    expect(list[0].title).toBe("q101");
    expect(list.some((c) => c.title === "q0" || c.title === "q1")).toBe(false);
  });
});

describe("approvals", () => {
  it("are single use and cannot be approved by someone else", async () => {
    const p = await as("1", () => propose("update_task", { a: 1 }, "Update", "details"));
    expect(await as("2", () => resolve(p.id, "approve", deps()))).toMatchObject({ ok: false, error: "Unknown or already handled action." });
    const d = deps();
    expect(await as("1", () => resolve(p.id, "approve", d))).toMatchObject({ ok: true, result: "done" });
    expect(d.run).toHaveBeenCalledWith("update_task", { a: 1 });
    expect(await as("1", () => resolve(p.id, "approve", deps()))).toMatchObject({ ok: false });
  });

  it("are gone a while after the TTL, and old rows are cleaned up", async () => {
    const p = await propose("x", {}, "X");
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + TTL_MS + 120_000);
    expect(await resolve(p.id, "approve", deps())).toMatchObject({ ok: false, error: "Unknown or already handled action." });
    await propose("y", {}, "Y");
    vi.useRealTimers();
    expect((storeDb().prepare("SELECT COUNT(*) n FROM store_pending").get() as { n: number }).n).toBe(1);
  });
});

describe("digest settings and push subscriptions", () => {
  const sub = (n: number) => ({ endpoint: `https://push.example/${n}`, keys: { p256dh: `p${n}`, auth: `a${n}` }, createdAt: "2026-11-01T00:00:00Z" });
  const input = (s?: ReturnType<typeof sub>) => ({ userId: "9", name: "Asha", token: "pk_x", scheme: "raw" as const, prefs: { hour: 9, tz: "Asia/Kolkata", weekdaysOnly: true }, sub: s });

  it("saves, keeps at most 5 devices, lists and deletes", async () => {
    for (let i = 0; i < 7; i++) await push.saveDigest(input(sub(i)));
    await push.saveDigest(input(sub(3))); // the same device again moves to the end, not duplicated
    const rec = await push.getDigest("9");
    expect(rec?.subs.map((s) => s.endpoint)).toEqual([2, 4, 5, 6, 3].map((n) => `https://push.example/${n}`));
    expect(rec?.subs[0]).toEqual(sub(2));
    expect(rec).toMatchObject({ userId: "9", name: "Asha", hour: 9, tz: "Asia/Kolkata", weekdaysOnly: true, scheme: "raw" });
    expect(rec?.enc).toBeTruthy();
    expect(push.tokenOf(rec!)).toBe("pk_x");

    await push.saveRecord({ ...rec!, lastSent: "2026-11-27" });
    expect((await push.listDigests()).map((r) => [r.userId, r.lastSent])).toEqual([["9", "2026-11-27"]]);
    await push.deleteDigest("9");
    expect(await push.getDigest("9")).toBeNull();
    expect((storeDb().prepare("SELECT COUNT(*) n FROM store_push_subs").get() as { n: number }).n).toBe(0);
  });
});
