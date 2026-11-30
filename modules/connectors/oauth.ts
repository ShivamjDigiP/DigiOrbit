import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { appOrigin, isSecure } from "@/lib/auth/config";
import { accountTokens, saveTokens, type AccountRow, type Deps, type Tokens } from "./accounts";
import { oauthUrl, type ConnectorDef } from "./registry";

// The generic OAuth helper every adapter reuses: state cookie, PKCE where the provider supports it, redirect URI built from
// APP_URL, code exchange, token refresh and revoke. Tokens go straight into sealed storage and never to the browser.
export const STATE_COOKIE = "px_conn_oauth";
const STATE_TTL_MS = 10 * 60_000;

// A failure with a message that is safe to show. reconnect = the person must connect again (token revoked or expired).
export class ConnectorError extends Error {
  constructor(message: string, public reconnect = false, public status: 400 | 403 | 404 | 409 | 502 = 400) {
    super(message);
  }
}

export const redirectUriFor = (req: Request, id: string) => `${appOrigin(req)}/api/connectors/${id}/callback`;

// ---- state cookie ------------------------------------------------------------------------------------------------------
const g = globalThis as unknown as { __connOauthKey?: Buffer };
function stateKey(): Buffer {
  const secret = process.env.DATA_KEY?.trim() || process.env.AUTH_SECRET?.trim();
  if (secret) return createHash("sha256").update(`connector-oauth-state:${secret}`).digest();
  return (g.__connOauthKey ??= randomBytes(32)); // development without secrets: valid for this process only
}
const sign = (body: string) => createHmac("sha256", stateKey()).update(body).digest("base64url");

export type StatePayload = {
  state: string; verifier: string | null; connector: string; workspaceId: string; userId: string; personId: string | null; exp: number;
  extra: { clientTag?: string; label?: string; activityCounts?: boolean };
};

export const packState = (p: StatePayload) => {
  const body = Buffer.from(JSON.stringify(p)).toString("base64url");
  return `${body}.${sign(body)}`;
};

export function unpackState(raw: string | null | undefined): StatePayload | null {
  if (!raw) return null;
  const [body, sig] = raw.split(".");
  if (!body || !sig) return null;
  const want = Buffer.from(sign(body));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    return JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as StatePayload;
  } catch {
    return null;
  }
}

export const readCookie = (req: Request, name: string): string | null => {
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
};

export const stateCookie = (req: Request, value: string, maxAgeSec = STATE_TTL_MS / 1000) =>
  `${STATE_COOKIE}=${encodeURIComponent(value)}; Path=/api/connectors; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${isSecure(req) ? "; Secure" : ""}`;

// ---- authorize ---------------------------------------------------------------------------------------------------------
export type StartInput = { workspaceId: string; userId: string; personId: string | null; extra?: StatePayload["extra"]; hd?: string | null; now?: number };

// Builds the provider's sign-in address and the cookie value that proves, when the person comes back, that THIS browser started it.
export function beginOAuth(req: Request, def: ConnectorDef, i: StartInput, env: NodeJS.ProcessEnv = process.env): { url: string; cookie: string } {
  const spec = def.oauth;
  const state = randomBytes(24).toString("base64url");
  const verifier = spec.pkce ? randomBytes(48).toString("base64url") : null;
  const u = new URL(oauthUrl(spec.authorizeUrl, env));
  const scopes = [...spec.scopes];
  u.searchParams.set("client_id", env[spec.clientIdEnv]!);
  u.searchParams.set("redirect_uri", redirectUriFor(req, def.id));
  u.searchParams.set("response_type", "code");
  u.searchParams.set(spec.scopeParam ?? "scope", scopes.join(spec.scopeSeparator ?? " "));
  u.searchParams.set("state", state);
  if (verifier) {
    u.searchParams.set("code_challenge", createHash("sha256").update(verifier).digest("base64url"));
    u.searchParams.set("code_challenge_method", "S256");
  }
  for (const [k, v] of Object.entries(spec.extraAuthorizeParams ?? {})) u.searchParams.set(k, v);
  if (i.hd) u.searchParams.set("hd", i.hd);
  const payload: StatePayload = { state, verifier, connector: def.id, workspaceId: i.workspaceId, userId: i.userId, personId: i.personId, exp: (i.now ?? Date.now()) + STATE_TTL_MS, extra: i.extra ?? {} };
  return { url: u.toString(), cookie: stateCookie(req, packState(payload)) };
}

// Checks the callback against the cookie. Returns the payload, or a plain-language reason the sign-in cannot be trusted.
export function checkCallback(req: Request, def: ConnectorDef, userId: string, workspaceId: string, now = Date.now()): { ok: true; code: string; payload: StatePayload } | { ok: false; error: string } {
  const url = new URL(req.url);
  const err = url.searchParams.get("error");
  if (err) return { ok: false, error: err === "access_denied" ? "You cancelled the connection." : "The provider did not complete the connection." };
  const payload = unpackState(readCookie(req, STATE_COOKIE));
  const state = url.searchParams.get("state");
  const code = url.searchParams.get("code");
  if (!payload || !state || !code) return { ok: false, error: "The connection link is not valid. Start again from the Connections page." };
  const a = Buffer.from(state);
  const b = Buffer.from(payload.state);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, error: "The connection link did not match this browser. Start again." };
  if (payload.exp < now) return { ok: false, error: "The connection link expired. Start again." };
  if (payload.connector !== def.id || payload.userId !== userId || payload.workspaceId !== workspaceId) return { ok: false, error: "This connection was started by someone else. Start again." };
  return { ok: true, code, payload };
}

// ---- tokens ------------------------------------------------------------------------------------------------------------
export type TokenResponse = { tokens: Tokens; raw: Record<string, unknown> };
const TIMEOUT = 15_000;

async function tokenCall(def: ConnectorDef, params: Record<string, string>, deps: Deps, env: NodeJS.ProcessEnv): Promise<TokenResponse> {
  const spec = def.oauth;
  const f = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now();
  const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" };
  const body = new URLSearchParams(params);
  if (spec.tokenAuth === "basic") headers.Authorization = `Basic ${Buffer.from(`${env[spec.clientIdEnv]}:${env[spec.clientSecretEnv]}`).toString("base64")}`;
  else {
    body.set("client_id", env[spec.clientIdEnv]!);
    body.set("client_secret", env[spec.clientSecretEnv]!);
  }
  let res: Response;
  try {
    res = await f(oauthUrl(spec.tokenUrl, env), { method: "POST", headers, body, signal: AbortSignal.timeout(TIMEOUT) });
  } catch {
    throw new ConnectorError(`Could not reach ${def.label}. Try again in a minute.`, false, 502);
  }
  let json: Record<string, unknown> = {};
  try {
    json = (await res.json()) as Record<string, unknown>;
  } catch {
    // handled below
  }
  const failed = !res.ok || json.ok === false || typeof json.error === "string";
  if (failed) {
    const revoked = json.error === "invalid_grant" || json.error === "invalid_refresh_token" || json.error === "token_revoked";
    throw new ConnectorError(revoked ? `${def.label} no longer accepts this connection. Reconnect it.` : `${def.label} did not accept the request.`, revoked || res.status === 400 || res.status === 401, 502);
  }
  const access = (json.access_token as string | undefined) ?? "";
  if (!access) throw new ConnectorError(`${def.label} returned no access token.`, false, 502);
  const expiresIn = Number(json.expires_in);
  return { tokens: { access, refresh: (json.refresh_token as string | undefined) || undefined, expiresAt: Number.isFinite(expiresIn) && expiresIn > 0 ? now + expiresIn * 1000 : undefined }, raw: json };
}

export const exchangeCode = (def: ConnectorDef, code: string, redirectUri: string, verifier: string | null, deps: Deps = {}, env: NodeJS.ProcessEnv = process.env) =>
  tokenCall(def, { grant_type: "authorization_code", code, redirect_uri: redirectUri, ...(verifier ? { code_verifier: verifier } : {}) }, deps, env);

export const refreshTokens = (def: ConnectorDef, refresh: string, deps: Deps = {}, env: NodeJS.ProcessEnv = process.env) =>
  tokenCall(def, { grant_type: "refresh_token", refresh_token: refresh }, deps, env);

const SKEW_MS = 120_000;

// A usable access token for the account. Refreshes (and stores the new tokens) when it is about to expire.
// A provider that never expires its tokens (Slack bot, Figma without expiry) is returned as is.
export async function freshAccessToken(a: AccountRow, def: ConnectorDef, deps: Deps = {}, env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const t = accountTokens(a);
  if (!t) throw new ConnectorError("The saved connection could not be read. Reconnect it.", true);
  const now = deps.now ?? Date.now();
  if (!t.expiresAt || t.expiresAt - SKEW_MS > now) return t.access;
  if (!t.refresh) throw new ConnectorError(`The ${def.label} connection expired. Reconnect it.`, true);
  const r = await refreshTokens(def, t.refresh, deps, env);
  const next: Tokens = { access: r.tokens.access, refresh: r.tokens.refresh ?? t.refresh, expiresAt: r.tokens.expiresAt };
  saveTokens(a.id, next, now);
  return next.access;
}

// Tells the provider to stop honouring the token. Best effort: returns whether the provider confirmed it.
export async function revokeAtProvider(a: AccountRow, def: ConnectorDef, deps: Deps = {}): Promise<boolean> {
  const url = def.oauth.revokeUrl;
  const t = accountTokens(a);
  if (!url || !t) return false;
  const f = deps.fetch ?? fetch;
  try {
    const res =
      def.id === "slack"
        ? await f(url, { method: "POST", headers: { Authorization: `Bearer ${t.access}` }, signal: AbortSignal.timeout(TIMEOUT) })
        : await f(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: t.refresh ?? t.access }), signal: AbortSignal.timeout(TIMEOUT) });
    return res.ok;
  } catch {
    return false;
  }
}

// The domain part of an address, lower case. The address itself is never kept.
export const domainOf = (email: string | null | undefined): string | null => {
  const m = /@([^@\s]+)$/.exec((email ?? "").trim().toLowerCase());
  return m ? m[1] : null;
};

// The payload of an ID token received straight from the provider's token endpoint over TLS (OpenID Connect allows skipping the
// signature check in that case). Used only to read the account id and domain.
export function idTokenClaims(idToken: unknown): Record<string, unknown> {
  if (typeof idToken !== "string") return {};
  try {
    return JSON.parse(Buffer.from(idToken.split(".")[1] ?? "", "base64url").toString("utf8")) as Record<string, unknown>;
  } catch {
    return {};
  }
}
