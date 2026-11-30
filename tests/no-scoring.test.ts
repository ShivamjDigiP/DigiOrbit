import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { JUDGING, visibleText } from "./judging";

// The rule and the word list live in ./judging.ts (shared with the AI-tool guard in cxo-tools.test.ts).
const ROOT = path.resolve(__dirname, "..");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    return statSync(p).isDirectory() ? files(p) : /\.tsx$/.test(name) ? [p] : [];
  });
}

describe("no scoring, ranking or rating wording", () => {
  it("the guard itself catches judging words and ignores comments", () => {
    expect(visibleText(`<p>Top performers</p> // the rank here is fine`).filter((t) => JUDGING.test(t))).toEqual(["Top performers"]);
    expect(visibleText(`const label = "Completion streak";`).some((t) => JUDGING.test(t))).toBe(true);
    expect(visibleText(`/* scored */ const ok = "Tasks finished";`).some((t) => JUDGING.test(t))).toBe(false);
  });

  it("no screen shows a score, rank, rating, streak or 'most active' wording", () => {
    const found = [...files(path.join(ROOT, "components")), ...files(path.join(ROOT, "app"))].flatMap((f) =>
      visibleText(readFileSync(f, "utf8"))
        .filter((t) => JUDGING.test(t))
        .map((t) => `${path.relative(ROOT, f)}: "${t.slice(0, 100)}"`),
    );
    expect(found).toEqual([]);
  });
});
