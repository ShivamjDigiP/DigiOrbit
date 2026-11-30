// Connector framework: registry, accounts and health, OAuth helper, env-gated adapters (Google Calendar, Outlook/Teams calendar,
// Slack, Figma), sync jobs. See modules/connectors/types.ts for the contracts other modules rely on.
export { CONNECTORS, CONNECTOR_IDS, collectSummary, connectorDef, isConfigured, missingEnv } from "./registry";
export type { CollectSummaryItem, ConnectorDef, OAuthSpec } from "./registry";
export { accountHealth, connectedConnectors, connectorHealth, getAccount, listAccounts, viewOf } from "./accounts";
export { registerPurgeHook, setCalendarSink, calendarSink } from "./sinks";
export { registerConnectorJobs, scheduleConnectorSyncs, enqueueAccountSync, syncAccount, CONNECTOR_SYNC } from "./sync";
export { postToOrgChannel, announceHighlights, verifySlackSignature } from "./adapters/slack";
export { listForCaller, unlinkAccount } from "./service";
export type * from "./types";
