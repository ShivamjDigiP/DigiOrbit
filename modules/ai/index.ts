import { currentPlatform } from "@/lib/platform/context";
import { checkGrounding } from "./grounding";
import { getPrompt } from "./prompts";
import { pickProvider } from "./providers";
import { capState, inputHash, recordRun, type RunStatus } from "./runs";

export { checkGrounding, factNumbers } from "./grounding";
export { PROMPTS, getPrompt } from "./prompts";
export { capState, usage, monthlyCapUsd } from "./runs";
export { pickProvider, setProviderOverride, type AiProvider } from "./providers";

export type DraftInput = {
  job: string; // what this is for, e.g. "highlight_draft": used for the cost report
  promptKey: string; // a key in the prompts registry, e.g. "highlight.draft"
  facts: unknown; // the ONLY source of numbers and names the model may use
  fallback: string; // rule-built text from the same facts; returned whenever AI is unavailable or fails the check
  workspaceId?: string; // needed only outside a signed-in request (background jobs); otherwise the caller's org is used
  maxTokens?: number;
  now?: number;
};
export type DraftResult = {
  text: string; // always safe text: AI text that passed grounding, else the fallback
  grounded: boolean; // true only when AI text passed the grounding check and is what `text` holds
  source: "ai" | "rules";
  runId: string | null; // the last ai_runs row, to store as highlights.ai_run_id; null when nothing could be recorded
  reason?: string; // why the fallback was used
};

const MAX_ATTEMPTS = 2;

// Draft text with AI when allowed, otherwise (or when the reply fails the grounding check) return `fallback`.
// Never throws. An AI draft is only a suggestion: callers keep it as `pending` until a human confirms it.
export async function draftText(input: DraftInput): Promise<DraftResult> {
  const rules = (reason: string, runId: string | null): DraftResult => ({ text: input.fallback, grounded: false, source: "rules", runId, reason });
  try {
    const workspaceId = input.workspaceId ?? currentPlatform()?.workspaceId;
    const prompt = getPrompt(input.promptKey);
    if (!workspaceId) return rules("No organisation to bill the AI run to.", null);
    if (!prompt) return rules(`Unknown prompt "${input.promptKey}".`, null);
    const base = { workspaceId, job: input.job, promptKey: prompt.key, promptVersion: prompt.version, inputHash: inputHash(prompt.key, prompt.version, input.facts), now: input.now };
    type Extra = { provider?: string; model?: string; inTokens?: number; outTokens?: number; costMicroUsd?: number; grounded?: boolean; ms?: number };
    const log = (status: RunStatus, extra: Extra = {}) => {
      try {
        return recordRun({ ...base, ...extra, provider: extra.provider ?? "none", model: extra.model ?? "", status });
      } catch {
        return null;
      }
    };

    const provider = await pickProvider();
    if (!provider) return rules("No AI provider is configured.", log("no_provider"));
    const cap = capState(workspaceId, input.now);
    if (cap.reached) return rules(cap.message ?? "The monthly AI limit is reached.", log("capped", { provider: provider.id, model: provider.model }));

    const factsJson = JSON.stringify(input.facts);
    let feedback = "";
    let runId: string | null = null;
    let reason = "The AI reply did not pass the grounding check.";
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const started = Date.now();
      try {
        const out = await provider.generate({ system: prompt.system, prompt: `FACTS:\n${factsJson}${feedback}`, maxTokens: input.maxTokens ?? 300 });
        const meta = { provider: provider.id, model: out.model, inTokens: out.inTokens, outTokens: out.outTokens, costMicroUsd: provider.cost(out.inTokens, out.outTokens), ms: Date.now() - started };
        const g = checkGrounding(out.text, input.facts);
        if (g.ok) return { text: out.text.trim(), grounded: true, source: "ai", runId: log("ok", { ...meta, grounded: true }) };
        runId = log("ungrounded", meta);
        const problems = [...g.ungrounded, ...g.banned];
        reason = `The AI reply used wording or numbers that are not in the facts (${problems.join(", ")}).`;
        feedback = `\n\nYour previous reply used numbers or wording that are not allowed (${problems.join(", ")}). Rewrite using only numbers from FACTS, or use words instead.`;
      } catch {
        runId = log("error", { provider: provider.id, model: provider.model, ms: Date.now() - started });
        reason = "The AI provider failed.";
        break; // a provider outage is not fixed by asking again right away
      }
      if (capState(workspaceId, input.now).reached) break;
    }
    return rules(reason, runId);
  } catch {
    return rules("AI drafting failed.", null);
  }
}
