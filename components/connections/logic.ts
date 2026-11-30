import type { PillTone } from "@/components/ui/Pill";
import { ago } from "@/components/ui/format";

// Plain wording and small rules for the connection screens. No component code here, so tests can call it directly.

export type HealthStateKey = "healthy" | "needs_attention" | "not_configured" | "paused" | "not_connected";

export const HEALTH_LABEL: Record<HealthStateKey, string> = {
  healthy: "Healthy",
  needs_attention: "Needs attention",
  not_configured: "Not configured",
  paused: "Paused",
  not_connected: "Not connected",
};

export const HEALTH_TONE: Record<HealthStateKey, PillTone> = {
  healthy: "ok",
  needs_attention: "attention",
  not_configured: "neutral",
  paused: "info",
  not_connected: "neutral",
};

export const healthLabel = (s: string) => HEALTH_LABEL[s as HealthStateKey] ?? "Unknown";
export const healthTone = (s: string): PillTone => HEALTH_TONE[s as HealthStateKey] ?? "neutral";

// The calendar-by-link sources have their own status words.
export const SOURCE_STATUS: Record<string, { label: string; tone: PillTone }> = {
  new: { label: "Waiting for the first sync", tone: "info" },
  ok: { label: "Healthy", tone: "ok" },
  error: { label: "Needs attention", tone: "attention" },
  not_configured: { label: "Not configured", tone: "neutral" },
};
export const sourceStatus = (s: string) => SOURCE_STATUS[s] ?? { label: "Unknown", tone: "neutral" as PillTone };

export const syncedText = (ms: number | null | undefined, now = Date.now()) => (ms ? `Last sync ${ago(ms, now)}` : "Not synced yet");

export const KIND_LABEL: Record<string, string> = { ics: "Calendar link", mirror: "Client mirror events", google: "Google Calendar" };

// What each way of adding a calendar stores and never stores, for the connect wizard (the OAuth tools bring their own lists).
export const LINK_STORES = [
  "When each meeting starts and ends, and how long it is",
  "How many people were invited",
  "The company domains of the people invited, such as acme.com",
  "Whether the meeting was internal or with an outside company",
  "The client it is tagged to, if any",
];
export const LINK_NEVER = [
  "Meeting titles, unless your org turns that on",
  "Names or e-mail addresses of the people invited",
  "Descriptions, notes, locations or links to calls",
  "The secret calendar address in readable form (it is kept sealed and shown only as its host name)",
];

export const HOWTO = {
  google: [
    "Open Google Calendar on a computer and go to Settings.",
    "Under Settings for my calendars, pick the calendar.",
    "Find Integrate calendar and copy the Secret address in iCal format.",
    "Paste it below. Anyone with that address can read the calendar, so do not share it.",
  ],
  outlook: [
    "Open Outlook on the web and go to Settings, then Calendar, then Shared calendars.",
    "Under Publish a calendar, choose the calendar and the permission Can view all details.",
    "Press Publish and copy the ICS link.",
    "Paste it below. DigiOrbit only reads times, counts and company domains from it.",
  ],
};

export const MIRROR_EXPLAIN =
  "Some clients do not share their calendar with you. Make a tagged mirror event instead: in your own calendar, add an event for the client meeting with the tag in its title, for example [Acme] Weekly sync. DigiOrbit reads the tag in memory, keeps only the time, length and counts, and drops the title. Events with no tag are ignored.";

export const UNLINK_TEXT = {
  link: "Collecting from this calendar stops right away. The meetings already collected from it are deleted from DigiOrbit. Your calendar itself is not changed.",
  oauth: "Collecting stops right away and DigiOrbit asks the provider to cancel its access. Everything collected from this connection is deleted from DigiOrbit. The tool itself is not changed.",
  org: "Collecting stops right away for the whole org, and everything collected from this connection is deleted from DigiOrbit. Nothing is changed in the tool itself.",
};

// One stable colour per client: a name always gets the same swatch. It names the client, it never says good or bad.
const SWATCH = ["var(--accent)", "var(--teal)", "var(--sky)", "var(--violet)", "var(--amber)", "var(--coral)"];
export function clientColor(name: string): string {
  let h = 0;
  for (const ch of name.trim().toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return SWATCH[h % SWATCH.length];
}

export const splitDomains = (s: string) => [...new Set(s.split(/[\s,;]+/).map((d) => d.trim().toLowerCase().replace(/^@/, "")).filter(Boolean))];

export const byName = <T extends { name: string }>(xs: readonly T[]) => [...xs].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));

// "?connected=google_calendar" / "?error=..." after the provider sends the person back.
// What ?error=<code> means. Free text from the address is never shown (anyone could craft a link that says anything).
export const ERROR_WORDS: Record<string, string> = {
  unknown: "That connection does not exist.",
  not_configured: "This connection is not set up on this server yet. Ask an admin.",
  cancelled: "You cancelled the connection.",
  link: "The connection link was not valid or has expired. Start again from this page.",
  no_access: "Your access does not allow connecting this.",
  account: "That account is not allowed here. Use your company account, not a personal one.",
  taken: "That account is already connected, possibly to another organisation.",
  failed: "The connection could not be completed. Try again.",
};

export function resultNote(search: string, labelOf: (id: string) => string): { tone: "ok" | "critical"; text: string } | null {
  const p = new URLSearchParams(search);
  const err = p.get("error");
  if (err) return { tone: "critical", text: ERROR_WORDS[err] ?? ERROR_WORDS.failed };
  const ok = p.get("connected");
  if (ok) return { tone: "ok", text: `${labelOf(ok)} is connected. The first sync has been queued.` };
  return null;
}

export const startUrl = (id: string, o: { clientTag?: string; label?: string } = {}) => {
  const q = new URLSearchParams();
  if (o.clientTag?.trim()) q.set("clientTag", o.clientTag.trim());
  if (o.label?.trim()) q.set("label", o.label.trim());
  const s = q.toString();
  return `/api/connectors/${encodeURIComponent(id)}/start${s ? `?${s}` : ""}`;
};

export const splitIds = (s: string) => [...new Set(s.split(/[\s,;]+/).map((d) => d.trim()).filter(Boolean))];
