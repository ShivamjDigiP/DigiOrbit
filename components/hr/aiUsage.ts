import type { Usage } from "@/modules/ai/runs";

// GET /api/ai/usage: the month's spend against the org cap, runs by use, and which provider is active (null = none set up).
export type AiUsage = Usage & { provider: { id: string; model: string } | null };

export const JOB_LABEL: Record<string, string> = {
  highlight_draft: "Drafting highlights for review",
  person_summary: "Person summaries",
  kudos_tidy: "Tidying kudos wording",
  win_tidy: "Tidying wins wording",
};

// Money in dollars: cents once it is a visible amount, "under $0.01" before that, so a small real spend never shows as nothing.
export function moneyText(usd: number): string {
  if (!usd) return "$0.00";
  return usd < 0.01 ? "under $0.01" : `$${usd.toFixed(2)}`;
}

// 0 to 1, for the width of the budget bar
export const capRatio = (u: Pick<AiUsage, "capUsd" | "spentUsd">) => (u.capUsd > 0 ? Math.min(1, Math.max(0, u.spentUsd / u.capUsd)) : 1);

// "2026-11" -> "November 2026"
export function monthText(month: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  return m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1)).toLocaleDateString("en", { month: "long", year: "numeric", timeZone: "UTC" }) : month;
}
