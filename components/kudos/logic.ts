import { byName } from "@/components/ui/people";
import { KUDOS_MESSAGE_MAX, type CycleStatus, type CycleView, type KudosVisibility, type KudosYou, type NominationOutcome } from "@/modules/kudos/types";

// Plain helpers for the kudos and nomination screens, kept out of the components so they can be tested without a browser.
// Nothing here scores, ranks or compares people.

export type Recipient = { id: string; name: string; team?: string | null };

// A to Z by display name, then a typed search over name and team.
export function recipientsFor(list: readonly Recipient[], query: string): Recipient[] {
  const q = query.trim().toLowerCase();
  const sorted = [...list].sort((a, b) => byName(a.name, b.name));
  return q ? sorted.filter((p) => p.name.toLowerCase().includes(q) || (p.team ?? "").toLowerCase().includes(q)) : sorted;
}

export const VISIBILITY_OPTIONS: { value: KudosVisibility; label: string; help: string }[] = [
  { value: "org", label: "Everyone", help: "Shown in the feed for the whole org." },
  { value: "team", label: "My team", help: "Your team, the person and their manager can see it." },
  { value: "private", label: "Private", help: "Only you, the person and their manager can see it." },
];
export const visibilityLabel = (v: KudosVisibility) => VISIBILITY_OPTIONS.find((o) => o.value === v)?.label ?? v;

// "3 left this week" for the sender. The limit is explained next to it, so the number is never a surprise.
export function allowanceText(you: Pick<KudosYou, "remainingThisWeek"> | null): string {
  if (!you) return "Link your account to a person to give kudos";
  const n = you.remainingThisWeek;
  return n <= 0 ? "None left this week" : `${n} left this week`;
}

export function limitsText(you: Pick<KudosYou, "weeklyLimit" | "perPersonLimit"> | null): string {
  if (!you) return "Kudos are limited to a few in any 7 days, and to the same person only a couple of times. Hiding a kudos does not give one back. A short, specific thank-you works best.";
  const week = you.weeklyLimit;
  const per = you.perPersonLimit;
  return `You can give ${week} kudos in any 7 days, and at most ${per} to the same person. Hiding a kudos does not give one back. A short, specific thank-you works best.`;
}

// null when the form can be sent. The server checks all of this again; this only saves a round trip.
export function kudosProblem(f: { toPersonId: string; message: string; remaining: number | null }): string | null {
  if (f.remaining !== null && f.remaining <= 0) return "You have no kudos left this week. Your allowance comes back as earlier ones pass 7 days.";
  if (!f.toPersonId) return "Pick who this is for.";
  const m = f.message.trim();
  if (!m) return "Say what they did and why it mattered.";
  if (m.length > KUDOS_MESSAGE_MAX) return `Keep it to ${KUDOS_MESSAGE_MAX} characters.`;
  return null;
}

export const messageLeft = (message: string) => KUDOS_MESSAGE_MAX - message.length;

// Evidence links: one per line, http or https only.
export function parseUrls(text: string): { urls: string[]; bad: string[] } {
  const parts = text.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
  const urls: string[] = [];
  const bad: string[] = [];
  for (const p of parts) (/^https?:\/\/\S+$/i.test(p) ? urls : bad).push(p);
  return { urls, bad };
}
export const safeHref = (u: string) => (/^https?:\/\//i.test(u) ? u : undefined);

export const LIMIT_CODES: Record<string, string> = {
  weekly_limit: "You have used all your kudos for this week.",
  per_person_limit: "You have already given this person the most kudos allowed in 7 days.",
  nomination_limit: "You have used all your nominations in this cycle.",
};

// ---- nomination cycles ----
export const CYCLE_STATUS_LABEL: Record<CycleStatus, string> = { open: "Open for nominations", closed: "Closed, shortlist being chosen", shortlisted: "Shortlist final", decided: "Announced" };
export const OUTCOME_LABEL: Record<NominationOutcome, string> = { selected: "Selected", special_mention: "Special mention", not_selected: "Not selected this time" };
export const OUTCOMES: NominationOutcome[] = ["selected", "special_mention", "not_selected"];

export const KIND_LABEL = { spotlight: "Spotlight", orbit: "Orbit award" } as const;

// What the viewer can do next in a cycle, in order. Mirrors the server rules (modules/kudos/cycles.ts), which enforce them.
export function cycleActions(c: Pick<CycleView, "status" | "canManage" | "isPanel" | "mine">): { nominate: boolean; close: boolean; shortlist: boolean; finalize: boolean; decide: boolean; panel: boolean } {
  return {
    nominate: c.status === "open" && !!c.mine?.canNominate && (c.mine?.remaining ?? 0) > 0,
    close: c.status === "open" && c.canManage,
    shortlist: c.status === "closed" && (c.canManage || c.isPanel),
    finalize: c.status === "closed" && c.canManage,
    decide: c.status === "shortlisted" && c.canManage,
    panel: c.canManage && (c.status === "open" || c.status === "closed"),
  };
}

export const dayText = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

// <input type="date"> value (YYYY-MM-DD, local end of day) to epoch ms
export function endOfDay(value: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59).getTime() : null;
}
