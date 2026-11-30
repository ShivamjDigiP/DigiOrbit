import type { Migration } from "@/lib/db/migrations";

// Database migrations owned by the calendar module (meetings, calendar sources). Reserved ids: 800-899. Append-only.
//
// PRIVACY BY SCHEMA (tests/calendar-privacy.test.ts checks it): the meetings table has NO column for an attendee name,
// an attendee e-mail, an organiser, a description or a body. It keeps times, a duration, counts, attendee DOMAINS and a
// client tag. The one text column, `title`, stays NULL unless the org turned on calendar_settings.store_titles.
export const CALENDAR_MIGRATIONS: Migration[] = [
  {
    id: 800,
    name: "calendar_core",
    sql: `
-- One row per org. store_titles is the org's opt-in to keep meeting titles (off by default).
-- internal_domains_json: e-mail domains that count as "internal" (the person's own domain always does).
CREATE TABLE calendar_settings (
  workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  store_titles INTEGER NOT NULL DEFAULT 0,
  internal_domains_json TEXT NOT NULL DEFAULT '[]',
  updated_at INTEGER NOT NULL
);

-- Clients the org does meetings with. domains_json maps attendee domains to the client. project_id links the client to a
-- project (so a meeting shows on that project's data). A small table of our own: there is no clients table elsewhere yet.
CREATE TABLE calendar_clients (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  domains_json TEXT NOT NULL DEFAULT '[]',
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX calendar_clients_name ON calendar_clients(workspace_id, lower(name));

-- A person's own tag patterns, for "tagged mirror" events such as "[Acme] Sprint review". The pattern is matched in
-- memory against the title or the organiser while syncing; neither is stored.
CREATE TABLE calendar_tags (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL REFERENCES calendar_clients(id) ON DELETE CASCADE,
  pattern TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX calendar_tags_pattern ON calendar_tags(person_id, lower(pattern));

-- A calendar a person connected. kind: ics (a secret iCal address), google (OAuth, filled by the connector), mirror (the
-- person's own calendar, keeping ONLY events that match one of their tag patterns). url_enc is sealed with DATA_KEY.
CREATE TABLE calendar_sources (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('ics', 'google', 'mirror')),
  client_id TEXT REFERENCES calendar_clients(id) ON DELETE SET NULL,
  label TEXT NOT NULL,
  url_enc TEXT,
  status TEXT NOT NULL DEFAULT 'new',           -- new | ok | error | not_configured
  cursor TEXT,                                  -- end of the window the last good sync covered (ms, as text)
  last_sync_at INTEGER,
  last_error TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX calendar_sources_person ON calendar_sources(workspace_id, person_id);

-- What was learned about a meeting, and nothing about who was in it. ext_hash is a keyed hash of the event id and the
-- occurrence, so a re-sync updates the same row. client_id is the client the meeting was tagged to (source, tag or domain).
CREATE TABLE meetings (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL REFERENCES calendar_sources(id) ON DELETE CASCADE,
  ext_hash TEXT NOT NULL,
  start_at INTEGER NOT NULL,
  end_at INTEGER NOT NULL,
  duration_min INTEGER NOT NULL,
  all_day INTEGER NOT NULL DEFAULT 0,
  scope TEXT NOT NULL DEFAULT 'internal' CHECK (scope IN ('internal', 'external')),
  attendee_count INTEGER NOT NULL DEFAULT 0,
  attendee_domains_json TEXT NOT NULL DEFAULT '[]',
  client_id TEXT REFERENCES calendar_clients(id) ON DELETE SET NULL,
  via TEXT NOT NULL DEFAULT 'ics',              -- how it was tagged: source | tag | domain | none
  title TEXT,                                   -- NULL unless the org opted in (calendar_settings.store_titles)
  created_at INTEGER NOT NULL,
  UNIQUE (source_id, ext_hash)
);
CREATE INDEX meetings_person ON meetings(workspace_id, person_id, start_at);
CREATE INDEX meetings_client ON meetings(workspace_id, client_id, start_at);
`,
  },
];
