import { byName } from "@/components/ui/people";
import type { Access } from "@/modules/identity/access";
import type { CoveragePerson, CoverageSource } from "@/modules/kudos/types";

// Helpers for the HR screen. Everything here keeps people A to Z and says only what was or was not recorded.

export type Window = "all" | 30 | 60 | 90;

// HR, leadership and org admins see the HR views; everyone else gets a polite note (the APIs refuse them anyway).
export const canSeeHr = (access: readonly Access[]) => access.some((a) => a === "hr" || a === "leadership" || a === "org_admin");

// "Nothing recognised in N days": a person with nothing in 90 days also has nothing in 60 and 30. Always A to Z.
export function inWindow(people: readonly CoveragePerson[], w: Window): CoveragePerson[] {
  const list = w === "all" ? [...people] : people.filter((p) => p.nothingIn !== null && p.nothingIn >= w);
  return list.sort((a, b) => byName(a.name, b.name));
}

export const SOURCE_LABEL: Record<CoverageSource, string> = { highlight: "a highlight", win: "a win", kudos: "kudos", nomination: "a nomination" };

export const lastText = (p: Pick<CoveragePerson, "lastRecognisedAt" | "lastSource">, fmtDate: (ms: number) => string) =>
  p.lastRecognisedAt ? `${fmtDate(p.lastRecognisedAt)} (${p.lastSource ? SOURCE_LABEL[p.lastSource] : "recognised"})` : "Nothing on record yet";

export const WINDOW_OPTIONS: { value: "all" | "30" | "60" | "90"; label: string }[] = [
  { value: "all", label: "Everyone" },
  { value: "30", label: "Nothing in 30 days" },
  { value: "60", label: "Nothing in 60 days" },
  { value: "90", label: "Nothing in 90 days" },
];

// <input type="date"> value (YYYY-MM-DD) is what the appraisal API takes as a date.
export const validRange = (from: string, to: string) => !from || !to || from <= to;

export function appraisalUrl(personId: string, from: string, to: string, format: "csv" | "json"): string {
  const q = new URLSearchParams({ format });
  if (from) q.set("from", from);
  if (to) q.set("to", to);
  return `/api/hr/appraisal/${encodeURIComponent(personId)}?${q.toString()}`;
}
