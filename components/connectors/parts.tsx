import type { DataCheckResult } from "@/modules/connectors/types";
import { Pill } from "@/components/ui/Pill";
import { dateText } from "@/components/ui/format";

// Setup steps per connector. Env var names only: a value is never shown or asked for here.
const ENV_NAMES: Record<string, string> = {
  google_calendar: "GOOGLE_CAL_CLIENT_ID and GOOGLE_CAL_CLIENT_SECRET",
  microsoft_calendar: "MS_CLIENT_ID, MS_CLIENT_SECRET and MS_TENANT",
  slack: "SLACK_CLIENT_ID, SLACK_CLIENT_SECRET and SLACK_SIGNING_SECRET",
  figma: "FIGMA_CLIENT_ID and FIGMA_CLIENT_SECRET",
};

export function setupSteps(id: string, origin: string): string[] {
  const base = origin || "your DigiOrbit address";
  const redirect = `${base}/api/connectors/${id}/callback`;
  const env = ENV_NAMES[id] ?? "the keys for this tool";
  const common = [`Register the app with the provider and add this redirect address: ${redirect}`, `Put the keys in the server environment as ${env}, then restart the server.`];
  if (id === "google_calendar") return ["Create an Internal OAuth app in Google Cloud for your workspace, with the read-only Calendar permission.", ...common, "Come back here: this card turns to Not connected and each person can connect their calendar."];
  if (id === "microsoft_calendar") return ["Register an app in Microsoft Entra for your tenant with the read-only Calendars permission.", ...common, "Come back here and each person can connect their Outlook or Teams calendar."];
  if (id === "slack")
    return [
      "Create a Slack app for your workspace.",
      ...common,
      `Add a slash command /kudos that points to ${base}/api/connectors/slack/commands`,
      `Turn on Event Subscriptions and point them to ${base}/api/connectors/slack/events. Subscribe to reaction_added and app_uninstalled.`,
      "Connect Slack below as an org connection.",
    ];
  return ["Create a Figma app for your organisation.", ...common, "Connect Figma below as an org connection."];
}

// The result of the last Data check: whether the counts DigiOrbit holds match what the provider reports.
export function DataCheck({ check }: { check: DataCheckResult | null }) {
  if (!check) return <p className="mt-2 text-small text-fg-muted" data-check="none">Data check: not run yet. It runs after each sync.</p>;
  const counts = Object.entries(check.counts ?? {}).filter(([, n]) => typeof n === "number");
  return (
    <div className="mt-2 rounded-control bg-surface-1 p-3" data-check={check.ok ? "ok" : "problem"}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-label font-medium uppercase tracking-[var(--tracking-label)] text-fg-muted">Data check</span>
        <Pill tone={check.ok ? "ok" : "attention"}>{check.ok ? "Matches" : "Needs a look"}</Pill>
        <span className="text-small text-fg-muted">{dateText(check.checkedAt)}</span>
      </div>
      <p className="mt-1 text-small text-fg">{check.message}</p>
      {counts.length > 0 && (
        <dl className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-small text-fg-muted">
          {counts.map(([k, n]) => (
            <div key={k} className="flex gap-1"><dt>{k.replace(/_/g, " ")}</dt><dd className="tabular-nums text-fg">{n}</dd></div>
          ))}
        </dl>
      )}
    </div>
  );
}

// A switch with a plain explanation. Off by default is stated by the caller in `help`.
export function SettingsBlock({ id, label, help, on, disabled, onToggle }: { id: string; label: string; help: string; on: boolean; disabled?: boolean; onToggle: (next: boolean) => void }) {
  return (
    <div className="flex items-start gap-3">
      <input id={id} type="checkbox" role="switch" checked={on} disabled={disabled} onChange={(e) => onToggle(e.target.checked)} className="ui-focus mt-1 h-5 w-5 shrink-0 accent-[var(--accent)]" aria-describedby={`${id}-help`} />
      <div className="min-w-0">
        <label htmlFor={id} className="text-body font-medium">{label}</label>
        <p id={`${id}-help`} className="text-small text-fg-muted">{help}</p>
      </div>
    </div>
  );
}
