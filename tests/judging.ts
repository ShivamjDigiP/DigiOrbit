// DigiOrbit's core rule: people are never scored, ranked, rated or set against each other. This guard reads every piece
// of text a person can see in the UI and fails if judging words come back. (Internal names such as a PR-to-task match
// "score" are fine: they are never shown as a verdict about a person.) The AI side is guarded in cxo-tools.test.ts.
// Decision 2026-11-30: the owner asked for the Overview people list to default to "most active first" (a plain count of
// tasks finished + commits + PRs merged in the period, with an A to Z switch), so "most active" is allowed on that one control.
export const JUDGING =
  /\b(scores?|scored|scoring|rank|ranks|ranked|ranking|rankings|rating|ratings|rated|leaderboard|least active|top performers?|best performers?|worst performers?|streaks?|impact points|worth a conversation)\b/i;

// Everything the user can read in a component: JSX text and string literals, with comments removed first.
export function visibleText(source: string): string[] {
  const code = source
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "") // {/* JSX comments */}
    .replace(/\/\*[\s\S]*?\*\//g, "") // /* block comments */
    .replace(/(^|[^:"'`])\/\/.*$/gm, "$1"); // // line comments (not the // inside "https://")
  const strings = [...code.matchAll(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g)].map((m) => m[0].slice(1, -1));
  const jsxText = [...code.matchAll(/>([^<>{}]+)</g)].map((m) => m[1].trim()).filter(Boolean);
  return [...strings, ...jsxText];
}

