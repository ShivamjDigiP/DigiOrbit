import type { ConnectorId } from "./types";

// The connector registry: what each connector is, what it needs, what it stores and what it NEVER stores. The "What we collect"
// page reads collectSummary(). A connector is "configured" only when every env var it needs is present; otherwise it is inactive.
export type OAuthSpec = {
  authorizeUrl: string;
  tokenUrl: string;
  scopes: string[];
  scopeParam?: string; // default "scope"
  scopeSeparator?: string; // default " "
  pkce: boolean;
  clientIdEnv: string;
  clientSecretEnv: string;
  tokenAuth: "body" | "basic"; // how the client secret is sent to the token endpoint
  revokeUrl?: string;
  extraAuthorizeParams?: Record<string, string>;
};

export type ConnectorDef = {
  id: ConnectorId;
  label: string;
  description: string;
  scope: "person" | "org";
  env: string[]; // every one must be set
  scopes: string[]; // permissions asked of the provider
  stores: string[];
  neverStores: string[];
  capabilities: string[];
  oauth: OAuthSpec;
  syncEveryMinutes: number | null; // null = event driven, no polling
};

const CAL_STORES = [
  "When each meeting started and ended and how long it was",
  "How many people were invited, and their e-mail domains (not names or addresses)",
  "Whether it was internal or with an outside company, and the client it was tagged to",
];

export const CONNECTORS: Record<ConnectorId, ConnectorDef> = {
  google_calendar: {
    id: "google_calendar",
    label: "Google Calendar",
    description: "Counts your meetings (when, how long, how many people, which companies) so client time shows on your page. Read-only.",
    scope: "person",
    env: ["GOOGLE_CAL_CLIENT_ID", "GOOGLE_CAL_CLIENT_SECRET"],
    scopes: ["https://www.googleapis.com/auth/calendar.events.readonly", "openid", "email"],
    stores: CAL_STORES,
    neverStores: ["Meeting titles and descriptions (unless your org opts in)", "Attendee names and e-mail addresses", "Meeting notes, recordings, transcripts or chat", "Anything on your calendar other than the above"],
    capabilities: ["read events", "resume from a sync token", "client tag per account"],
    oauth: {
      authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
      tokenUrl: "https://oauth2.googleapis.com/token",
      revokeUrl: "https://oauth2.googleapis.com/revoke",
      scopes: ["openid", "email", "https://www.googleapis.com/auth/calendar.events.readonly"],
      pkce: true,
      clientIdEnv: "GOOGLE_CAL_CLIENT_ID",
      clientSecretEnv: "GOOGLE_CAL_CLIENT_SECRET",
      tokenAuth: "body",
      extraAuthorizeParams: { access_type: "offline", prompt: "consent", include_granted_scopes: "false" },
    },
    syncEveryMinutes: 60,
  },
  microsoft_calendar: {
    id: "microsoft_calendar",
    label: "Outlook / Teams calendar",
    description: "Counts your Outlook and Teams meetings the same way as Google Calendar. Read-only.",
    scope: "person",
    env: ["MS_CLIENT_ID", "MS_CLIENT_SECRET", "MS_TENANT"],
    scopes: ["Calendars.Read", "User.Read", "offline_access"],
    stores: CAL_STORES,
    neverStores: ["Meeting subjects and bodies (unless your org opts in)", "Attendee names and e-mail addresses", "Teams chat messages, recordings or transcripts"],
    capabilities: ["read events", "resume from a delta link", "client tag per account"],
    oauth: {
      authorizeUrl: "https://login.microsoftonline.com/{tenant}/oauth2/v2.0/authorize",
      tokenUrl: "https://login.microsoftonline.com/{tenant}/oauth2/v2.0/token",
      scopes: ["offline_access", "User.Read", "Calendars.Read"],
      pkce: true,
      clientIdEnv: "MS_CLIENT_ID",
      clientSecretEnv: "MS_CLIENT_SECRET",
      tokenAuth: "body",
      extraAuthorizeParams: { response_mode: "query" },
    },
    syncEveryMinutes: 60,
  },
  slack: {
    id: "slack",
    label: "Slack",
    description: "Send kudos with /kudos or an emoji reaction, and share confirmed highlights in a channel. Activity counts are off unless an admin turns them on.",
    scope: "org",
    env: ["SLACK_CLIENT_ID", "SLACK_CLIENT_SECRET", "SLACK_SIGNING_SECRET"],
    scopes: ["commands", "chat:write", "reactions:read", "users:read", "users:read.email"],
    stores: ["Kudos people send from Slack (the same as kudos sent in DigiOrbit)", "Only if an admin turns it on: how many messages each person posted per day, with no text and no channel names"],
    neverStores: ["Message text from channels, threads or direct messages", "Channel names and member lists", "Files shared in Slack"],
    capabilities: ["/kudos command", "emoji-reaction kudos", "post highlights to a channel", "signed requests only", "optional message counts"],
    oauth: {
      authorizeUrl: "https://slack.com/oauth/v2/authorize",
      tokenUrl: "https://slack.com/api/oauth.v2.access",
      scopes: ["commands", "chat:write", "reactions:read", "users:read", "users:read.email"],
      scopeSeparator: ",",
      pkce: false,
      clientIdEnv: "SLACK_CLIENT_ID",
      clientSecretEnv: "SLACK_CLIENT_SECRET",
      tokenAuth: "body",
      revokeUrl: "https://slack.com/api/auth.revoke",
    },
    syncEveryMinutes: 360,
  },
  figma: {
    id: "figma",
    label: "Figma",
    description: "Counts design versions saved, comment threads resolved (credited to the person who wrote the comment) and handoffs, with links to the files. No file content is read.",
    scope: "org",
    env: ["FIGMA_CLIENT_ID", "FIGMA_CLIENT_SECRET"],
    scopes: ["current_user:read", "projects:read", "file_metadata:read", "file_versions:read", "file_comments:read", "file_dev_resources:read"],
    stores: ["How many versions were saved, comment threads resolved (credited to whoever wrote the comment, because Figma does not say who resolved it) and handoffs made per person per day", "A link to each file"],
    neverStores: ["File content, frames or layers", "Comment text", "Version names and descriptions", "File names"],
    capabilities: ["versions saved", "comment threads resolved", "handoffs", "admin picks the projects"],
    oauth: {
      authorizeUrl: "https://www.figma.com/oauth",
      tokenUrl: "https://api.figma.com/v1/oauth/token",
      scopes: ["current_user:read", "projects:read", "file_metadata:read", "file_versions:read", "file_comments:read", "file_dev_resources:read"],
      scopeSeparator: ",",
      pkce: false,
      clientIdEnv: "FIGMA_CLIENT_ID",
      clientSecretEnv: "FIGMA_CLIENT_SECRET",
      tokenAuth: "basic",
    },
    syncEveryMinutes: 360,
  },
};

export const CONNECTOR_IDS = Object.keys(CONNECTORS) as ConnectorId[];
export const connectorDef = (id: string): ConnectorDef | null => (Object.prototype.hasOwnProperty.call(CONNECTORS, id) ? CONNECTORS[id as ConnectorId] : null);
export const missingEnv = (def: ConnectorDef, env: NodeJS.ProcessEnv = process.env): string[] => def.env.filter((k) => !env[k]?.trim());
export const isConfigured = (def: ConnectorDef, env: NodeJS.ProcessEnv = process.env) => missingEnv(def, env).length === 0;

// Microsoft endpoints carry the tenant; the other connectors have fixed URLs.
export const oauthUrl = (url: string, env: NodeJS.ProcessEnv = process.env) => url.replace("{tenant}", encodeURIComponent(env.MS_TENANT?.trim() || "common"));

export type CollectSummaryItem = { source: string; provider: string; connected: boolean; configured: boolean; stores: string[]; neverStores: string[] };

// For the "What we collect" page (modules/privacy): same shape as its own sources, plus whether the connector is set up.
// `connectedProviders` = connector ids that have an account in the org (connectedConnectors() in accounts.ts).
export function collectSummary(connectedProviders: Iterable<string> = []): CollectSummaryItem[] {
  const on = new Set(connectedProviders);
  return CONNECTOR_IDS.map((id) => {
    const d = CONNECTORS[id];
    return { source: `${d.label} (${d.scope === "person" ? "your own account" : "org connection"})`, provider: d.id, connected: on.has(d.id), configured: isConfigured(d), stores: d.stores, neverStores: d.neverStores };
  });
}
