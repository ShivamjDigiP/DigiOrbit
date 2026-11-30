import { createHmac, randomUUID } from "node:crypto";
import { db, tx } from "@/lib/db";
import { open as openSecret, seal } from "@/lib/integrations/store";
import { audit } from "@/modules/audit";
import type { AccessCtx } from "@/modules/identity/access";
import { assertCanViewPerson, visiblePersonIds } from "@/modules/identity/policy";
import { checkCalendarUrl } from "./net";

// Calendar data access. What is kept about a meeting: when, how long, counts, attendee DOMAINS, the client tag. Never an
// attendee name or e-mail, never a body; a title only when the org opted in (calendar_settings.store_titles).

export class CalendarError extends Error {
  constructor(message: string, public status: 400 | 403 | 404 = 400) {
    super(message);
  }
}

export const SOURCE_KINDS = ["ics", "google", "mirror"] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];
export type SourceStatus = "new" | "ok" | "error" | "not_configured";

const now0 = () => Date.now();
const domainRe = /^(?=.{3,120}$)([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;
export const cleanDomain = (raw: string): string | null => {
  const d = String(raw ?? "").trim().toLowerCase().replace(/^@/, "");
  return domainRe.test(d) ? d : null;
};
export const domainOfEmail = (email: string | null | undefined): string | null => {
  const at = (email ?? "").lastIndexOf("@");
  return at > 0 ? cleanDomain(email!.slice(at + 1)) : null;
};

// ---- org settings ---------------------------------------------------------------------------------------------------
export type CalendarSettings = { storeTitles: boolean; internalDomains: string[] };

export function getSettings(workspaceId: string): CalendarSettings {
  const r = db().prepare("SELECT store_titles, internal_domains_json FROM calendar_settings WHERE workspace_id = ?").get(workspaceId) as { store_titles: number; internal_domains_json: string } | undefined;
  let internal: string[] = [];
  try {
    internal = r ? JSON.parse(r.internal_domains_json) : [];
  } catch {
    internal = [];
  }
  const env = (process.env.DIGIORBIT_INTERNAL_DOMAINS ?? "").split(",").map(cleanDomain).filter((d): d is string => !!d);
  return { storeTitles: !!r?.store_titles, internalDomains: [...new Set([...internal, ...env])] };
}

export function updateSettings(workspaceId: string, actorUserId: string | null, patch: { storeTitles?: boolean; internalDomains?: string[] }, now = now0()): CalendarSettings {
  const cur = getSettings(workspaceId);
  const stored = (db().prepare("SELECT internal_domains_json FROM calendar_settings WHERE workspace_id = ?").get(workspaceId) as { internal_domains_json: string } | undefined)?.internal_domains_json;
  const domains = patch.internalDomains ? [...new Set(patch.internalDomains.map(cleanDomain).filter((d): d is string => !!d))] : stored ? (JSON.parse(stored) as string[]) : [];
  const titles = patch.storeTitles ?? cur.storeTitles;
  tx(() => {
    db()
      .prepare("INSERT INTO calendar_settings (workspace_id, store_titles, internal_domains_json, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(workspace_id) DO UPDATE SET store_titles = excluded.store_titles, internal_domains_json = excluded.internal_domains_json, updated_at = excluded.updated_at")
      .run(workspaceId, titles ? 1 : 0, JSON.stringify(domains), now);
    if (!titles) db().prepare("UPDATE meetings SET title = NULL WHERE workspace_id = ?").run(workspaceId); // turning it off forgets what was kept
    if (titles !== cur.storeTitles) audit(workspaceId, actorUserId, titles ? "calendar.titles.on" : "calendar.titles.off", null, { storeTitles: titles }, now);
  });
  return getSettings(workspaceId);
}

// ---- clients and tag patterns ---------------------------------------------------------------------------------------
export type CalendarClient = { id: string; name: string; domains: string[]; projectId: string | null };
type ClientRow = { id: string; name: string; domains_json: string; project_id: string | null };
const clientOf = (r: ClientRow): CalendarClient => ({ id: r.id, name: r.name, domains: JSON.parse(r.domains_json || "[]"), projectId: r.project_id });

export const listClients = (workspaceId: string): CalendarClient[] =>
  (db().prepare("SELECT id, name, domains_json, project_id FROM calendar_clients WHERE workspace_id = ? ORDER BY name COLLATE NOCASE").all(workspaceId) as ClientRow[]).map(clientOf);

export const getClient = (workspaceId: string, id: string): CalendarClient | null => {
  const r = db().prepare("SELECT id, name, domains_json, project_id FROM calendar_clients WHERE id = ? AND workspace_id = ?").get(id, workspaceId) as ClientRow | undefined;
  return r ? clientOf(r) : null;
};

function checkedProject(workspaceId: string, projectId: string | null | undefined): string | null {
  if (!projectId) return null;
  if (!db().prepare("SELECT 1 FROM projects WHERE id = ? AND workspace_id = ?").get(projectId, workspaceId)) throw new CalendarError("That project was not found.", 404);
  return projectId;
}

function checkedDomains(list: string[] | undefined): string[] {
  const out: string[] = [];
  for (const raw of list ?? []) {
    const d = cleanDomain(raw);
    if (!d) throw new CalendarError(`"${String(raw).slice(0, 60)}" is not a valid domain (for example acme.com).`);
    if (!out.includes(d)) out.push(d);
  }
  return out.slice(0, 20);
}

export function saveClient(workspaceId: string, actorUserId: string | null, input: { name: string; domains?: string[]; projectId?: string | null }, id?: string, now = now0()): CalendarClient {
  const name = String(input.name ?? "").trim();
  if (!name || name.length > 80) throw new CalendarError("Give the client a name of up to 80 characters.");
  const domains = checkedDomains(input.domains);
  const projectId = checkedProject(workspaceId, input.projectId);
  const clash = db().prepare("SELECT id FROM calendar_clients WHERE workspace_id = ? AND lower(name) = lower(?)").get(workspaceId, name) as { id: string } | undefined;
  if (clash && clash.id !== id) throw new CalendarError(`A client called "${name}" already exists.`);
  if (id) {
    if (!getClient(workspaceId, id)) throw new CalendarError("Client not found.", 404);
    db().prepare("UPDATE calendar_clients SET name = ?, domains_json = ?, project_id = ? WHERE id = ? AND workspace_id = ?").run(name, JSON.stringify(domains), projectId, id, workspaceId);
  } else {
    id = randomUUID();
    db().prepare("INSERT INTO calendar_clients (id, workspace_id, name, domains_json, project_id, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(id, workspaceId, name, JSON.stringify(domains), projectId, now);
  }
  audit(workspaceId, actorUserId, "calendar.client.save", { kind: "calendar_client", id }, { name, domains: domains.length, projectId }, now);
  return getClient(workspaceId, id)!;
}

export function deleteClient(workspaceId: string, actorUserId: string | null, id: string, now = now0()): boolean {
  const ok = Number(db().prepare("DELETE FROM calendar_clients WHERE id = ? AND workspace_id = ?").run(id, workspaceId).changes) > 0;
  if (ok) audit(workspaceId, actorUserId, "calendar.client.delete", { kind: "calendar_client", id }, null, now);
  return ok;
}

export type CalendarTag = { id: string; clientId: string; clientName: string; pattern: string };
export const listTags = (workspaceId: string, personId: string): CalendarTag[] =>
  (db().prepare("SELECT t.id, t.client_id, c.name, t.pattern FROM calendar_tags t JOIN calendar_clients c ON c.id = t.client_id WHERE t.workspace_id = ? AND t.person_id = ? ORDER BY c.name COLLATE NOCASE, t.pattern").all(workspaceId, personId) as { id: string; client_id: string; name: string; pattern: string }[]).map((r) => ({ id: r.id, clientId: r.client_id, clientName: r.name, pattern: r.pattern }));

export function addTag(workspaceId: string, personId: string, input: { clientId: string; pattern: string }, now = now0()): CalendarTag {
  const pattern = String(input.pattern ?? "").trim();
  if (pattern.length < 2 || pattern.length > 60) throw new CalendarError("A tag is 2 to 60 characters, for example [Acme].");
  if (!getClient(workspaceId, input.clientId)) throw new CalendarError("Client not found.", 404);
  const id = randomUUID();
  const res = db().prepare("INSERT OR IGNORE INTO calendar_tags (id, workspace_id, person_id, client_id, pattern, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(id, workspaceId, personId, input.clientId, pattern, now);
  if (!Number(res.changes)) throw new CalendarError("You already have that tag.");
  return listTags(workspaceId, personId).find((t) => t.id === id)!;
}

export const deleteTag = (workspaceId: string, personId: string, id: string) => Number(db().prepare("DELETE FROM calendar_tags WHERE id = ? AND workspace_id = ? AND person_id = ?").run(id, workspaceId, personId).changes) > 0;

// ---- sources --------------------------------------------------------------------------------------------------------
export type SourceRow = {
  id: string; workspace_id: string; person_id: string; kind: SourceKind; client_id: string | null; label: string; url_enc: string | null;
  status: SourceStatus; cursor: string | null; last_sync_at: number | null; last_error: string | null; created_at: number;
};

// What the owner sees of their own source. The address is never returned, not even to them: only its host, to recognise it.
export type SourceView = { id: string; kind: SourceKind; label: string; clientId: string | null; clientName: string | null; status: SourceStatus; lastSyncAt: number | null; lastError: string | null; host: string | null; createdAt: number };

export function sourceUrl(row: Pick<SourceRow, "url_enc">): string | null {
  if (!row.url_enc) return null;
  try {
    return openSecret(row.url_enc);
  } catch {
    return null;
  }
}

const hostOf = (row: SourceRow): string | null => {
  const u = sourceUrl(row);
  try {
    return u ? new URL(u).hostname : null;
  } catch {
    return null;
  }
};

function viewOf(row: SourceRow, clients: Map<string, string>): SourceView {
  return { id: row.id, kind: row.kind, label: row.label, clientId: row.client_id, clientName: row.client_id ? clients.get(row.client_id) ?? null : null, status: row.status, lastSyncAt: row.last_sync_at, lastError: row.last_error, host: hostOf(row), createdAt: row.created_at };
}

export const getSourceRow = (workspaceId: string, id: string): SourceRow | null => (db().prepare("SELECT * FROM calendar_sources WHERE id = ? AND workspace_id = ?").get(id, workspaceId) as SourceRow | undefined) ?? null;

// A person sees ONLY their own sources, whatever their access level: a manager does not see their reports' addresses.
export function listOwnSources(ctx: Pick<AccessCtx, "workspaceId" | "personId">): SourceView[] {
  if (!ctx.personId) return [];
  const clients = new Map(listClients(ctx.workspaceId).map((c) => [c.id, c.name]));
  return (db().prepare("SELECT * FROM calendar_sources WHERE workspace_id = ? AND person_id = ? ORDER BY label COLLATE NOCASE, created_at").all(ctx.workspaceId, ctx.personId) as SourceRow[]).map((r) => viewOf(r, clients));
}

export const googleConfigured = () => !!(process.env.GOOGLE_CAL_CLIENT_ID?.trim() && process.env.GOOGLE_CAL_CLIENT_SECRET?.trim());

export type NewSource = { kind: SourceKind; label?: string; url?: string; clientId?: string | null };

export function createSource(ctx: Pick<AccessCtx, "workspaceId" | "personId" | "userId">, input: NewSource, now = now0()): SourceView {
  if (!ctx.personId) throw new CalendarError("Your login is not linked to a person yet, so a calendar cannot be connected.", 403);
  if (!SOURCE_KINDS.includes(input.kind)) throw new CalendarError("Unknown calendar kind.");
  const label = String(input.label ?? "").trim().slice(0, 80);
  let urlEnc: string | null = null;
  const status: SourceStatus = "new";
  if (input.kind === "google") {
    if (!googleConfigured()) throw new CalendarError("Google Calendar is not set up for this organisation yet. An admin has to register the Google app first (Admin, Connectors).");
  } else {
    if (!input.url) throw new CalendarError("Paste the secret iCal address of the calendar.");
    urlEnc = seal(checkCalendarUrl(input.url).href);
  }
  let clientId: string | null = null;
  if (input.clientId) {
    if (!getClient(ctx.workspaceId, input.clientId)) throw new CalendarError("Client not found.", 404);
    clientId = input.clientId;
  }
  if (input.kind === "mirror" && clientId) throw new CalendarError("A mirror calendar is tagged by your tag patterns, not by one client.");
  const id = randomUUID();
  const clientName = clientId ? getClient(ctx.workspaceId, clientId)!.name : null;
  db()
    .prepare("INSERT INTO calendar_sources (id, workspace_id, person_id, kind, client_id, label, url_enc, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(id, ctx.workspaceId, ctx.personId, input.kind, clientId, label || (clientName ? `${clientName} calendar` : input.kind === "mirror" ? "My calendar (client tags)" : "My calendar"), urlEnc, status, now);
  audit(ctx.workspaceId, ctx.userId, "calendar.source.link", { kind: "calendar_source", id }, { kind: input.kind, clientId }, now);
  return listOwnSources(ctx).find((s) => s.id === id)!;
}

// Unlinking: the source row and every meeting it produced are deleted at once, and a sync in flight notices (sync.ts checks
// the row before it writes). Only the owner can do this.
export function deleteSource(ctx: Pick<AccessCtx, "workspaceId" | "personId" | "userId">, id: string, now = now0()): { deleted: boolean; meetingsRemoved: number } {
  const row = getSourceRow(ctx.workspaceId, id);
  if (!row || row.person_id !== ctx.personId) return { deleted: false, meetingsRemoved: 0 }; // someone else's source reads as "not found"
  if (row.cursor?.startsWith("connector:")) throw new CalendarError("This calendar comes from a connected Google or Outlook account. Unlink the account under Connections instead.", 403);
  return tx(() => {
    const removed = Number(db().prepare("DELETE FROM meetings WHERE source_id = ? AND workspace_id = ?").run(id, ctx.workspaceId).changes);
    db().prepare("DELETE FROM calendar_sources WHERE id = ? AND workspace_id = ?").run(id, ctx.workspaceId);
    audit(ctx.workspaceId, ctx.userId, "calendar.source.unlink", { kind: "calendar_source", id }, { kind: row.kind, meetingsRemoved: removed }, now);
    return { deleted: true, meetingsRemoved: removed };
  });
}

// Health for admins and the connectors screens: counts and states only. No addresses and no person names.
export type CalendarHealth = { sources: number; byStatus: Record<string, number>; lastSyncAt: number | null; withErrors: number; googleConfigured: boolean };
export function calendarHealth(workspaceId: string): CalendarHealth {
  const rows = db().prepare("SELECT status, COUNT(*) AS n, MAX(last_sync_at) AS last FROM calendar_sources WHERE workspace_id = ? GROUP BY status").all(workspaceId) as { status: string; n: number; last: number | null }[];
  const byStatus: Record<string, number> = {};
  let last: number | null = null;
  for (const r of rows) {
    byStatus[r.status] = Number(r.n);
    if (r.last !== null && (last === null || r.last > last)) last = r.last;
  }
  return { sources: rows.reduce((a, r) => a + Number(r.n), 0), byStatus, lastSyncAt: last, withErrors: byStatus.error ?? 0, googleConfigured: googleConfigured() };
}

// ---- meetings -------------------------------------------------------------------------------------------------------
export const extHash = (sourceId: string, uid: string, startMs: number) => createHmac("sha256", sourceId).update(`${uid}|${startMs}`).digest("hex").slice(0, 32);

export type MeetingView = {
  id: string;
  personId: string;
  startAt: number;
  endAt: number;
  durationMin: number;
  allDay: boolean;
  scope: "internal" | "external";
  attendeeCount: number;
  attendeeDomains: string[];
  clientId: string | null;
  clientName: string | null;
  via: string;
  title: string | null; // null unless the org opted in
};
type MeetingRow = { id: string; person_id: string; start_at: number; end_at: number; duration_min: number; all_day: number; scope: "internal" | "external"; attendee_count: number; attendee_domains_json: string; client_id: string | null; via: string; title: string | null };

export function meetingViews(workspaceId: string, rows: MeetingRow[]): MeetingView[] {
  const clients = new Map(listClients(workspaceId).map((c) => [c.id, c.name]));
  const titles = getSettings(workspaceId).storeTitles;
  return rows.map((r) => ({
    id: r.id,
    personId: r.person_id,
    startAt: r.start_at,
    endAt: r.end_at,
    durationMin: r.duration_min,
    allDay: !!r.all_day,
    scope: r.scope,
    attendeeCount: r.attendee_count,
    attendeeDomains: JSON.parse(r.attendee_domains_json || "[]"),
    clientId: r.client_id,
    clientName: r.client_id ? clients.get(r.client_id) ?? null : null,
    via: r.via,
    title: titles ? r.title : null,
  }));
}

export type MeetingQuery = { personId?: string; from?: number | null; to?: number | null; limit?: number };

// One person's meetings, oldest first. Who may ask is the same rule as the person page (modules/identity/policy.ts).
export function listMeetings(ctx: AccessCtx, q: MeetingQuery): MeetingView[] {
  const personId = q.personId ?? ctx.personId;
  if (!personId) return [];
  assertCanViewPerson(ctx, personId);
  const rows = db()
    .prepare("SELECT * FROM meetings WHERE workspace_id = ? AND person_id = ? AND start_at >= ? AND start_at <= ? ORDER BY start_at, id LIMIT ?")
    .all(ctx.workspaceId, personId, q.from ?? 0, q.to ?? Number.MAX_SAFE_INTEGER, Math.min(Math.max(q.limit ?? 500, 1), 2000)) as MeetingRow[];
  return meetingViews(ctx.workspaceId, rows);
}

export type ClientMeetingSummary = {
  scope: { clientId: string | null; clientName: string | null; projectId: string | null };
  period: { from: number | null; to: number };
  meetings: number;
  hours: number; // one decimal
  people: { personId: string; name: string; meetings: number; hours: number }[]; // A to Z, plain counts
  recent: MeetingView[]; // newest first, capped; only people this login may see
};

// A client's meetings (or the meetings of the client linked to a project) that THIS login may see. Meetings of people the
// login cannot see are left out of every number, never shown as a hidden total.
export function clientMeetings(ctx: AccessCtx, scope: { clientId?: string; projectId?: string }, period: { from: number | null; to: number }): ClientMeetingSummary {
  const ws = ctx.workspaceId;
  const clients = scope.clientId ? [getClient(ws, scope.clientId)].filter((c): c is CalendarClient => !!c) : listClients(ws).filter((c) => c.projectId && c.projectId === scope.projectId);
  if (scope.clientId && !clients.length) throw new CalendarError("Client not found.", 404);
  if (scope.projectId && !db().prepare("SELECT 1 FROM projects WHERE id = ? AND workspace_id = ?").get(scope.projectId, ws)) throw new CalendarError("Project not found.", 404);
  const out: ClientMeetingSummary = { scope: { clientId: clients.length === 1 ? clients[0].id : null, clientName: clients.length === 1 ? clients[0].name : null, projectId: scope.projectId ?? clients[0]?.projectId ?? null }, period, meetings: 0, hours: 0, people: [], recent: [] };
  if (!clients.length) return out;
  const visible = visiblePersonIds(ctx);
  const marks = clients.map(() => "?").join(",");
  const rows = (db()
    .prepare(`SELECT m.*, p.name AS person_name FROM meetings m JOIN people p ON p.id = m.person_id WHERE m.workspace_id = ? AND m.client_id IN (${marks}) AND m.all_day = 0 AND m.start_at >= ? AND m.start_at <= ? ORDER BY m.start_at DESC, m.id`)
    .all(ws, ...clients.map((c) => c.id), period.from ?? 0, period.to) as (MeetingRow & { person_name: string })[]).filter((r) => visible === "all" || visible.has(r.person_id));
  const per = new Map<string, { name: string; meetings: number; minutes: number }>();
  let minutes = 0;
  for (const r of rows) {
    const p = per.get(r.person_id) ?? { name: r.person_name, meetings: 0, minutes: 0 };
    p.meetings++;
    p.minutes += r.duration_min;
    per.set(r.person_id, p);
    minutes += r.duration_min;
  }
  out.meetings = rows.length;
  out.hours = Math.round(minutes / 6) / 10;
  out.people = [...per].map(([personId, p]) => ({ personId, name: p.name, meetings: p.meetings, hours: Math.round(p.minutes / 6) / 10 })).sort((a, b) => a.name.localeCompare(b.name) || a.personId.localeCompare(b.personId));
  out.recent = meetingViews(ws, rows.slice(0, 25));
  return out;
}
