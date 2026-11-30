import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearEnv, cworld, DAY, mockFetch, NOW, type CWorld } from "./connectors-world";

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {} }));

let w: CWorld;
beforeEach(async () => {
  w = await cworld();
});
afterEach(() => {
  w.deps.setConnectorDeps(null);
  clearEnv();
});

const T1 = NOW - 1 * DAY;
const iso = (ms: number) => new Date(ms).toISOString();
const day = (t: number) => t - (t % DAY);

// recorded-style Figma answers; names, labels and comment text are in them on purpose and must not be kept
let devResources = 2;
const routes = () =>
  mockFetch([
    [/\/v1\/me$/, () => ({ id: "fig-admin", email: "ada@x.com", handle: "Ada H" })],
    [/\/v1\/projects\/777\/files/, () => ({ files: [{ key: "FK1", name: "Secret redesign", last_modified: iso(T1) }] })],
    [/\/v1\/files\/FK1\/versions/, () => ({ versions: [
      { id: "v1", created_at: iso(T1), label: "Final secret label", description: "private notes", user: { id: "u1", handle: "Pete P" } },
      { id: "v2", created_at: iso(T1 + 3600_000), label: "x", user: { id: "u1" } },
      { id: "v3", created_at: iso(T1 + 7200_000), user: { id: "u2" } },
      { id: "v0", created_at: iso(NOW - 90 * DAY), user: { id: "u1" } },
    ] })],
    [/\/v1\/files\/FK1\/comments/, () => ({ comments: [
      { id: "c1", message: "this color is wrong, my salary is...", created_at: iso(T1), resolved_at: iso(T1 + 1000), user: { id: "u1" } },
      { id: "c2", message: "open", created_at: iso(T1), resolved_at: null, user: { id: "u2" } },
      { id: "c3", message: "done", created_at: iso(T1), resolved_at: iso(T1 + 2000), user: { id: "u2" } },
    ] })],
    [/\/v1\/files\/FK1\/dev_resources/, () => ({ dev_resources: Array.from({ length: devResources }, (_, i) => ({ id: `d${i}`, name: "Spec", url: "https://example.com/spec" })) })],
  ]);

async function connectFigma() {
  w.use(routes());
  const r = await w.connect("ada", "figma", { access_token: "fig-at", refresh_token: "fig-rt", expires_in: 7776000 }, { extraRoutes: [[/\/v1\/me$/, () => ({ id: "fig-admin", email: "ada@x.com" })]] });
  expect(r.callback!.headers.get("location")).toContain("/admin/connectors?connected=figma");
  const a = w.accounts.listAccounts(w.ws, { connector: "figma" })[0];
  const patch = (await w.route("connectors/accounts/[id]")).PATCH;
  expect((await w.hit(patch, "ada", { method: "PATCH", params: { id: a.id }, body: { settings: { projectIds: ["777"] } } })).status).toBe(200);
  w.use(routes());
  return a;
}

const activity = () => w.db().prepare("SELECT kind, ext_user_id, person_id, file_ref, link, day, count FROM connector_activity ORDER BY kind, ext_user_id, day").all() as any[];

describe("Figma", () => {
  beforeEach(() => {
    devResources = 2;
  });

  it("the sign-in asks for read-only metadata scopes, never file content", async () => {
    w.use(mockFetch([]));
    const start = (await w.route("connectors/[id]/start")).GET;
    const s = await w.hit(start, "ada", { params: { id: "figma" }, headers: { accept: "application/json" } });
    const u = new URL(s.json.url);
    expect(u.origin + u.pathname).toBe("https://www.figma.com/oauth");
    expect(u.searchParams.get("scope")).toBe("current_user:read,projects:read,file_metadata:read,file_versions:read,file_comments:read,file_dev_resources:read");
    expect(u.searchParams.get("scope")).not.toContain("file_content");
  });

  it("is org-level: only admins and leadership can connect or see it", async () => {
    w.use(mockFetch([]));
    const start = (await w.route("connectors/[id]/start")).GET;
    expect((await w.hit(start, "pete", { params: { id: "figma" } })).status).toBe(403);
    expect((await w.hit(start, "lea", { params: { id: "figma" }, headers: { accept: "application/json" } })).status).toBe(200);
  });

  it("counts versions saved, comments resolved and handoffs per person per day, with file links and no content", async () => {
    w.db().prepare("INSERT INTO identities (id, workspace_id, provider, external_id, display_name, person_id) VALUES ('i_fig', ?, 'figma', 'u1', 'x', ?)").run(w.ws, w.P.pete);
    const a = await connectFigma();
    expect(a.externalDomain).toBe("x.com");
    const first = await w.sync.syncAccount(w.ws, a.id);
    expect(first).toMatchObject({ ok: true, counts: { files: 1, versions: 3, commentsResolved: 2, handoffs: 0 } });
    expect(activity()).toEqual([
      { kind: "figma_comments_resolved", ext_user_id: "u1", person_id: w.P.pete, file_ref: "FK1", link: "https://www.figma.com/design/FK1", day: day(T1), count: 1 },
      { kind: "figma_comments_resolved", ext_user_id: "u2", person_id: null, file_ref: "FK1", link: "https://www.figma.com/design/FK1", day: day(T1), count: 1 },
      { kind: "figma_versions", ext_user_id: "u1", person_id: w.P.pete, file_ref: "FK1", link: "https://www.figma.com/design/FK1", day: day(T1), count: 2 },
      { kind: "figma_versions", ext_user_id: "u2", person_id: null, file_ref: "FK1", link: "https://www.figma.com/design/FK1", day: day(T1), count: 1 },
    ]);
    const all = JSON.stringify(w.db().prepare("SELECT * FROM connector_accounts").all()) + JSON.stringify(activity());
    expect(all).not.toMatch(/Secret redesign|Final secret|private notes|salary|Pete P|Ada H/);
  });

  it("running the same window again never double counts; new dev resources become handoffs", async () => {
    const a = await connectFigma();
    await w.sync.syncAccount(w.ws, a.id);
    const before = JSON.stringify(activity());
    w.use(routes());
    await w.sync.syncAccount(w.ws, a.id);
    expect(JSON.stringify(activity())).toBe(before);
    devResources = 5;
    const r = await w.sync.syncAccount(w.ws, a.id);
    expect(r.counts!.handoffs).toBe(3);
    const h = activity().filter((x) => x.kind === "figma_handoffs");
    expect(h).toEqual([{ kind: "figma_handoffs", ext_user_id: "", person_id: null, file_ref: "FK1", link: "https://www.figma.com/design/FK1", day: day(NOW), count: 3 }]);
    expect(activity().filter((x) => x.kind === "figma_versions").reduce((s, x) => s + x.count, 0)).toBe(3);
  });

  it("with no project chosen it says so instead of reading anything", async () => {
    w.use(routes());
    await w.connect("ada", "figma", { access_token: "t", expires_in: 3600 }, { extraRoutes: [[/\/v1\/me$/, () => ({ id: "fig-admin" })]] });
    const a = w.accounts.listAccounts(w.ws, { connector: "figma" })[0];
    const fx = routes();
    w.use(fx);
    const r = await w.sync.syncAccount(w.ws, a.id);
    expect(r.notes!.join(" ")).toMatch(/No projects are chosen/);
    expect(fx.calls).toEqual([]);
  });

  it("unlinking deletes the counts and a rejected token asks for a reconnect", async () => {
    const a = await connectFigma();
    await w.sync.syncAccount(w.ws, a.id);
    w.use(mockFetch([[/projects/, () => new Response("{}", { status: 403 })]]));
    expect(await w.sync.syncAccount(w.ws, a.id)).toMatchObject({ ok: false, reconnect: true });
    const del = (await w.route("connectors/accounts/[id]")).DELETE;
    expect((await w.hit(del, "ada", { method: "DELETE", params: { id: a.id } })).json.ok).toBe(true);
    expect(activity()).toEqual([]);
  });
});
