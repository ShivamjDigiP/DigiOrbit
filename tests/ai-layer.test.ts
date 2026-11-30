import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {} }));

const NOW = Date.UTC(2026, 10, 27, 9);
const ENV_KEYS = ["AI_MONTHLY_CAP_USD", "AI_PROVIDER", "AWS_BEARER_TOKEN_BEDROCK", "BEDROCK_MODEL_ID", "GEMINI_API_KEY", "GROQ_API_KEY"];

async function fresh() {
  vi.resetModules();
  process.env.PLATFORM_DB = ":memory:";
  process.env.KV_BACKEND = "memory";
  delete (globalThis as any).__platformDb;
  for (const k of ENV_KEYS) delete process.env[k];
  const { db } = await import("@/lib/db");
  db().prepare("INSERT OR IGNORE INTO workspaces (id, name, created_at) VALUES ('ws1', 'Acme', 0)").run();
  db().prepare("INSERT OR IGNORE INTO workspaces (id, name, created_at) VALUES ('ws2', 'Other', 0)").run();
  const ai = await import("@/modules/ai");
  const runs = await import("@/modules/ai/runs");
  const providers = await import("@/modules/ai/providers");
  return { db, ai, runs, providers };
}

const fake = (replies: (string | Error)[], costMicro = 1000): any => {
  let i = 0;
  return {
    id: "bedrock",
    model: "fake-model",
    available: async () => true,
    cost: () => costMicro,
    generate: vi.fn(async () => {
      const r = replies[Math.min(i++, replies.length - 1)];
      if (r instanceof Error) throw r;
      return { text: r, inTokens: 100, outTokens: 20, model: "fake-model" };
    }),
  };
};

const FACTS = { person: "Asha", tasksFinished: 7, prs: [{ number: 482, title: "Fix invoice export" }] };
const FALLBACK = "Asha finished 7 tasks.";
const input = (extra: object = {}) => ({ job: "highlight_draft", promptKey: "highlight.draft", facts: FACTS, fallback: FALLBACK, workspaceId: "ws1", now: NOW, ...extra });

beforeEach(() => vi.restoreAllMocks());

describe("grounding check", () => {
  it("passes text whose numbers all come from the facts", async () => {
    const { ai } = await fresh();
    expect(ai.checkGrounding("Asha finished 7 tasks and merged PR #482.", FACTS).ok).toBe(true);
    expect(ai.checkGrounding("Asha finished seven tasks.", FACTS).ok).toBe(true); // small spelled numbers are fine
  });

  it("fails on a number that is not in the facts", async () => {
    const { ai } = await fresh();
    const g = ai.checkGrounding("Asha finished 9 tasks.", FACTS);
    expect(g.ok).toBe(false);
    expect(g.ungrounded).toEqual(["9"]);
    expect(ai.checkGrounding("Asha finished fifty tasks.", FACTS).ok).toBe(false); // spelled numbers above ten need a fact too
  });

  it("allows dates and ordinals", async () => {
    const { ai } = await fresh();
    expect(ai.checkGrounding("On 2026-11-27 and again on Nov 3rd, plus the 22nd, Asha finished 7 tasks.", FACTS).ok).toBe(true);
    expect(ai.checkGrounding("Between 12 Nov 2026 and 1 Dec, Asha finished 7 tasks.", FACTS).ok).toBe(true);
  });

  it("fails on judging wording, percentages and lines of code", async () => {
    const { ai } = await fresh();
    for (const t of ["Asha is a top performer.", "Asha has a 7 day streak.", "Asha wrote 7 lines of code.", "Asha did 7% of the work."]) expect(ai.checkGrounding(t, FACTS).ok, t).toBe(false);
  });
});

describe("fallback with no provider", () => {
  it("returns the rule-built text, never throws, and records a skipped run", async () => {
    const { ai, db } = await fresh();
    const r = await ai.draftText(input());
    expect(r).toMatchObject({ text: FALLBACK, grounded: false, source: "rules" });
    expect(r.runId).toBeTruthy();
    expect((db().prepare("SELECT status, cost_micro_usd FROM ai_runs").get() as any)).toMatchObject({ status: "no_provider", cost_micro_usd: 0 });
  });

  it("is safe with an unknown prompt or no organisation", async () => {
    const { ai, providers } = await fresh();
    providers.setProviderOverride(fake(["x"]));
    expect((await ai.draftText(input({ promptKey: "nope" }))).text).toBe(FALLBACK);
    expect((await ai.draftText(input({ workspaceId: undefined }))).text).toBe(FALLBACK);
  });

  it("picks Bedrock only when its key is set", async () => {
    const { providers } = await fresh();
    expect(await providers.pickProvider({ AI_PROVIDER: "bedrock" } as any)).toBeNull();
    const p = await providers.pickProvider({ AWS_BEARER_TOKEN_BEDROCK: "k" } as any);
    expect(p?.id).toBe("bedrock");
    expect(p?.model).toBe("amazon.nova-micro-v1:0");
    expect(await providers.pickProvider({ AWS_BEARER_TOKEN_BEDROCK: "k", AI_PROVIDER: "none" } as any)).toBeNull();
  });
});

describe("draftText with a provider", () => {
  it("uses grounded AI text and records tokens and cost", async () => {
    const { ai, providers, db } = await fresh();
    const p = fake(["Asha finished 7 tasks, including the invoice export fix (PR #482)."]);
    providers.setProviderOverride(p);
    const r = await ai.draftText(input());
    expect(r).toMatchObject({ grounded: true, source: "ai", text: "Asha finished 7 tasks, including the invoice export fix (PR #482)." });
    const row = db().prepare("SELECT * FROM ai_runs WHERE id = ?").get(r.runId) as any;
    expect(row).toMatchObject({ workspace_id: "ws1", job: "highlight_draft", provider: "bedrock", model: "fake-model", prompt_key: "highlight.draft", prompt_version: 1, in_tokens: 100, out_tokens: 20, cost_micro_usd: 1000, grounded: 1, status: "ok" });
    expect(row.input_hash).toHaveLength(32);
  });

  it("retries once after an ungrounded reply, then falls back", async () => {
    const { ai, providers, db } = await fresh();
    const p = fake(["Asha finished 9 tasks.", "Asha finished 11 tasks."]);
    providers.setProviderOverride(p);
    const r = await ai.draftText(input());
    expect(p.generate).toHaveBeenCalledTimes(2);
    expect(p.generate.mock.calls[1][0].prompt).toContain("not allowed");
    expect(r).toMatchObject({ text: FALLBACK, grounded: false, source: "rules" });
    expect(db().prepare("SELECT COUNT(*) AS n FROM ai_runs WHERE status = 'ungrounded'").get()).toEqual({ n: 2 });
  });

  it("recovers when the second reply is grounded", async () => {
    const { ai, providers } = await fresh();
    providers.setProviderOverride(fake(["Asha finished 9 tasks.", "Asha finished 7 tasks."]));
    expect((await ai.draftText(input())).grounded).toBe(true);
  });

  it("falls back when the provider throws", async () => {
    const { ai, providers, db } = await fresh();
    providers.setProviderOverride(fake([new Error("503")]));
    const r = await ai.draftText(input());
    expect(r).toMatchObject({ text: FALLBACK, grounded: false });
    expect((db().prepare("SELECT status FROM ai_runs").get() as any).status).toBe("error");
  });
});

describe("monthly cap", () => {
  it("defaults to 5 dollars and reads AI_MONTHLY_CAP_USD", async () => {
    const { runs } = await fresh();
    expect(runs.monthlyCapUsd({} as any)).toBe(5);
    expect(runs.monthlyCapUsd({ AI_MONTHLY_CAP_USD: "12.5" } as any)).toBe(12.5);
    expect(runs.monthlyCapUsd({ AI_MONTHLY_CAP_USD: "abc" } as any)).toBe(5);
  });

  it("refuses further runs once spend reaches the cap, with a clear message, and never calls the provider", async () => {
    const { ai, providers, runs } = await fresh();
    process.env.AI_MONTHLY_CAP_USD = "0.002"; // 2000 micro-dollars: two runs of 1000
    const p = fake(["Asha finished 7 tasks."], 1000);
    providers.setProviderOverride(p);
    expect((await ai.draftText(input())).grounded).toBe(true);
    expect((await ai.draftText(input())).grounded).toBe(true);
    const third = await ai.draftText(input());
    expect(p.generate).toHaveBeenCalledTimes(2);
    expect(third).toMatchObject({ text: FALLBACK, grounded: false, source: "rules" });
    expect(third.reason).toMatch(/monthly AI limit of \$0\.00?2? ?.*reached|monthly AI limit .* reached/);
    expect(runs.capState("ws1", NOW).reached).toBe(true);
  });

  it("is per organisation and resets in a new month", async () => {
    const { ai, providers, runs } = await fresh();
    process.env.AI_MONTHLY_CAP_USD = "0.001";
    providers.setProviderOverride(fake(["Asha finished 7 tasks."], 1000));
    await ai.draftText(input());
    expect(runs.capState("ws1", NOW).reached).toBe(true);
    expect(runs.capState("ws2", NOW).reached).toBe(false);
    expect(runs.capState("ws1", Date.UTC(2026, 11, 1)).reached).toBe(false);
  });
});

describe("usage", () => {
  it("reports spend, cap and runs by job", async () => {
    const { ai, providers, runs } = await fresh();
    providers.setProviderOverride(fake(["Asha finished 7 tasks."], 2500));
    await ai.draftText(input());
    await ai.draftText(input({ job: "person_summary", promptKey: "person.summary" }));
    const u = runs.usage("ws1", NOW);
    expect(u).toMatchObject({ month: "2026-11", capUsd: 5, spentUsd: 0.005, capReached: false });
    expect(u.runsByJob.map((j) => [j.job, j.runs, j.used])).toEqual([["highlight_draft", 1, 1], ["person_summary", 1, 1]]);
  });

  it("GET /api/ai/usage needs a signed-in admin", async () => {
    await fresh();
    const { GET } = await import("@/app/api/ai/usage/route");
    const res = await GET(new Request("http://localhost/api/ai/usage"));
    expect(res.status).toBe(401);
  });
});

describe("prompts", () => {
  it("are versioned and the latest is returned", async () => {
    const { ai } = await fresh();
    for (const k of ["highlight.draft", "person.summary", "kudos.tidy", "win.tidy"]) expect(ai.getPrompt(k)?.version).toBeGreaterThanOrEqual(1);
    expect(ai.getPrompt("missing")).toBeNull();
    expect(ai.getPrompt("highlight.draft", 99)).toBeNull();
  });
});
