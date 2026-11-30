// Numbered, append-only. Never edit a migration that has shipped: add the next one. SQL stays portable (no SQLite-only
// tricks beyond INTEGER/TEXT) so the same schema can move to Postgres later.
import { SIGNALS_MIGRATIONS } from "@/modules/signals/migrations";
import { IDENTITY_MIGRATIONS } from "@/modules/identity/migrations";
import { STORE_MIGRATIONS } from "@/modules/store/migrations";
import { JOBS_MIGRATIONS } from "@/modules/jobs/migrations";
import { AI_MIGRATIONS } from "@/modules/ai/migrations";
import { RECOGNITION_MIGRATIONS } from "@/modules/recognition/migrations";
import { KUDOS_MIGRATIONS } from "@/modules/kudos/migrations";
import { CALENDAR_MIGRATIONS } from "@/modules/calendar/migrations";
import { CONNECTORS_MIGRATIONS } from "@/modules/connectors/migrations";

export type Migration = { id: number; name: string; sql: string };

// Migrations 1-9 live here. Later ones live next to the module that owns them, each with its own reserved id range,
// and are merged and sorted below (ranges: signals 100-199, identity 200-299, store 300-399, jobs 400-499).
const CORE: Migration[] = [
  {
    id: 1,
    name: "core",
    sql: `
CREATE TABLE workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- One row per connected tool per workspace. secret holds the API token ("enc:..." when encrypted).
CREATE TABLE integrations (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,            -- clickup | github | jira
  label TEXT NOT NULL,
  config_json TEXT NOT NULL DEFAULT '{}',
  secret TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new', -- new | ok | error
  last_sync_at INTEGER,
  last_error TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE (workspace_id, provider, label)
);

-- The developers being measured.
CREATE TABLE people (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  email TEXT,
  level TEXT NOT NULL DEFAULT 'mid', -- junior | mid | senior | lead (set by the CXO)
  start_date INTEGER NOT NULL,
  team TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE INDEX people_ws ON people(workspace_id);

-- The same human in each tool (ClickUp user, GitHub login, Jira account). person_id NULL = not matched to anyone yet.
CREATE TABLE identities (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  external_id TEXT NOT NULL,
  display_name TEXT,
  email TEXT,
  login TEXT,
  person_id TEXT REFERENCES people(id) ON DELETE SET NULL,
  UNIQUE (workspace_id, provider, external_id)
);
CREATE INDEX identities_person ON identities(person_id);

CREATE TABLE tasks (
  id TEXT PRIMARY KEY,               -- workspace:source:external_id:identity (a task with 2 assignees = 2 rows)
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  external_id TEXT NOT NULL,
  identity_id TEXT NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
  project TEXT NOT NULL,
  title TEXT NOT NULL,
  priority TEXT NOT NULL,
  stage TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  done_at INTEGER,
  due_at INTEGER,
  reopened INTEGER,                  -- NULL = this source cannot tell
  url TEXT,
  updated_at INTEGER NOT NULL
);
CREATE INDEX tasks_ws ON tasks(workspace_id, identity_id);
CREATE INDEX tasks_done ON tasks(workspace_id, done_at);

CREATE TABLE commits (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  repo TEXT NOT NULL,
  sha TEXT NOT NULL,
  identity_id TEXT REFERENCES identities(id) ON DELETE SET NULL,
  at INTEGER NOT NULL,
  additions INTEGER NOT NULL,
  deletions INTEGER NOT NULL,
  task_ref TEXT,
  PRIMARY KEY (workspace_id, repo, sha)
);
CREATE INDEX commits_at ON commits(workspace_id, at);

CREATE TABLE pull_requests (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  repo TEXT NOT NULL,
  number INTEGER NOT NULL,
  identity_id TEXT REFERENCES identities(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  opened_at INTEGER NOT NULL,
  first_review_at INTEGER,
  merged_at INTEGER,
  additions INTEGER NOT NULL,
  deletions INTEGER NOT NULL,
  task_ref TEXT,
  PRIMARY KEY (workspace_id, repo, number)
);

CREATE TABLE sync_runs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  integration_id TEXT NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  status TEXT NOT NULL,              -- running | ok | error
  counts_json TEXT,
  error TEXT
);

-- AI summaries cached by a hash of the numbers they were written from: same numbers = no new model call.
CREATE TABLE ai_insights (
  hash TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  person_id TEXT,
  output_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
`,
  },
  {
    id: 2,
    name: "platform_auth_and_projects",
    sql: `
-- Platform accounts. Independent of ClickUp: ClickUp, GitHub and Jira are only data sources a workspace connects.
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,         -- always stored lower-case
  name TEXT NOT NULL,
  password_hash TEXT,                 -- NULL for accounts that only use Google
  google_sub TEXT UNIQUE,
  created_at INTEGER NOT NULL,
  last_login_at INTEGER
);

CREATE TABLE memberships (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  role TEXT NOT NULL,                 -- owner | cxo | manager | developer
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, workspace_id)
);

-- Only a hash of the session token is stored: a copy of the database cannot be used to sign in.
CREATE TABLE sessions (
  id_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);

-- A project is a named group of repositories and task lists, so the CXO sees one project across frontend, backend, ...
CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE (workspace_id, name)
);

CREATE TABLE project_sources (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                 -- repo | tasks (a task list/project name from ClickUp or Jira)
  ref TEXT NOT NULL,                  -- "owner/name" for a repo, the list or project name for tasks
  layer TEXT,                         -- repos only: frontend | backend | mobile | infra | other
  part TEXT,                          -- repos only, free text: admin, user, public, ...
  UNIQUE (project_id, kind, ref)
);
CREATE INDEX project_sources_ws ON project_sources(workspace_id, kind, ref);
`,
  },
  {
    id: 3,
    name: "change_quality_signals",
    sql: `
-- What each change WAS and how it shipped, kept as raw text/numbers so the rules that read them can improve without a re-sync.
-- (additions/deletions stay in the database but are never shown or scored: lines of code do not measure work.)
ALTER TABLE commits ADD COLUMN message TEXT;
ALTER TABLE commits ADD COLUMN files_changed INTEGER;
ALTER TABLE commits ADD COLUMN parents INTEGER;
ALTER TABLE commits ADD COLUMN pr_number INTEGER;

ALTER TABLE pull_requests ADD COLUMN state TEXT;            -- open | merged | closed
ALTER TABLE pull_requests ADD COLUMN base_branch TEXT;
ALTER TABLE pull_requests ADD COLUMN head_branch TEXT;
ALTER TABLE pull_requests ADD COLUMN labels TEXT;           -- comma separated
ALTER TABLE pull_requests ADD COLUMN files_changed INTEGER;
ALTER TABLE pull_requests ADD COLUMN commit_count INTEGER;
ALTER TABLE pull_requests ADD COLUMN review_rounds INTEGER; -- reviews that asked for changes
ALTER TABLE pull_requests ADD COLUMN approvals INTEGER;
ALTER TABLE pull_requests ADD COLUMN reviewed INTEGER;      -- 1 when anyone reviewed it
ALTER TABLE pull_requests ADD COLUMN changelog_items INTEGER;
`,
  },
  {
    id: 4,
    name: "task_status_names",
    sql: `
-- The status as the tool shows it ("in development", "Done"), so the CXO sees the same words as the team.
ALTER TABLE tasks ADD COLUMN status TEXT;
`,
  },
  {
    id: 5,
    name: "task_parent",
    sql: `
-- The parent task of a subtask. The tools count subtasks differently by default (ClickUp's board hides them), so the
-- screens say how many of the numbers are subtasks instead of leaving the difference unexplained.
ALTER TABLE tasks ADD COLUMN parent TEXT;
`,
  },
  {
    id: 6,
    name: "integration_repos",
    sql: `
-- The repositories an integration covered at its last FULL sync. Data from a repository that is no longer covered by any
-- integration (for example after switching from a personal account to an organisation) is removed by the next full sync,
-- so old test data cannot linger in the totals.
CREATE TABLE integration_repos (
  integration_id TEXT NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  repo TEXT NOT NULL,
  PRIMARY KEY (integration_id, repo)
);
`,
  },
  {
    id: 7,
    name: "person_role",
    sql: `
-- What the person does: developer | designer | client_success | manager. It decides what is tracked (developers by tasks and
-- GitHub work, everyone else by tasks). NULL = not set yet. Designation (the level column) is now junior | mid | senior;
-- start_date is the person's first interaction (first task or first commit), kept up to date automatically.
ALTER TABLE people ADD COLUMN role TEXT;
UPDATE people SET level = 'senior' WHERE level = 'lead';
UPDATE people SET role = 'developer' WHERE id IN (SELECT person_id FROM identities WHERE provider = 'github' AND person_id IS NOT NULL);
`,
  },
  {
    id: 8,
    name: "partial_syncs",
    sql: `
-- A sync that hit a page limit or could not read a repository is "partial" (integrations.status and sync_runs.status), and
-- partial_note says why, so the screens can say the counts may be incomplete instead of quietly showing less work.
ALTER TABLE integrations ADD COLUMN partial_note TEXT;
`,
  },
  {
    id: 9,
    name: "org_model",
    sql: `
-- DigiOrbit Stage 1: the org model. A workspace IS the org (the column keeps its old name).
-- E-mail domains whose people join this org automatically as employees when they sign in (comma separated).
ALTER TABLE workspaces ADD COLUMN join_domains TEXT;

-- A login is linked to the PERSON it is (so "my page" exists), and carries ACCESS LEVELS, which are not job roles:
-- employee | manager | hr | leadership | org_admin (comma separated). The old role column stays for compatibility.
ALTER TABLE memberships ADD COLUMN person_id TEXT REFERENCES people(id) ON DELETE SET NULL;
ALTER TABLE memberships ADD COLUMN access TEXT NOT NULL DEFAULT 'employee';
UPDATE memberships SET access = CASE role WHEN 'owner' THEN 'org_admin,leadership' WHEN 'cxo' THEN 'leadership' WHEN 'manager' THEN 'manager' ELSE 'employee' END;
UPDATE memberships SET person_id = (
  SELECT p.id FROM people p JOIN users u ON u.id = memberships.user_id
  WHERE p.workspace_id = memberships.workspace_id AND p.active = 1
    AND (lower(p.email) = u.email OR p.id IN (SELECT i.person_id FROM identities i WHERE i.workspace_id = memberships.workspace_id AND lower(i.email) = u.email))
  ORDER BY p.created_at LIMIT 1);

-- Who reports to whom, with history (valid_to NULL = current). kind: line (direct manager) | lead (team lead) | dotted.
CREATE TABLE reporting_lines (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  manager_person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'line',
  valid_from INTEGER NOT NULL,
  valid_to INTEGER,
  CHECK (person_id <> manager_person_id)
);
CREATE INDEX reporting_lines_manager ON reporting_lines(workspace_id, manager_person_id, valid_to);
CREATE INDEX reporting_lines_person ON reporting_lines(workspace_id, person_id, valid_to);

-- What each kind of job is followed through, as DATA the admin can edit: Developer, TL, Manager, BA, BDE, HR, Designer, ...
-- people.role holds the template key.
CREATE TABLE role_templates (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  label TEXT NOT NULL,
  description TEXT,
  signals TEXT NOT NULL DEFAULT '[]',          -- signal keys shown on the person page, in order (JSON array)
  sections TEXT NOT NULL DEFAULT '[]',         -- person-page sections, in order (JSON array)
  highlight_rules TEXT NOT NULL DEFAULT '[]',  -- recognition patterns that apply (JSON array)
  builtin INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  UNIQUE (workspace_id, key)
);

-- Invitations replace open sign-up: only a hash of the token is stored.
CREATE TABLE invites (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  access TEXT NOT NULL DEFAULT 'employee',
  person_id TEXT REFERENCES people(id) ON DELETE SET NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  accepted_at INTEGER
);
CREATE INDEX invites_email ON invites(workspace_id, email);

-- Who did what: admin changes, access changes, approvals, recognition decisions, page views.
CREATE TABLE audit_log (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  actor_user_id TEXT,
  action TEXT NOT NULL,
  subject_kind TEXT,
  subject_id TEXT,
  detail_json TEXT,
  at INTEGER NOT NULL
);
CREATE INDEX audit_log_ws_at ON audit_log(workspace_id, at);

-- Background jobs (syncs, digests, highlight detection), run by the in-process worker.
CREATE TABLE jobs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  dedupe_key TEXT,
  status TEXT NOT NULL DEFAULT 'queued',        -- queued | running | done | failed
  run_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  lease_until INTEGER,
  last_error TEXT,
  result_json TEXT,
  created_at INTEGER NOT NULL,
  finished_at INTEGER
);
CREATE INDEX jobs_due ON jobs(status, run_at);
CREATE UNIQUE INDEX jobs_dedupe ON jobs(dedupe_key) WHERE dedupe_key IS NOT NULL AND status IN ('queued', 'running');
`,
  },
];

export const MIGRATIONS: Migration[] = [...CORE, ...SIGNALS_MIGRATIONS, ...IDENTITY_MIGRATIONS, ...STORE_MIGRATIONS, ...JOBS_MIGRATIONS, ...AI_MIGRATIONS, ...RECOGNITION_MIGRATIONS, ...KUDOS_MIGRATIONS, ...CALENDAR_MIGRATIONS, ...CONNECTORS_MIGRATIONS].sort((a, b) => a.id - b.id);

