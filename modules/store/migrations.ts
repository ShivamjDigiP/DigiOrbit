import type { Migration } from "@/lib/db/migrations";

// Database migrations owned by the store module. Reserved ids: 300-399. Append-only: never edit one that has shipped.
// user_key = the signed-in ClickUp user id, or "local" in single-user mode (the same split as ns() in lib/auth/context).
export const STORE_MIGRATIONS: Migration[] = [
  {
    id: 300,
    name: "store_tables",
    sql: `
-- Chat sessions (was "chats/<id>" in the KV layer).
CREATE TABLE store_chats (
  user_key TEXT NOT NULL,
  id TEXT NOT NULL,
  title TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  bubbles_json TEXT NOT NULL,
  history_json TEXT NOT NULL,
  outcomes_json TEXT NOT NULL,
  PRIMARY KEY (user_key, id)
);
CREATE INDEX store_chats_user_updated ON store_chats(user_key, updated_at);

-- Proposed actions waiting for approve/reject (was "pending/<id>"). A row is deleted when it is used.
CREATE TABLE store_pending (
  user_key TEXT NOT NULL,
  id TEXT NOT NULL,
  tool TEXT NOT NULL,
  args_json TEXT NOT NULL,
  summary TEXT NOT NULL,
  details TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (user_key, id)
);
CREATE INDEX store_pending_expires ON store_pending(expires_at);

-- Personal assistant action log (was the "audit" list). Separate from the org audit_log table.
CREATE TABLE store_action_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_key TEXT NOT NULL,
  at TEXT NOT NULL,
  event TEXT NOT NULL,
  tool TEXT NOT NULL,
  summary TEXT NOT NULL,
  detail TEXT
);
CREATE INDEX store_action_audit_user ON store_action_audit(user_key, at);

-- Daily digest settings, one per person who turned it on (was "digest/<user id>"). enc = encrypted ClickUp token.
CREATE TABLE store_digests (
  user_key TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  scheme TEXT NOT NULL,
  enc TEXT,
  hour INTEGER NOT NULL,
  tz TEXT NOT NULL,
  weekdays_only INTEGER NOT NULL,
  last_sent TEXT,
  created_at TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Browser push subscriptions, up to a few devices per person.
CREATE TABLE store_push_subs (
  user_key TEXT NOT NULL REFERENCES store_digests(user_key) ON DELETE CASCADE,
  endpoint TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  label TEXT,
  created_at TEXT NOT NULL,
  pos INTEGER NOT NULL,
  PRIMARY KEY (user_key, endpoint)
);
CREATE INDEX store_push_subs_user ON store_push_subs(user_key, pos);

-- Everything else the KV layer held (sessions, profiles, settings, secrets, caches, sync reports).
CREATE TABLE store_kv (
  key TEXT PRIMARY KEY,
  user_key TEXT NOT NULL,
  value_json TEXT NOT NULL,
  expires_at INTEGER,
  updated_at INTEGER NOT NULL
);
CREATE INDEX store_kv_user ON store_kv(user_key);
CREATE INDEX store_kv_expires ON store_kv(expires_at);

-- Capped lists of the KV layer (push/list).
CREATE TABLE store_kv_list (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL,
  user_key TEXT NOT NULL,
  value_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX store_kv_list_key ON store_kv_list(key, id);
CREATE INDEX store_kv_list_user ON store_kv_list(user_key);

-- One-time imports that have finished (so they never run twice).
CREATE TABLE store_imports (
  name TEXT PRIMARY KEY,
  user_key TEXT NOT NULL DEFAULT '*',
  done_at INTEGER NOT NULL,
  detail_json TEXT NOT NULL DEFAULT '{}'
);
`,
  },
];
