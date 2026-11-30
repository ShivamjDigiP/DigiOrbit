import type { DatabaseSync } from "node:sqlite";

// SQL for chat sessions. The shape matches ChatSession in lib/chats.ts.
export type ChatRow = {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  bubbles: any[]; // eslint-disable-line @typescript-eslint/no-explicit-any -- same loose shape as ChatSession
  history: unknown[];
  outcomes: Record<string, unknown>;
};

type Raw = { id: string; title: string; created_at: string; updated_at: string; bubbles_json: string; history_json: string; outcomes_json: string };

const toChat = (r: Raw): ChatRow => ({
  id: r.id,
  title: r.title,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  bubbles: JSON.parse(r.bubbles_json),
  history: JSON.parse(r.history_json),
  outcomes: JSON.parse(r.outcomes_json),
});

export function getChatRow(d: DatabaseSync, user: string, id: string): ChatRow | null {
  const r = d.prepare("SELECT * FROM store_chats WHERE user_key = ? AND id = ?").get(user, id) as Raw | undefined;
  return r ? toChat(r) : null;
}

// Newest first.
export function listChatRows(d: DatabaseSync, user: string): ChatRow[] {
  return (d.prepare("SELECT * FROM store_chats WHERE user_key = ? ORDER BY updated_at DESC, id").all(user) as Raw[]).map(toChat);
}

export function putChatRow(d: DatabaseSync, user: string, c: ChatRow, onlyIfMissing = false) {
  d.prepare(
    `INSERT INTO store_chats (user_key, id, title, created_at, updated_at, bubbles_json, history_json, outcomes_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (user_key, id) DO ${onlyIfMissing ? "NOTHING" : `UPDATE SET title = excluded.title, created_at = excluded.created_at,
       updated_at = excluded.updated_at, bubbles_json = excluded.bubbles_json, history_json = excluded.history_json, outcomes_json = excluded.outcomes_json`}`,
  ).run(user, c.id, c.title, c.createdAt, c.updatedAt, JSON.stringify(c.bubbles ?? []), JSON.stringify(c.history ?? []), JSON.stringify(c.outcomes ?? {}));
}

export function deleteChatRow(d: DatabaseSync, user: string, id: string) {
  d.prepare("DELETE FROM store_chats WHERE user_key = ? AND id = ?").run(user, id);
}

// Keeps only the newest `max` sessions of one person.
export function capChats(d: DatabaseSync, user: string, max: number) {
  d.prepare(
    `DELETE FROM store_chats WHERE user_key = ? AND id NOT IN
       (SELECT id FROM store_chats WHERE user_key = ? ORDER BY updated_at DESC, id LIMIT ?)`,
  ).run(user, user, max);
}
