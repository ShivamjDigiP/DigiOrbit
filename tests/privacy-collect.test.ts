import { describe, expect, it, vi } from "vitest";

describe("whatWeCollect", () => {
  it("states what is stored and what never is, per source, and flags connected ones", async () => {
    vi.resetModules();
    process.env.PLATFORM_DB = ":memory:";
    delete (globalThis as any).__platformDb;
    const store = await import("../lib/integrations/store");
    store.ensureWorkspace("w1", "W");
    const { db } = await import("../lib/db");
    db().prepare("INSERT INTO integrations (id, workspace_id, provider, label, config_json, secret, status, created_at) VALUES ('i','w1','github','g','{}','x','ok',1)").run();
    const { whatWeCollect } = await import("../modules/privacy");
    const out = whatWeCollect("w1");
    expect(out.sources.map((s) => [s.provider, s.connected])).toEqual([["clickup", false], ["jira", false], ["github", true]]);
    for (const s of out.sources) {
      expect(s.stores.length).toBeGreaterThan(0);
      expect(s.neverStores.length).toBeGreaterThan(0);
    }
    const all = JSON.stringify(out);
    expect(all).toMatch(/Lines of code/);
    expect(all).toMatch(/Message text/);
    expect(all).toMatch(/Private repository contents/);
    // the stored lists themselves never promise score-like things
    expect(JSON.stringify(out.sources.map((s) => s.stores))).not.toMatch(/lines of code|score|rank/i);
  });
});
