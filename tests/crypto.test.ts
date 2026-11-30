import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

const KEY1 = randomBytes(32).toString("base64");
const KEY2 = randomBytes(32).toString("hex");
const env = process.env as Record<string, string | undefined>;
const NODE_ENV = env.NODE_ENV;

function clearKeys() {
  for (const k of ["DATA_KEY", "DATA_KEY_VERSION", "DATA_KEY_PREVIOUS", "AUTH_SECRET"]) delete env[k];
}

async function fresh() {
  vi.resetModules();
  env.PLATFORM_DB = ":memory:";
  delete (globalThis as any).__platformDb;
  const store = await import("@/lib/integrations/store");
  store.ensureWorkspace("ws1");
  store.ensureWorkspace("ws2");
  const { db } = await import("@/lib/db");
  const { listAudit } = await import("@/modules/audit");
  const raw = (id: string) => (db().prepare("SELECT secret FROM integrations WHERE id = ?").get(id) as { secret: string }).secret;
  const save = (ws: string, label: string, secret: string) => store.saveIntegration({ workspaceId: ws, provider: "github", label, config: {}, secret });
  return { store, db, listAudit, raw, save };
}

afterEach(() => {
  clearKeys();
  env.NODE_ENV = NODE_ENV;
  vi.restoreAllMocks();
});

describe("data key sealing", () => {
  it("accepts 32-byte keys as base64, base64url or hex and rejects anything else", async () => {
    const c = await import("@/lib/auth/crypto");
    expect(c.parseDataKey(KEY1)).toHaveLength(32);
    expect(c.parseDataKey(KEY2)).toHaveLength(32);
    expect(c.parseDataKey(Buffer.from(KEY1, "base64").toString("base64url"))).toEqual(c.parseDataKey(KEY1));
    expect(() => c.parseDataKey("too-short")).toThrow(/32 random bytes/);
    expect(() => c.parseDataKey(randomBytes(16).toString("base64"))).toThrow(/32 random bytes/);
  });

  it("round-trips as enc2:<version>:... and detects tampering", async () => {
    clearKeys();
    env.DATA_KEY = KEY1;
    const c = await import("@/lib/auth/crypto");
    const s = c.sealWithDataKey("ghp_secret");
    expect(s.startsWith("enc2:1:")).toBe(true);
    expect(s).not.toContain("ghp_secret");
    expect(c.sealWithDataKey("ghp_secret")).not.toBe(s); // random iv
    expect(c.openWithDataKey(s)).toBe("ghp_secret");
    const [iv, tag, data] = s.split(":")[2].split(".");
    const flipped = Buffer.from(data, "base64url");
    flipped[0] ^= 1;
    expect(() => c.openWithDataKey(`enc2:1:${iv}.${tag}.${flipped.toString("base64url")}`)).toThrow();
    env.DATA_KEY_PREVIOUS = `2:${KEY1}`;
    expect(() => c.openWithDataKey(s.replace("enc2:1:", "enc2:2:"))).toThrow(); // the version is bound in
    env.DATA_KEY = KEY2;
    expect(() => c.openWithDataKey(s)).toThrow(); // wrong key
  });

  it("reads values sealed under an older key kept in DATA_KEY_PREVIOUS", async () => {
    clearKeys();
    env.DATA_KEY = KEY1;
    const c = await import("@/lib/auth/crypto");
    const old = c.sealWithDataKey("tok");
    env.DATA_KEY = KEY2;
    env.DATA_KEY_VERSION = "2";
    expect(() => c.openWithDataKey(old)).toThrow(/version 1/);
    env.DATA_KEY_PREVIOUS = `1:${KEY1}`;
    expect(c.openWithDataKey(old)).toBe("tok");
    expect(c.sealWithDataKey("tok").startsWith("enc2:2:")).toBe(true);
  });

  it("keeps the old encrypt/decrypt working", async () => {
    clearKeys();
    env.AUTH_SECRET = "s".repeat(40);
    const c = await import("@/lib/auth/crypto");
    expect(c.decrypt(c.encrypt("x"))).toBe("x");
  });
});

describe("integration token storage", () => {
  it("seals with DATA_KEY when set, and still reads enc: and plain: values", async () => {
    clearKeys();
    const { store, raw, save, db } = await fresh();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const plain = save("ws1", "Plain", "tok_plain");
    expect(raw(plain)).toBe("plain:tok_plain");
    env.AUTH_SECRET = "a".repeat(40);
    const legacy = save("ws1", "Legacy", "tok_legacy");
    expect(raw(legacy).startsWith("enc:")).toBe(true);
    env.DATA_KEY = KEY1;
    const modern = save("ws1", "Modern", "tok_modern");
    expect(raw(modern).startsWith("enc2:1:")).toBe(true);
    for (const [id, t] of [[plain, "tok_plain"], [legacy, "tok_legacy"], [modern, "tok_modern"]]) expect(store.getIntegration(id, "ws1")?.secret).toBe(t);
    db().prepare("UPDATE integrations SET secret = 'raw_untagged' WHERE id = ?").run(plain);
    expect(store.getIntegration(plain, "ws1")?.secret).toBe("raw_untagged"); // very old rows had no prefix
  });

  it("refuses plain tokens in production, allows them in development with a warning", async () => {
    clearKeys();
    const { save, raw } = await fresh();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    env.NODE_ENV = "production";
    expect(() => save("ws1", "Prod", "tok")).toThrow(/Refusing to store a tool token unencrypted in production/);
    env.NODE_ENV = "development";
    expect(raw(save("ws1", "Dev", "tok"))).toBe("plain:tok");
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/plain text/));
    env.NODE_ENV = "production";
    env.DATA_KEY = KEY1;
    expect(raw(save("ws1", "Prod", "tok")).startsWith("enc2:")).toBe(true);
  });

  it("re-seals old values to enc2 once, idempotently, with an audit entry per org", async () => {
    clearKeys();
    const { store, raw, save, listAudit, db } = await fresh();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(store.resealSecrets()).toEqual({ resealed: 0, unreadable: 0 }); // nothing to do without DATA_KEY
    const a = save("ws1", "A", "tok_a");
    env.AUTH_SECRET = "a".repeat(40);
    const b = save("ws2", "B", "tok_b");
    const broken = save("ws2", "Broken", "x");
    db().prepare("UPDATE integrations SET secret = 'enc:v1.bad.bad.bad' WHERE id = ?").run(broken);
    env.DATA_KEY = KEY1;
    expect(store.resealSecrets(1000)).toEqual({ resealed: 2, unreadable: 1 });
    expect(raw(a).startsWith("enc2:1:")).toBe(true);
    expect(raw(b).startsWith("enc2:1:")).toBe(true);
    expect(store.getIntegration(a, "ws1")?.secret).toBe("tok_a");
    expect(store.getIntegration(b, "ws2")?.secret).toBe("tok_b");
    const before = raw(a);
    expect(store.resealSecrets()).toEqual({ resealed: 0, unreadable: 1 }); // already done: unchanged
    expect(raw(a)).toBe(before);
    expect(listAudit("ws1").find((x) => x.action === "integrations.secrets_resealed")?.detail).toEqual({ resealed: 1, unreadable: 0, keyVersion: 1 });
    expect(JSON.stringify(listAudit("ws2"))).not.toContain("tok_b");

    // rotating the key re-seals under the new version
    env.DATA_KEY_PREVIOUS = `1:${KEY1}`;
    env.DATA_KEY = KEY2;
    env.DATA_KEY_VERSION = "2";
    expect(store.resealSecrets().resealed).toBe(2);
    expect(raw(a).startsWith("enc2:2:")).toBe(true);
    delete env.DATA_KEY_PREVIOUS;
    expect(store.getIntegration(a, "ws1")?.secret).toBe("tok_a");
  });
});
