import type { Migration } from "@/lib/db/migrations";

// Database migrations owned by the ai module. Reserved ids: 700-799. Append-only: never edit one that has shipped.
export const AI_MIGRATIONS: Migration[] = [
  {
    id: 700,
    name: "ai_runs",
    sql: `
-- One row per model call (or per refused / skipped call). Never stores prompts, facts or replies: only a hash of the input.
CREATE TABLE ai_runs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  job TEXT NOT NULL,                 -- highlight_draft | person_summary | kudos_tidy | ...
  provider TEXT NOT NULL,            -- bedrock | dev | none
  model TEXT NOT NULL,
  prompt_key TEXT NOT NULL,
  prompt_version INTEGER NOT NULL,
  input_hash TEXT NOT NULL,
  in_tokens INTEGER NOT NULL DEFAULT 0,
  out_tokens INTEGER NOT NULL DEFAULT 0,
  cost_micro_usd INTEGER NOT NULL DEFAULT 0, -- millionths of a US dollar
  grounded INTEGER NOT NULL DEFAULT 0,       -- 1 = the reply passed the grounding check and was used
  status TEXT NOT NULL,              -- ok | ungrounded | error | capped | no_provider
  ms INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX ai_runs_ws_time ON ai_runs(workspace_id, created_at);
`,
  },
];
