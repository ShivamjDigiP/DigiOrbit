import { db, tx } from "@/lib/db";
import { ConnectorError, domainOf } from "../oauth";
import type { Adapter } from "./types";

// Figma (OAuth): versions saved, comment threads resolved (credited to the commenter; Figma does not say who resolved a thread) and handoffs as COUNTS per person per day, with a link to each file. Nothing
// of the file is read: no content, no file names, no version labels or descriptions, no comment text. Written from Figma's REST
// documentation and exercised with recorded fixtures and an injected fetch; no live Figma app was available.
//   "handoff" = a Dev Mode resource (a link) attached to the file's designs. Figma lists these without an author or a time, so
//   the count that appears between two syncs is booked to the day of the sync, with no person.
// Figma can not list every file of an org, so an admin chooses the projects to read (settings.projectIds).
const API = "https://api.figma.com";
const DAY = 86_400_000;
const FILE_CAP = 40;
const BACKFILL_DAYS = 30;

type Cursor = { since?: number; handoffs?: Record<string, number> };
export const fileLink = (key: string) => `https://www.figma.com/design/${encodeURIComponent(key)}`;
const dayStart = (t: number) => t - (((t % DAY) + DAY) % DAY);

class Unauthorized extends Error {}

async function get<T>(f: typeof fetch, token: string, path: string): Promise<T> {
  const res = await f(`${API}${path}`, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
  if (res.status === 401 || res.status === 403) throw new Unauthorized();
  if (res.status === 429) throw new Error("Figma is limiting requests right now. It will try again.");
  if (!res.ok) throw new Error(`Figma answered ${res.status}.`);
  return (await res.json()) as T;
}

type Key = string; // `${day}|${kind}|${user}|${file}`
const bump = (m: Map<Key, number>, day: number, kind: string, user: string, file: string) => m.set(`${day}|${kind}|${user}|${file}`, (m.get(`${day}|${kind}|${user}|${file}`) ?? 0) + 1);

function personFor(ws: string, userId: string): string | null {
  if (!userId) return null;
  const r = db().prepare("SELECT person_id FROM identities WHERE workspace_id = ? AND provider = 'figma' AND external_id = ? AND person_id IS NOT NULL").get(ws, userId) as { person_id: string } | undefined;
  return r?.person_id ?? null;
}

export const figmaAdapter: Adapter = {
  async identify(tr, { deps }) {
    const res = await deps.fetch(`${API}/v1/me`, { headers: { Authorization: `Bearer ${tr.tokens.access}` }, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new ConnectorError("Could not read your Figma account. Try again.", false, 502);
    const me = (await res.json()) as { id?: string; email?: string };
    if (!me.id) throw new ConnectorError("Figma did not say which account this is. Try again.", false, 502);
    return { externalId: me.id, externalDomain: domainOf(me.email) };
  },

  async sync({ account, token, deps }) {
    const cursor = (account.cursor as Cursor | null) ?? {};
    const since = cursor.since ?? deps.now - BACKFILL_DAYS * DAY;
    const from = dayStart(since); // whole days are recounted, so repeating a run never double counts
    const projects = account.settings.projectIds ?? [];
    const notes: string[] = [];
    if (!projects.length) return { cursor: { since: deps.now, handoffs: cursor.handoffs ?? {} }, counts: { files: 0, versions: 0, commentsResolved: 0, handoffs: 0 }, notes: ["No projects are chosen yet. An admin picks which Figma projects to read."] };
    try {
      const files: string[] = [];
      for (const p of projects) {
        const r = await get<{ files?: { key?: string }[] }>(deps.fetch, token, `/v1/projects/${encodeURIComponent(p)}/files`);
        for (const x of r.files ?? []) if (x.key) files.push(x.key);
      }
      const unique = [...new Set(files)].slice(0, FILE_CAP);
      const partial = new Set(files).size > FILE_CAP;
      if (partial) notes.push(`Only the first ${FILE_CAP} files were read this time, so counts may be incomplete.`);

      const counts = new Map<Key, number>();
      const handoffs: Record<string, number> = { ...(cursor.handoffs ?? {}) };
      let newHandoffs = 0;
      for (const key of unique) {
        const v = await get<{ versions?: { created_at?: string; user?: { id?: string } }[] }>(deps.fetch, token, `/v1/files/${encodeURIComponent(key)}/versions`);
        for (const x of v.versions ?? []) {
          const t = Date.parse(x.created_at ?? "");
          if (Number.isFinite(t) && t >= from) bump(counts, dayStart(t), "figma_versions", x.user?.id ?? "", key);
        }
        const c = await get<{ comments?: { resolved_at?: string | null; user?: { id?: string } }[] }>(deps.fetch, token, `/v1/files/${encodeURIComponent(key)}/comments`);
        for (const x of c.comments ?? []) {
          const t = x.resolved_at ? Date.parse(x.resolved_at) : NaN;
          if (Number.isFinite(t) && t >= from) bump(counts, dayStart(t), "figma_comments_resolved", x.user?.id ?? "", key);
        }
        try {
          const dr = await get<{ dev_resources?: unknown[] }>(deps.fetch, token, `/v1/files/${encodeURIComponent(key)}/dev_resources`);
          const total = dr.dev_resources?.length ?? 0;
          const before = handoffs[key];
          if (before !== undefined && total > before) {
            for (let i = 0; i < total - before; i++) bump(counts, dayStart(deps.now), "figma_handoffs", "", key);
            newHandoffs += total - before;
          }
          handoffs[key] = total;
        } catch (e) {
          if (e instanceof Unauthorized) notes.push("Handoffs are not counted: reconnect Figma to allow reading Dev Mode links.");
          else throw e;
        }
      }

      tx(() => {
        const d = db();
        // recount the touched days of the versions and resolved comments for the files read (idempotent); handoff rows are only added to
        const marks = unique.map(() => "?").join(",");
        d.prepare(`DELETE FROM connector_activity WHERE account_id = ? AND day >= ? AND kind IN ('figma_versions','figma_comments_resolved') AND file_ref IN (${marks})`).run(account.id, from, ...unique);
        const ins = d.prepare(
          "INSERT INTO connector_activity (workspace_id, account_id, connector, person_id, ext_user_id, day, kind, file_ref, link, count) VALUES (?, ?, 'figma', ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (account_id, day, kind, ext_user_id, file_ref) DO UPDATE SET count = connector_activity.count + excluded.count, person_id = excluded.person_id",
        );
        for (const [k, n] of counts) {
          const [day, kind, user, file] = k.split("|");
          ins.run(account.workspaceId, account.id, personFor(account.workspaceId, user), user, Number(day), kind, file, fileLink(file), n);
        }
      });
      const tally = (kind: string) => [...counts].filter(([k]) => k.split("|")[1] === kind).reduce((s, [, n]) => s + n, 0);
      return { cursor: { since: deps.now, handoffs }, counts: { files: unique.length, versions: tally("figma_versions"), commentsResolved: tally("figma_comments_resolved"), handoffs: newHandoffs }, notes, partial };
    } catch (e) {
      if (e instanceof Unauthorized) throw new ConnectorError("Figma no longer allows DigiOrbit to read these files. Reconnect it.", true);
      throw e;
    }
  },
};
