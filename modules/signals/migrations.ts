import type { Migration } from "@/lib/db/migrations";

// Database migrations owned by the signals module. Reserved ids: 100-199. Append-only: never edit one that has shipped.
export const SIGNALS_MIGRATIONS: Migration[] = [
  {
    id: 100,
    name: "pr_reviews",
    sql: `
-- Reviews people submitted on pull requests (GitHub). Linked to the reviewer's identity like commits are.
CREATE TABLE pr_reviews (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  review_id TEXT NOT NULL,
  repo TEXT NOT NULL,
  pr_number INTEGER NOT NULL,
  identity_id TEXT REFERENCES identities(id) ON DELETE SET NULL,
  state TEXT NOT NULL,               -- approved | changes_requested | commented | dismissed
  submitted_at INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, review_id)
);
CREATE INDEX pr_reviews_identity ON pr_reviews(workspace_id, identity_id);
CREATE INDEX pr_reviews_pr ON pr_reviews(workspace_id, repo, pr_number);
`,
  },
  {
    id: 101,
    name: "integrations_reviews_from",
    sql: `
-- The earliest time reviews have been read from, per GitHub integration. NULL = reviews never read (syncs before
-- migration 100), so review facts show "not synced yet" and the next sync reads the full first-sync window again.
ALTER TABLE integrations ADD COLUMN reviews_from INTEGER;
`,
  },
];
