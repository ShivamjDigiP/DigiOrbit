import { appOrigin } from "@/lib/auth/config";
import { audit } from "@/modules/audit";
import { canManageOrg, type AccessCtx } from "@/modules/identity/access";
import { ADAPTERS } from "./adapters";
import {
  cleanSettings, connectorHealth, getAccount, listAccounts, purgeAccount, recordUnlink, updateSettings, upsertAccount, viewOf, type AccountRow,
} from "./accounts";
import { connectorDeps } from "./deps";
import { beginOAuth, checkCallback, ConnectorError, exchangeCode, redirectUriFor, revokeAtProvider, stateCookie } from "./oauth";
import { CONNECTORS, CONNECTOR_IDS, connectorDef, isConfigured, missingEnv, type ConnectorDef } from "./registry";
import { enqueueAccountSync, orgDomains } from "./sync";
import type { AccountView, ConnectorId, Health } from "./types";
import type { AdapterDeps } from "./adapters/types";

// What the routes and screens call. Every function takes the caller's login (ctx) and works inside that org only.
export type ConnectorItem = {
  id: ConnectorId; label: string; description: string; scope: "person" | "org"; configured: boolean;
  /** env var NAMES the server still needs; only shown to people who can manage the org, empty for everyone else */
  missingEnv: string[];
  scopes: string[]; stores: string[]; neverStores: string[]; capabilities: string[];
  health: Health;
  /** the caller's own accounts (person connectors) or the org's accounts (org connectors) */
  accounts: AccountView[];
  canConnect: boolean;
  canManage: boolean;
};

const forbidden = (m: string) => new ConnectorError(m, false, 403);
const notFound = () => new ConnectorError("No such connection.", false, 404);

// Org connectors (Slack, Figma) are for admins and leadership; person connectors are for everyone, on their own account.
export const canUse = (ctx: AccessCtx, def: ConnectorDef) => (def.scope === "org" ? canManageOrg(ctx) : !!ctx.personId);

// GET /api/connectors: the registry with health. Admins get the org items too; everyone gets the person items with their own accounts.
export function listForCaller(ctx: AccessCtx, now = Date.now(), env: NodeJS.ProcessEnv = process.env): { items: ConnectorItem[] } {
  const admin = canManageOrg(ctx);
  const items: ConnectorItem[] = [];
  for (const id of CONNECTOR_IDS) {
    const def = CONNECTORS[id];
    if (def.scope === "org" && !admin) continue;
    const accounts = def.scope === "org" ? listAccounts(ctx.workspaceId, { connector: id, personId: null }) : ctx.personId ? listAccounts(ctx.workspaceId, { connector: id, personId: ctx.personId }) : [];
    items.push({
      id, label: def.label, description: def.description, scope: def.scope, configured: isConfigured(def, env), missingEnv: admin ? missingEnv(def, env) : [],
      scopes: def.scopes, stores: def.stores, neverStores: def.neverStores, capabilities: def.capabilities, health: connectorHealth(def, accounts, now, env),
      accounts: accounts.map((a) => viewOf(a, now)), canConnect: canUse(ctx, def) && isConfigured(def, env), canManage: admin,
    });
  }
  return { items };
}

// ---- connecting --------------------------------------------------------------------------------------------------------
export function startConnect(req: Request, ctx: AccessCtx, id: string, opts: { clientTag?: string | null; label?: string | null } = {}): { url: string; cookie: string } {
  const def = connectorDef(id);
  if (!def) throw notFound();
  const deps = connectorDeps();
  if (!isConfigured(def, deps.env)) throw new ConnectorError(`${def.label} is not set up on this server yet. An admin needs to register the app and add its keys.`, false, 409);
  if (def.scope === "org" && !canManageOrg(ctx)) throw forbidden("Only an admin or leadership can connect this for the org.");
  if (def.scope === "person" && !ctx.personId) throw forbidden("Your login is not linked to a person yet, so a calendar cannot be connected.");
  const domains = id === "google_calendar" ? orgDomains(ctx.workspaceId) : [];
  const extra = {
    ...(opts.clientTag?.trim() ? { clientTag: opts.clientTag.trim().slice(0, 60) } : {}),
    ...(opts.label?.trim() ? { label: opts.label.trim().slice(0, 60) } : {}),
  };
  return beginOAuth(req, def, { workspaceId: ctx.workspaceId, userId: ctx.userId, personId: def.scope === "person" ? ctx.personId : null, extra, hd: domains.length === 1 ? domains[0] : null, now: deps.now }, deps.env);
}

export const resultPath = (def: ConnectorDef | null) => (def?.scope === "org" ? "/admin/connectors" : "/connections");

// The provider sends the person back here. Returns where to redirect: ?connected=<id> on success, ?error=<plain words> otherwise.
export async function completeConnect(req: Request, ctx: AccessCtx, id: string): Promise<{ location: string; clearCookie: string }> {
  const def = connectorDef(id);
  const clear = stateCookie(req, "", 0);
  // With APP_URL set the redirect is absolute; without it the redirect is relative, so a forged Host header decides nothing.
  const base = process.env.APP_URL ? appOrigin(req) : "";
  // The page shows fixed wording for these codes (components/connections/logic.ts); no free text travels in the address.
  const fail = (code: string) => ({ location: `${base}${resultPath(def)}?error=${code}`, clearCookie: clear });
  if (!def) return { location: `${base}/connections?error=unknown`, clearCookie: clear };
  const deps = connectorDeps();
  if (!isConfigured(def, deps.env)) return fail("not_configured");
  const chk = checkCallback(req, def, ctx.userId, ctx.workspaceId, deps.now);
  if (!chk.ok) return fail(/cancel/i.test(chk.error) ? "cancelled" : "link");
  if (!canUse(ctx, def)) return fail("no_access");
  try {
    const tr = await exchangeCode(def, chk.code, redirectUriFor(req, id), chk.payload.verifier, { fetch: deps.fetch, now: deps.now }, deps.env);
    const who = await ADAPTERS[def.id].identify(tr, { deps, orgDomains: def.id === "google_calendar" ? orgDomains(ctx.workspaceId) : [], personId: ctx.personId });
    const a = upsertAccount({
      workspaceId: ctx.workspaceId, personId: def.scope === "person" ? ctx.personId : null, connector: def.id, externalId: who.externalId, externalDomain: who.externalDomain,
      label: chk.payload.extra.label ?? who.label ?? null, clientTag: chk.payload.extra.clientTag ?? null, tokens: tr.tokens, scopes: def.scopes.join(" "),
      settings: cleanSettings(who.settings ?? {}), createdBy: ctx.userId, now: deps.now,
    });
    audit(ctx.workspaceId, ctx.userId, "connector.linked", { kind: "connector_account", id: a.id }, { connector: def.id, personId: a.personId, clientTag: a.clientTag }, deps.now);
    enqueueAccountSync(ctx.workspaceId, a.id, { now: deps.now });
    return { location: `${base}${resultPath(def)}?connected=${def.id}`, clearCookie: clear };
  } catch (e) {
    return fail(e instanceof ConnectorError ? (e.status === 403 ? "account" : e.status === 409 ? "taken" : "failed") : "failed");
  }
}

// ---- managing ----------------------------------------------------------------------------------------------------------
// Your own account, or any account if you can manage the org. Another org's id reads as "not found".
function accountFor(ctx: AccessCtx, id: string): AccountRow {
  const a = getAccount(ctx.workspaceId, id);
  if (!a) throw notFound();
  const own = a.personId !== null && a.personId === ctx.personId;
  if (!own && !canManageOrg(ctx)) throw a.personId === null ? forbidden("Only an admin or leadership can change an org connection.") : notFound();
  return a;
}

export async function unlinkAccount(ctx: AccessCtx, id: string, over: Partial<AdapterDeps> = {}): Promise<{ purged: string[]; revoked: boolean }> {
  const a = accountFor(ctx, id);
  const deps = connectorDeps(over);
  const revoked = await revokeAtProvider(a, CONNECTORS[a.connector], { fetch: deps.fetch, now: deps.now }); // best effort; never blocks the unlink
  const { purged } = purgeAccount(a);
  recordUnlink(a, ctx.userId, purged, revoked, deps.now);
  return { purged, revoked };
}

export function patchAccount(ctx: AccessCtx, id: string, body: Record<string, unknown>, now = Date.now()): AccountView {
  const a = accountFor(ctx, id);
  const next = updateSettings(a, { settings: body.settings, label: body.label, clientTag: body.clientTag, status: body.status }, now);
  audit(ctx.workspaceId, ctx.userId, "connector.settings_changed", { kind: "connector_account", id }, { connector: a.connector, keys: Object.keys(cleanSettings(body.settings)), status: next.status }, now);
  return viewOf(next, now);
}

export function queueSync(ctx: AccessCtx, id: string, now = Date.now()): { jobId: string; deduped: boolean } {
  const a = accountFor(ctx, id);
  const def = CONNECTORS[a.connector];
  if (!isConfigured(def)) throw new ConnectorError(`${def.label} is not set up on this server yet.`, false, 409);
  if (a.status === "paused") throw new ConnectorError("This connection is paused. Resume it first.", false, 409);
  const j = enqueueAccountSync(ctx.workspaceId, id, { now });
  return { jobId: j.id, deduped: j.deduped };
}
