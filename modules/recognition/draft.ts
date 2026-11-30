import { draftText } from "@/modules/ai";
import type { Candidate } from "./detectors";

// The only place recognition talks to the AI layer. Rule-built text is always the fallback, so a missing key, a spent cap,
// a failed grounding check or any error simply leaves the rule text in place. Never throws.
// Facts sent are aliased: no names or emails, only counts, dates and the titles of the work itself.
export async function polishDraft(workspaceId: string, c: Candidate): Promise<{ text: string; runId: string | null }> {
  try {
    const work = c.evidence.items.slice(0, 3).map((i) => i.label);
    const r = await draftText({ job: "highlight_draft", promptKey: "highlight.draft", facts: { ...c.aiFacts, work }, fallback: c.draftText, workspaceId });
    const used = r.grounded && !!r.text.trim();
    return { text: used ? r.text.trim() : c.draftText, runId: used ? (r.runId ?? null) : null }; // runId marks text the AI wrote
  } catch {
    return { text: c.draftText, runId: null };
  }
}
