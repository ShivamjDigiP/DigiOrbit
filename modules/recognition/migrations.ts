import type { Migration } from "@/lib/db/migrations";

// Database migrations owned by the recognition (highlights, wins, review queue) module. Reserved ids: 500-599. Append-only: never edit one that has shipped.
export const RECOGNITION_MIGRATIONS: Migration[] = [
  {
    id: 500,
    name: "highlights",
    sql: `
-- AI-spotted highlights. Only status 'confirmed' is readable outside the reviewer and the HR audit view (D11).
CREATE TABLE highlights (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  rule_key TEXT NOT NULL,                       -- off_hours_fix | cross_team_review | review_load | unblocked_someone
  dedupe_key TEXT NOT NULL,                     -- the same event never makes two highlights
  status TEXT NOT NULL DEFAULT 'pending',       -- pending | confirmed | dismissed | snoozed
  evidence_json TEXT NOT NULL DEFAULT '{}',     -- { items: [{ label, url, at }], facts: { ... } }
  draft_text TEXT NOT NULL,
  final_text TEXT,                              -- what the reviewer confirmed (edited or as drafted)
  occurred_at INTEGER NOT NULL,                 -- when the work happened
  reviewer_person_id TEXT REFERENCES people(id) ON DELETE SET NULL,           -- current reviewer (changes on escalation)
  original_reviewer_person_id TEXT REFERENCES people(id) ON DELETE SET NULL,
  reviewed_by_person_id TEXT,
  dismiss_reason TEXT,
  snoozed_until INTEGER,
  clock_start INTEGER NOT NULL,                 -- where the 7 / 14 day escalation clock counts from (moves when snoozed)
  escalation_level INTEGER NOT NULL DEFAULT 0,  -- 0 = original reviewer, 1 = next manager up
  escalated_at INTEGER,
  stale_at INTEGER,                             -- set after 14 days: shows in HR's stale list
  reviewed_at INTEGER,
  ai_run_id TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE (workspace_id, person_id, dedupe_key)
);
CREATE INDEX highlights_person ON highlights(workspace_id, person_id, status);
CREATE INDEX highlights_reviewer ON highlights(workspace_id, reviewer_person_id, status);
CREATE INDEX highlights_open ON highlights(workspace_id, status, clock_start);
`,
  },
  {
    id: 501,
    name: "wins",
    sql: `
-- Self-logged wins. Evidence is required (checked on the server): at least one link or one linked task / pull request.
CREATE TABLE wins (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  evidence_urls_json TEXT NOT NULL DEFAULT '[]',
  evidence_refs_json TEXT NOT NULL DEFAULT '[]',  -- linked tasks and pull requests, checked to exist and be theirs
  occurred_on TEXT NOT NULL,                      -- YYYY-MM-DD
  category TEXT NOT NULL DEFAULT 'other',
  status TEXT NOT NULL DEFAULT 'logged',          -- logged | acknowledged | question
  feed_opt_in INTEGER NOT NULL DEFAULT 0,         -- goes to the org feed only once acknowledged AND opted in
  acknowledged_by_person_id TEXT,
  acknowledged_at INTEGER,
  question_text TEXT,
  question_by_person_id TEXT,
  question_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX wins_person ON wins(workspace_id, person_id, occurred_on);
CREATE INDEX wins_status ON wins(workspace_id, status);
`,
  },
  {
    id: 502,
    name: "workload_notes",
    sql: `
-- A repeated off-hours pattern is a PRIVATE note to the person's manager, never a badge and never shown to anyone else.
CREATE TABLE workload_notes (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  manager_person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  rule_key TEXT NOT NULL,
  dedupe_key TEXT NOT NULL,
  summary TEXT NOT NULL,
  evidence_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  seen_at INTEGER,
  UNIQUE (workspace_id, person_id, dedupe_key)
);
CREATE INDEX workload_notes_manager ON workload_notes(workspace_id, manager_person_id);
`,
  },
];
