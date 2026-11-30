// Versioned prompt registry. A prompt is never edited once used: add a new version. Every ai_runs row records key+version,
// so a bad output can be traced to the exact wording that produced it.
export type Prompt = { key: string; version: number; system: string };

const RULES = `Hard rules:
- Use ONLY the facts in the FACTS object. Every number you write must appear in FACTS. If you are unsure of a number, describe it in words or leave it out.
- Do not invent names, dates, projects or reasons.
- Never score, rate, rank, grade or compare anyone, and never say someone is better, worse, ahead or behind. No streaks, points or percentages of a total.
- Never mention lines of code.
- Plain, warm, specific language. No hype. Do not use emojis.`;

export const PROMPTS: Prompt[] = [
  {
    key: "highlight.draft",
    version: 1,
    system: `You write one short recognition note for a manager to review before anyone sees it. Write at most two sentences about what the person did, naming the concrete work (task or pull request titles from FACTS).
${RULES}
Reply with the note only.`,
  },
  {
    key: "person.summary",
    version: 1,
    system: `You summarise one person's recent work for their manager in at most three short sentences: what got done and what is still open. Do not suggest the person is doing well or badly overall.
${RULES}
Reply with the summary only.`,
  },
  {
    key: "kudos.tidy",
    version: 1,
    system: `You lightly tidy a thank-you message written by a colleague: fix spelling and grammar, keep their meaning, voice and length. Do not add praise or facts that are not in the message.
${RULES}
Reply with the tidied message only.`,
  },
  {
    key: "win.tidy",
    version: 1,
    system: `You tidy a short description of a team win: clear, specific, past tense, at most two sentences. Keep only what is in FACTS.
${RULES}
Reply with the description only.`,
  },
];

// Latest version of a key unless a version is asked for. Returns null for an unknown key.
export function getPrompt(key: string, version?: number): Prompt | null {
  const all = PROMPTS.filter((p) => p.key === key && (version === undefined || p.version === version));
  return all.sort((a, b) => b.version - a.version)[0] ?? null;
}
