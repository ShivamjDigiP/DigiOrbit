import type { Migration } from "@/lib/db/migrations";

// Database migrations owned by the connectors module (connector accounts, cursors, health). Reserved ids: 900-999. Append-only.
// PRIVACY: these tables hold no message text, no meeting titles, no attendee names or e-mails (tests/connectors-privacy.test.ts
// checks the column names). Tokens are stored sealed (lib/integrations/store seal()).
export const CONNECTORS_MIGRATIONS: Migration[] = [
  {
    id: 900,
    name: "connector_accounts",
    sql: `
-- One connected account of a connector: a person's own calendar (person_id set) or an org-level link such as the Slack workspace (person_id NULL).
CREATE TABLE connector_accounts (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  person_id TEXT REFERENCES people(id) ON DELETE CASCADE,
  connector TEXT NOT NULL,                      -- google_calendar | microsoft_calendar | slack | figma
  status TEXT NOT NULL DEFAULT 'active',        -- active | paused | error
  external_id TEXT NOT NULL,                    -- the provider's opaque id for the account (Google sub, Slack team id, ...), never an e-mail
  external_domain TEXT,                         -- the account's e-mail DOMAIN only (company.com)
  label TEXT,                                   -- a label the person picks ("Acme calendar"); defaults to the domain
  client_tag TEXT,                              -- set when this is a client-issued calendar (D14): the client this account belongs to
  tokens_sealed TEXT,                           -- JSON { access, refresh?, expiresAt? } sealed with the data key; never returned to a browser
  scopes TEXT NOT NULL DEFAULT '',
  settings_json TEXT NOT NULL DEFAULT '{}',     -- channel id, switches (activity counts, highlights), Figma project ids, mirror tags
  cursor_json TEXT,                             -- where the next sync resumes (sync token, delta link, last-seen times)
  last_sync_at INTEGER,
  last_ok_at INTEGER,
  last_error TEXT,                              -- plain-language, never provider content
  last_check_json TEXT,                         -- the latest Data check result
  created_by TEXT,                              -- the user who connected it
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX connector_accounts_unique ON connector_accounts(workspace_id, connector, COALESCE(person_id, ''), external_id);
CREATE INDEX connector_accounts_ws ON connector_accounts(workspace_id, connector);
CREATE INDEX connector_accounts_person ON connector_accounts(workspace_id, person_id);
CREATE INDEX connector_accounts_external ON connector_accounts(connector, external_id);
`,
  },
  {
    id: 901,
    name: "connector_seen",
    sql: `
-- Remembers provider event ids already handled (Slack retries events) and announcements already posted, so nothing happens twice.
CREATE TABLE connector_seen (
  workspace_id TEXT NOT NULL,
  connector TEXT NOT NULL,
  key TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, connector, key)
);
CREATE INDEX connector_seen_at ON connector_seen(at);
`,
  },
  {
    id: 902,
    name: "connector_activity",
    sql: `
-- Counts only, per person per UTC day: Slack activity (off by default) and Figma activity. A person is an opaque provider id plus,
-- when known, the matched person. Deleting the account deletes its counts (ON DELETE CASCADE).
CREATE TABLE connector_activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES connector_accounts(id) ON DELETE CASCADE,
  connector TEXT NOT NULL,
  person_id TEXT REFERENCES people(id) ON DELETE SET NULL,
  ext_user_id TEXT NOT NULL DEFAULT '',
  day INTEGER NOT NULL,                         -- start of the UTC day, ms
  kind TEXT NOT NULL,                           -- slack_messages | slack_reactions | figma_versions | figma_comments_resolved | figma_handoffs
  file_ref TEXT NOT NULL DEFAULT '',            -- Figma file key (no file name)
  link TEXT,                                    -- link to the file in Figma
  count INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX connector_activity_unique ON connector_activity(account_id, day, kind, ext_user_id, file_ref);
CREATE INDEX connector_activity_person ON connector_activity(workspace_id, person_id, day);
`,
  },
  {
    id: 903,
    name: "connector_slack_one_org",
    sql: `
-- One Slack workspace belongs to one organisation: events and slash commands arrive with only the Slack team id, so two orgs
-- linking the same team would send everything to whichever linked first.
CREATE UNIQUE INDEX connector_accounts_slack_team ON connector_accounts(external_id) WHERE connector = 'slack' AND person_id IS NULL;
`,
  },
];
