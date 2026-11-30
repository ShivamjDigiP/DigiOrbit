import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Sign-in is exercised with the in-memory store and a fake ClickUp, never real storage or the real API.
process.env.KV_BACKEND = "memory";
process.env.AUTH_SECRET = "test-secret-test-secret-test-secret-123";

import { decrypt, encrypt } from "../lib/auth/crypto";
import { safeNext } from "../lib/auth/config";
import { authKey, ns, runAs } from "../lib/auth/context";
import { checkOrigin } from "../lib/auth/guard";
import { fetchUser } from "../lib/auth/clickupAuth";
import { limit } from "../lib/ratelimit";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("token encryption", () => {
  it("round-trips and never stores plain text", () => {
    const blob = encrypt("pk_12345_SECRET");
    expect(blob).not.toContain("SECRET");
    expect(decrypt(blob)).toBe("pk_12345_SECRET");
  });
  it("uses a fresh random IV each time", () => expect(encrypt("same")).not.toBe(encrypt("same")));
  it("detects tampering", () => {
    const [v, iv, tag, data] = encrypt("pk_abc").split(".");
    const bad = [v, iv, tag, Buffer.from("zzzzzzzz").toString("base64url") + data.slice(8)].join(".");
    expect(() => decrypt(bad)).toThrow();
  });
  it("cannot be read with a different secret", () => {
    const blob = encrypt("pk_abc");
    const old = process.env.AUTH_SECRET;
    process.env.AUTH_SECRET = "another-secret-another-secret-another-1";
    expect(() => decrypt(blob)).toThrow();
    process.env.AUTH_SECRET = old;
  });
});

describe("safeNext (no open redirects)", () => {
  it("keeps same-site paths and rejects everything else", () => {
    expect(safeNext("/imported-from-jira?status=backlog")).toBe("/imported-from-jira?status=backlog");
    for (const bad of ["https://evil.com", "//evil.com", "/\\evil.com", "javascript:alert(1)", "", null, undefined]) expect(safeNext(bad as string)).toBe("/");
  });
});

describe("per-person isolation", () => {
  it("namespaces storage keys by person, and keeps legacy keys in local mode", () => {
    expect(ns("settings")).toBe("settings");
    runAs({ userId: "7", token: "t", scheme: "raw" }, () => {
      expect(ns("settings")).toBe("u/7/settings");
      expect(authKey()).toBe("7");
    });
    runAs({ userId: "local", token: "t", scheme: "raw" }, () => expect(ns("settings")).toBe("settings"));
  });
});

describe("chat history per person", () => {
  const A = { userId: "1001", token: "ta", scheme: "raw" as const };
  const B = { userId: "1002", token: "tb", scheme: "raw" as const };
  const chat = (id: string, q: string) => ({ id, bubbles: [{ role: "user", text: q }], history: [], outcomes: {} });
  const ID_A = "aaaaaaaa-0000-0000-0000-000000000001";

  it("returns each person's own chats when they come back, and never anyone else's", async () => {
    const { saveChat, listChats, getChat } = await import("../lib/chats");
    await runAs(A, () => saveChat(chat(ID_A, "Asha's private question")));
    const mine = await runAs(A, () => listChats());
    expect(mine.map((c) => c.title)).toEqual(["Asha's private question"]);
    expect(await runAs(B, () => listChats())).toEqual([]); // another person sees nothing
    expect(await runAs(B, () => getChat(ID_A))).toBeNull(); // not even by guessing the id
    expect((await runAs(A, () => getChat(ID_A)))?.title).toBe("Asha's private question"); // still there next time
  });
});

describe("cross-site request protection", () => {
  const req = (method: string, headers: Record<string, string>) => new Request("https://app.example/api/x", { method, headers: { host: "app.example", ...headers } });
  it("lets reads through and same-origin writes through", () => {
    expect(checkOrigin(req("GET", { origin: "https://evil.com" }))).toBeNull();
    expect(checkOrigin(req("POST", { origin: "https://app.example" }))).toBeNull();
    expect(checkOrigin(req("POST", {}))).toBeNull(); // non-browser clients send no Origin
  });
  it("blocks writes from another site", async () => {
    expect((await checkOrigin(req("POST", { origin: "https://evil.com" })))?.status).toBe(403);
    expect((await checkOrigin(req("POST", { "sec-fetch-site": "cross-site" })))?.status).toBe(403);
  });
});

// withAuth signs the person in from the DigiOrbit account cookie and reads their OWN ClickUp token (Configs).
describe("withAuth", () => {
  async function setup() {
    vi.resetModules();
    process.env.PLATFORM_DB = ":memory:";
    process.env.KV_BACKEND = "memory";
    delete (globalThis as any).__platformDb;
    const auth = await import("../lib/platform/auth");
    const { withAuth } = await import("../lib/auth/guard");
    const { saveSecret } = await import("../lib/connections/secrets");
    const u = await auth.signUp({ email: "neha@acme.com", name: "Neha Rao", password: "correct horse battery" });
    const { token } = auth.createSession(u.userId, u.workspaceId);
    const cookie = `px_session=${token}`;
    return { withAuth, saveSecret, userId: u.userId, cookie };
  }
  const get = (cookie?: string) => new Request("https://app.example/api/x", { headers: { host: "app.example", ...(cookie ? { cookie } : {}) } });

  it("answers 401 without a session", async () => {
    const { withAuth } = await setup();
    const res = await withAuth(async () => Response.json({}))(get());
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ signIn: true });
  });
  it("turns a crash into a calm 500 with a reference id, never a stack trace", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { withAuth, cookie } = await setup();
    const crashing = withAuth(async () => {
      throw new Error("kaboom at /secret/internal/path.ts:42");
    });
    const res = await crashing(get(cookie));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).toMatch(/reported/i);
    expect(JSON.stringify(body)).not.toMatch(/kaboom|secret\/internal|\.ts:42/);
    expect(body).toHaveProperty("errorId");
  });
  it("runs the route as the signed-in account, with no ClickUp token until they connect one", async () => {
    const { withAuth, cookie, userId } = await setup();
    const res = await withAuth(async () => {
      const { currentAuth } = await import("../lib/auth/context");
      return Response.json({ who: authKey(), token: currentAuth()?.token });
    })(get(cookie));
    expect(await res.json()).toEqual({ who: userId, token: "" });
  });
  it("hands the route the person's own saved ClickUp token", async () => {
    const { withAuth, cookie, userId, saveSecret } = await setup();
    await runAs({ userId, token: "", scheme: "raw" }, () => saveSecret("clickup", "pk_MY_OWN_TOKEN"));
    const res = await withAuth(async () => {
      const { currentAuth } = await import("../lib/auth/context");
      return Response.json({ token: currentAuth()?.token });
    })(get(cookie));
    expect(await res.json()).toEqual({ token: "pk_MY_OWN_TOKEN" });
  });
});

describe("fetchUser (token check)", () => {
  const user = { user: { id: 5, username: "Asha", email: "a@x.com" } };
  it("accepts a valid personal token as-is", async () => {
    const f = vi.fn(async (_u: string, init: { headers: { Authorization: string } }) =>
      init.headers.Authorization === "pk_good_token_12345678901" ? new Response(JSON.stringify(user)) : new Response("{}", { status: 401 }),
    );
    vi.stubGlobal("fetch", f);
    expect(await fetchUser("pk_good_token_12345678901")).toMatchObject({ id: "5", email: "a@x.com" });
  });
  it("returns null when ClickUp rejects the token", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 401 })));
    expect(await fetchUser("pk_bad_token_1234567890123")).toBeNull();
  });
});

describe("rate limit", () => {
  beforeEach(() => vi.useRealTimers());
  it("allows up to the limit, then blocks", async () => {
    const key = `t${Math.random()}`;
    for (let i = 0; i < 3; i++) expect((await limit(key, 3, 60)).ok).toBe(true);
    expect((await limit(key, 3, 60)).ok).toBe(false);
  });
});
