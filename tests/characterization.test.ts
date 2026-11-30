import { copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { captureAll, diffPaths } from "./characterization/capture";
import { BASELINE_DIR } from "./characterization/paths";
import { seedDataset } from "./fixtures/seed";
import { buildOverview } from "../lib/analytics/overview";
import { personWork } from "../lib/analytics/personWork";
import { projectReport, repoActivity, type ProjectDef } from "../lib/analytics/projects";
import { analyzeTeam } from "../lib/analytics/capability";
import { buildInsightInput, ruleBasedInsight } from "../lib/analytics/insights";
import { ALL_DAYS } from "../lib/analytics/types";

// Route handlers call connection() to opt out of prerendering; outside a Next.js request it has nothing to do.
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {} }));

// ---------------------------------------------------------------------------------------------------------------------
// 1. Real data (local only). A frozen copy of the real database lives OUTSIDE the repo (it holds real names). This
//    checks that every screen and chat-tool number is exactly what it was when the copy was frozen. It is skipped when
//    there is no frozen copy (on CI and on fresh machines). See tests/characterization/README.md.
// ---------------------------------------------------------------------------------------------------------------------
const DB = path.join(BASELINE_DIR, "platform.db");
const META = path.join(BASELINE_DIR, "meta.json");
const BASELINE = path.join(BASELINE_DIR, "baseline.json");
const ACTUAL = path.join(BASELINE_DIR, "actual.json");

describe.skipIf(!existsSync(DB))("characterization: real data", () => {
  it("every screen and AI-tool number matches the baseline", { timeout: 300_000 }, async () => {
    const { now } = JSON.parse(readFileSync(META, "utf8")) as { now: number };
    const tmp = path.join(os.tmpdir(), `digiorbit-characterization-${process.pid}.db`);
    copyFileSync(DB, tmp); // the app migrates and writes a session: never touch the frozen copy itself
    vi.useFakeTimers({ toFake: ["Date"], now });
    process.env.PLATFORM_DB = tmp;
    delete (globalThis as { __platformDb?: unknown }).__platformDb;
    vi.resetModules();
    try {
      const { db } = await import("@/lib/db");
      const owner = db().prepare("SELECT user_id, workspace_id FROM memberships WHERE role IN ('owner', 'cxo') ORDER BY created_at LIMIT 1").get() as { user_id: string; workspace_id: string } | undefined;
      if (!owner) throw new Error("The frozen database has no owner or CXO account to view the screens as.");
      const { createSession } = await import("@/lib/platform/auth");
      const cookie = `px_session=${createSession(owner.user_id, owner.workspace_id, now).token}`;

      const actual = JSON.parse(JSON.stringify(await captureAll({ workspaceId: owner.workspace_id, cookie, now })));
      if (!existsSync(BASELINE)) {
        writeFileSync(BASELINE, JSON.stringify(actual, null, 1));
        console.log(`Baseline saved: ${Object.keys(actual).length} captures -> ${BASELINE}`);
        return;
      }
      const differences = diffPaths(JSON.parse(readFileSync(BASELINE, "utf8")), actual);
      if (differences.length) writeFileSync(ACTUAL, JSON.stringify(actual, null, 1));
      else rmSync(ACTUAL, { force: true });
      expect(
        differences,
        `Numbers changed. If every change below is intended, accept them with "npm run baseline:accept". Full output: ${ACTUAL}`,
      ).toEqual([]);
    } finally {
      vi.useRealTimers();
      (globalThis as { __platformDb?: { close(): void } }).__platformDb?.close();
      delete (globalThis as { __platformDb?: unknown }).__platformDb;
      for (const f of [tmp, `${tmp}-wal`, `${tmp}-shm`]) rmSync(f, { force: true });
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// 2. Synthetic data (runs everywhere, committed). The same idea on the generated test team, through the analytics
//    functions directly, so CI also catches unintended changes to the numbers.
// ---------------------------------------------------------------------------------------------------------------------
describe("characterization: synthetic team", () => {
  const NOW = Date.UTC(2026, 9, 26, 12);
  const ds = seedDataset(NOW);
  const project: ProjectDef = {
    id: "proj-1",
    name: "Mobile App",
    repos: [...new Set(ds.commits.map((c) => c.repo))].sort().map((repo, i) => ({ repo, layer: i % 2 ? "backend" : "frontend", part: null })),
    taskLists: ["Mobile App"],
  };

  it("overview, person work, projects, repos and AI-summary inputs are unchanged", async () => {
    const out: Record<string, unknown> = {};
    for (const days of [7, 30, 90, ALL_DAYS]) out[`overview/${days}`] = buildOverview(ds, NOW, days);
    out["overview/30/developer"] = buildOverview(ds, NOW, 30, "developer");
    for (const p of ds.people) for (const days of [30, 0]) out[`person/${p.id}/${days}`] = personWork(ds, p.id, [project], NOW, days);
    for (const days of [30, 0]) out[`project/${days}`] = projectReport(ds, project, NOW, days);
    for (const days of [30, 0]) out[`repos/${days}`] = repoActivity(ds, NOW, days);
    for (const card of analyzeTeam(ds, NOW, 30)) {
      const w = personWork(ds, card.person.id, [project], NOW, 30).tasks;
      const input = buildInsightInput(card, ds.people.length, NOW, { finished: w.finished, fromImport: w.notCounted, open: w.open });
      out[`insight/${card.person.id}`] = { input, rules: ruleBasedInsight(input) };
    }
    await expect(JSON.stringify(out, null, 1)).toMatchFileSnapshot("__snapshots__/characterization.synthetic.json");
  });
});
