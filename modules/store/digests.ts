import type { DatabaseSync } from "node:sqlite";

// SQL for daily digest settings and the browser push subscriptions that go with them.
// Shapes match DigestRecord / PushSub in lib/push/store.ts.
export type SubRow = { endpoint: string; keys: { p256dh: string; auth: string }; label?: string; createdAt: string };
export type DigestRow = {
  userId: string;
  name: string;
  scheme: "raw" | "bearer";
  enc?: string;
  hour: number;
  tz: string;
  weekdaysOnly: boolean;
  subs: SubRow[];
  lastSent?: string;
  createdAt: string;
};

type Raw = { user_key: string; name: string; scheme: string; enc: string | null; hour: number; tz: string; weekdays_only: number; last_sent: string | null; created_at: string };
type RawSub = { endpoint: string; p256dh: string; auth: string; label: string | null; created_at: string };

function subsOf(d: DatabaseSync, user: string): SubRow[] {
  return (d.prepare("SELECT endpoint, p256dh, auth, label, created_at FROM store_push_subs WHERE user_key = ? ORDER BY pos").all(user) as RawSub[]).map((s) => ({
    endpoint: s.endpoint,
    keys: { p256dh: s.p256dh, auth: s.auth },
    ...(s.label !== null ? { label: s.label } : {}),
    createdAt: s.created_at,
  }));
}

const toRow = (d: DatabaseSync, r: Raw): DigestRow => ({
  userId: r.user_key,
  name: r.name,
  scheme: r.scheme === "bearer" ? "bearer" : "raw",
  ...(r.enc !== null ? { enc: r.enc } : {}),
  hour: r.hour,
  tz: r.tz,
  weekdaysOnly: !!r.weekdays_only,
  subs: subsOf(d, r.user_key),
  ...(r.last_sent !== null ? { lastSent: r.last_sent } : {}),
  createdAt: r.created_at,
});

export function getDigestRow(d: DatabaseSync, userId: string): DigestRow | null {
  const r = d.prepare("SELECT * FROM store_digests WHERE user_key = ?").get(userId) as Raw | undefined;
  return r ? toRow(d, r) : null;
}

export function listDigestRows(d: DatabaseSync): DigestRow[] {
  return (d.prepare("SELECT * FROM store_digests ORDER BY user_key").all() as Raw[]).map((r) => toRow(d, r));
}

// Replaces the record and its subscriptions. Call inside a transaction.
export function putDigestRow(d: DatabaseSync, rec: DigestRow, onlyIfMissing = false) {
  if (onlyIfMissing && d.prepare("SELECT 1 FROM store_digests WHERE user_key = ?").get(rec.userId)) return;
  d.prepare(
    `INSERT INTO store_digests (user_key, name, scheme, enc, hour, tz, weekdays_only, last_sent, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (user_key) DO UPDATE SET name = excluded.name, scheme = excluded.scheme, enc = excluded.enc, hour = excluded.hour, tz = excluded.tz,
       weekdays_only = excluded.weekdays_only, last_sent = excluded.last_sent, created_at = excluded.created_at, updated_at = excluded.updated_at`,
  ).run(rec.userId, rec.name ?? "", rec.scheme, rec.enc ?? null, Number(rec.hour) || 0, rec.tz ?? "UTC", rec.weekdaysOnly ? 1 : 0, rec.lastSent ?? null, rec.createdAt, Date.now());
  d.prepare("DELETE FROM store_push_subs WHERE user_key = ?").run(rec.userId);
  const add = d.prepare("INSERT OR IGNORE INTO store_push_subs (user_key, endpoint, p256dh, auth, label, created_at, pos) VALUES (?, ?, ?, ?, ?, ?, ?)");
  (rec.subs ?? []).forEach((s, i) => {
    if (s?.endpoint && s.keys?.p256dh && s.keys?.auth) add.run(rec.userId, s.endpoint, s.keys.p256dh, s.keys.auth, s.label ?? null, s.createdAt ?? new Date().toISOString(), i);
  });
}

export function deleteDigestRow(d: DatabaseSync, userId: string) {
  d.prepare("DELETE FROM store_push_subs WHERE user_key = ?").run(userId);
  d.prepare("DELETE FROM store_digests WHERE user_key = ?").run(userId);
}
