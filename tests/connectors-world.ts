import { createHmac } from "node:crypto";
import { world, NOW, DAY, type Who } from "./kudos-world";

// Test helpers for the connector tests (not a test file itself): the kudos org, connector env vars, an injected fetch with
// recorded fixtures, and direct route calls with any headers.
export { NOW, DAY };
export type { Who };

export const ENV = {
  GOOGLE_CAL_CLIENT_ID: "gid", GOOGLE_CAL_CLIENT_SECRET: "gsecret",
  MS_CLIENT_ID: "mid", MS_CLIENT_SECRET: "msecret", MS_TENANT: "tenant-1",
  SLACK_CLIENT_ID: "sid", SLACK_CLIENT_SECRET: "ssecret", SLACK_SIGNING_SECRET: "slack-signing-secret",
  FIGMA_CLIENT_ID: "fid", FIGMA_CLIENT_SECRET: "fsecret",
} as const;

export const setEnv = () => Object.assign(process.env, ENV);
export const clearEnv = () => {
  for (const k of Object.keys(ENV)) delete process.env[k];
};

export type Call = { url: string; method: string; headers: Record<string, string>; body: string };
export type Responder = (c: Call) => unknown | Response | Promise<unknown | Response>;

// A fetch with recorded answers: the first route whose pattern matches the URL answers. JSON answers become 200 responses;
// a Response is passed as is. An unmatched call fails the test loudly.
export function mockFetch(routes: [RegExp | string, Responder][]) {
  const calls: Call[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : (input as Request).url;
    const headers: Record<string, string> = {};
    new Headers(init?.headers as HeadersInit | undefined).forEach((v, k) => (headers[k] = v));
    const c: Call = { url, method: init?.method ?? "GET", headers, body: init?.body ? String(init.body) : "" };
    calls.push(c);
    for (const [pat, r] of routes) {
      if (typeof pat === "string" ? url.startsWith(pat) : pat.test(url)) {
        const out = await r(c);
        return out instanceof Response ? out : new Response(JSON.stringify(out), { status: 200, headers: { "content-type": "application/json" } });
      }
    }
    throw new Error(`unexpected fetch ${c.method} ${url}`);
  }) as typeof fetch;
  return Object.assign(fn, { calls });
}

export const jwt = (claims: Record<string, unknown>) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;

export function slackSigned(body: string, ts = Math.floor(NOW / 1000), secret = ENV.SLACK_SIGNING_SECRET) {
  return { "x-slack-request-timestamp": String(ts), "x-slack-signature": `v0=${createHmac("sha256", secret).update(`v0:${ts}:${body}`).digest("hex")}` };
}

type Handler = (req: Request, ctx?: { params: Promise<Record<string, string>> }) => Promise<Response> | Response;

export async function cworld() {
  const w = await world();
  setEnv();
  const deps = await import("@/modules/connectors/deps");
  const accounts = await import("@/modules/connectors/accounts");
  const sync = await import("@/modules/connectors/sync");
  const sinks = await import("@/modules/connectors/sinks");
  const jobs = await import("@/modules/jobs");
  const withFetch = (fetch: typeof globalThis.fetch, now = NOW) => deps.setConnectorDeps({ fetch, now });

  async function hit(h: Handler, who: Who | null, o: { method?: string; path?: string; headers?: Record<string, string>; body?: unknown; params?: Record<string, string> } = {}) {
    const headers: Record<string, string> = { host: "localhost", ...(who ? { cookie: w.cookie[who] } : {}), ...(o.headers ?? {}) };
    if (who && o.headers?.cookie) headers.cookie = `${w.cookie[who]}; ${o.headers.cookie}`;
    const raw = o.body === undefined ? undefined : typeof o.body === "string" ? o.body : JSON.stringify(o.body);
    if (raw !== undefined && typeof o.body !== "string") headers["content-type"] = "application/json";
    const res = await h(new Request(`http://localhost${o.path ?? "/api/x"}`, { method: o.method ?? "GET", headers, body: raw }), o.params ? { params: Promise.resolve(o.params) } : undefined);
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {}
    return { status: res.status, json, text, headers: res.headers };
  }

  // Connects an account through the real start and callback routes with a fake provider answer.
  async function connect(who: Who, id: string, tokenAnswer: Record<string, unknown>, opts: { start?: string; extraRoutes?: [RegExp | string, Responder][] } = {}) {
    const fx = mockFetch([[/\/token$|oauth\.v2\.access|\/oauth\/token/, () => tokenAnswer], ...(opts.extraRoutes ?? [])]);
    withFetch(fx);
    const start = (await w.route(`connectors/[id]/start`)).GET;
    const cb = (await w.route(`connectors/[id]/callback`)).GET;
    const s = await hit(start, who, { path: `/api/connectors/${id}/start${opts.start ?? ""}`, params: { id }, headers: { accept: "application/json" } });
    if (s.status !== 200) return { start: s, callback: null, fx };
    const cookie = String(s.headers.get("set-cookie")).split(";")[0];
    const state = new URL(s.json.url).searchParams.get("state");
    const c = await hit(cb, who, { path: `/api/connectors/${id}/callback?code=abc&state=${state}`, params: { id }, headers: { cookie } });
    return { start: s, callback: c, fx };
  }

  deps.setConnectorDeps({ now: NOW }); // the clock stands still at the world's "now"; fetch is replaced per test with use()
  return { ...w, hit, use: withFetch, connect, deps, accounts, sync, sinks, jobs };
}

export type CWorld = Awaited<ReturnType<typeof cworld>>;

// An in-memory calendar sink, like the calendar module's: keeps what it is given so tests can look at it.
export function memorySink() {
  const rows = new Map<string, Map<string, any>>();
  const sink = {
    upsertEvents: (a: { accountId: string }, ev: any[]) => {
      const m = rows.get(a.accountId) ?? rows.set(a.accountId, new Map()).get(a.accountId)!;
      for (const e of ev) m.set(e.id, e);
    },
    removeEvents: (a: { accountId: string }, ids: string[]) => ids.forEach((i) => rows.get(a.accountId)?.delete(i)),
    purgeAccount: (a: { accountId: string }) => void rows.delete(a.accountId),
    countEvents: (a: { accountId: string }, from: number, to: number) => [...(rows.get(a.accountId)?.values() ?? [])].filter((e) => e.startMs >= from && e.startMs < to).length,
  };
  return { sink, rows };
}
