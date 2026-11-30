import type { Migration } from "@/lib/db/migrations";

// Database migrations owned by the kudos (kudos, nominations, cycles) module. Reserved ids: 600-699. Append-only: never edit one that has shipped.
// 600: kudos. 610: nomination cycles, panel and nominations. 650: stored digests (modules/digests keeps its table in this range too).
export const KUDOS_MIGRATIONS: Migration[] = [
  {
    id: 600,
    name: "kudos",
    sql: `
-- Peer kudos. The limits (5 a week per sender, 2 a week to the same person, no self-kudos) are enforced in modules/kudos/kudos.ts.
-- visibility: org (everyone) | team (the sender's team plus the recipient and their manager) | private (sender, recipient and the recipient's manager).
-- A hidden kudos is removed from every feed; who hid it and why is kept (and audited).
CREATE TABLE kudos (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  from_person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  to_person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  message TEXT NOT NULL,
  evidence_urls_json TEXT NOT NULL DEFAULT '[]',
  value_tag TEXT,
  visibility TEXT NOT NULL DEFAULT 'org' CHECK (visibility IN ('org', 'team', 'private')),
  source TEXT NOT NULL DEFAULT 'app' CHECK (source IN ('app', 'slack', 'teams')),
  created_at INTEGER NOT NULL,
  hidden_by TEXT,
  hidden_reason TEXT,
  hidden_at INTEGER,
  CHECK (from_person_id <> to_person_id)
);
CREATE INDEX kudos_ws_created ON kudos(workspace_id, created_at);
CREATE INDEX kudos_from ON kudos(workspace_id, from_person_id, created_at);
CREATE INDEX kudos_to ON kudos(workspace_id, to_person_id, created_at);
`,
  },
  {
    id: 610,
    name: "nomination_cycles",
    sql: `
-- A nomination cycle: open (nominations arrive) -> closed (panel reviews blind) -> shortlisted (shortlist final, names revealed) -> decided (outcomes announced).
CREATE TABLE cycles (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('spotlight', 'orbit')),   -- monthly Spotlight | quarterly Orbit Award
  title TEXT NOT NULL,
  period_label TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'shortlisted', 'decided')),
  max_per_nominator INTEGER NOT NULL DEFAULT 2,
  opens_at INTEGER NOT NULL,
  closes_at INTEGER,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  closed_at INTEGER,
  shortlisted_at INTEGER,
  decided_at INTEGER
);
CREATE INDEX cycles_ws ON cycles(workspace_id, created_at);

-- Panel members besides HR, leadership and admins (who can always run a cycle).
CREATE TABLE cycle_panel (
  cycle_id TEXT NOT NULL REFERENCES cycles(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL,
  person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  PRIMARY KEY (cycle_id, person_id)
);

-- A nomination. The nominator is kept forever: every nominee has a "Nominated by" entry whatever the outcome.
CREATE TABLE nominations (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  cycle_id TEXT NOT NULL REFERENCES cycles(id) ON DELETE CASCADE,
  nominee_person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  nominator_person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  citation TEXT NOT NULL,
  evidence_json TEXT NOT NULL DEFAULT '[]',
  shortlisted INTEGER NOT NULL DEFAULT 0,
  outcome TEXT CHECK (outcome IN ('selected', 'special_mention', 'not_selected')),
  outcome_note TEXT,
  decided_by TEXT,
  decided_at INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (cycle_id, nominee_person_id, nominator_person_id),
  CHECK (nominee_person_id <> nominator_person_id)
);
CREATE INDEX nominations_cycle ON nominations(cycle_id);
CREATE INDEX nominations_nominee ON nominations(workspace_id, nominee_person_id);
`,
  },
  {
    id: 650,
    name: "stored_digests",
    sql: `
-- The weekly "Your week" (employee) and Monday digest (manager), built by a job and kept for the in-app view.
-- payload_json is the structured digest, text the plain text. One per person, kind and period.
CREATE TABLE digests (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('employee_week', 'manager_monday')),
  period_start INTEGER NOT NULL,
  period_end INTEGER NOT NULL,
  payload_json TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  read_at INTEGER,
  UNIQUE (workspace_id, person_id, kind, period_start)
);
CREATE INDEX digests_person ON digests(workspace_id, person_id, kind, period_start);
`,
  },
];
