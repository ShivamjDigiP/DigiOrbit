import { describe, expect, it, vi } from "vitest";

async function fresh() {
  vi.resetModules();
  process.env.PLATFORM_DB = ":memory:";
  delete (globalThis as any).__platformDb;
  const store = await import("../lib/integrations/store");
  store.ensureWorkspace("ws1");
  return import("../modules/audit");
}

describe("audit log paging", () => {
  it("never skips entries written in the same millisecond as a page boundary", async () => {
    const { audit, listAudit } = await fresh();
    for (let i = 0; i < 5; i++) audit("ws1", null, `same.${i}`, null, undefined, 1_000);
    audit("ws1", null, "older", null, undefined, 500);
    const seen: string[] = [];
    let page = listAudit("ws1", { limit: 2 });
    while (page.length) {
      seen.push(...page.map((e) => e.action));
      const last = page[page.length - 1];
      page = listAudit("ws1", { limit: 2, before: last.at, beforeId: last.id });
    }
    expect(seen).toHaveLength(6);
    expect(new Set(seen).size).toBe(6);
    expect(seen[5]).toBe("older");
  });

  it("before alone still pages by time", async () => {
    const { audit, listAudit } = await fresh();
    audit("ws1", null, "a", null, undefined, 1_000);
    audit("ws1", null, "b", null, undefined, 2_000);
    expect(listAudit("ws1", { before: 2_000 }).map((e) => e.action)).toEqual(["a"]);
  });
});
