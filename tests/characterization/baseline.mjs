// Manages the real-data baseline that lives OUTSIDE the repo (see README.md next to this file).
//   node tests/characterization/baseline.mjs freeze   copy data/platform.db there and start a fresh baseline
//   node tests/characterization/baseline.mjs accept   the last run's differences were intended: make them the baseline
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const DIR = process.env.DIGIORBIT_BASELINE_DIR || path.join(os.homedir(), ".digiorbit-baseline"); // keep in sync with paths.ts
const SOURCE = process.env.PLATFORM_DB || path.join(process.cwd(), "data", "platform.db");
const cmd = process.argv[2];

if (cmd === "freeze") {
  if (!existsSync(SOURCE)) throw new Error(`No database at ${SOURCE}`);
  mkdirSync(DIR, { recursive: true });
  for (const f of ["platform.db", "baseline.json", "actual.json", "meta.json"]) rmSync(path.join(DIR, f), { force: true });
  // VACUUM INTO writes one consistent file, including changes still in the WAL, even while the dev server is running
  const src = new DatabaseSync(SOURCE, { readOnly: true });
  src.exec(`VACUUM INTO '${path.join(DIR, "platform.db").replaceAll("'", "''")}'`);
  src.close();
  // "Now" is frozen at the end of the day of the latest activity in the data (not today), so "the last 7 / 30 days"
  // windows hold real work even when the copy was last synced weeks ago.
  const copy = new DatabaseSync(path.join(DIR, "platform.db"), { readOnly: true });
  const latest = copy
    .prepare(
      `SELECT MAX(v) AS v FROM (
         SELECT MAX(created_at) AS v FROM tasks UNION ALL SELECT MAX(done_at) FROM tasks UNION ALL SELECT MAX(at) FROM commits
         UNION ALL SELECT MAX(opened_at) FROM pull_requests UNION ALL SELECT MAX(merged_at) FROM pull_requests)`,
    )
    .get().v;
  copy.close();
  const DAY = 86_400_000;
  const now = latest ? Math.min(Math.floor(latest / DAY) * DAY + DAY - 1, Date.now()) : Date.now();
  writeFileSync(path.join(DIR, "meta.json"), JSON.stringify({ now, nowIso: new Date(now).toISOString(), source: SOURCE, frozenAt: new Date().toISOString() }, null, 1));
  console.log(`Frozen a copy of ${SOURCE} in ${DIR}. Run "npm run test:baseline" to record the baseline.`);
} else if (cmd === "accept") {
  const actual = path.join(DIR, "actual.json");
  if (!existsSync(actual)) throw new Error("Nothing to accept: the last run matched the baseline (or has not run).");
  renameSync(actual, path.join(DIR, "baseline.json"));
  console.log("Accepted: the last run's numbers are now the baseline.");
} else {
  console.log("Usage: node tests/characterization/baseline.mjs freeze|accept");
  process.exitCode = 1;
}
