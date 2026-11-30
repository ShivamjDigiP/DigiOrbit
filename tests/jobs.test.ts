import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {} }));

const NOW = Date.UTC(2026, 10, 27, 9);
const HOUR = 3_600_000;
const PW = "correct horse battery";

// Fresh in-memory database and fresh modules per test. syncIntegration is replaced so no tool is ever called.
async function fresh(syncImpl?: (ws: string, id: string, o: { full?: boolean }) => Promise<unknown>) {
  vi.resetModules();
  process.env.PLATFORM_DB = ":memory:";
  process.env.KV_BACKEND = "memory";
  delete process.env.AUTH_SECRET;
  delete process.env.DATA_KEY;
  delete process.env.SYNC_EVERY_HOURS;
  delete (globalThis as any).__platformDb;
  delete (globalThis as any).__jobHandlers;
  const calls: { ws: string; id: string; full?: boolean }[] = [];
  vi.doMock("@/lib/integrations/sync", () => ({
    syncIntegration: async (ws: string, id: string, o: { full?: boolean } = {}) => {
      calls.push({ ws, id, full: o.full });
      return syncImpl ? syncImpl(ws, id, o) : { ok: true, counts: { tasks: 3 }, notes: [], partial: [] };
    },
  }));
  const jobs = await import("@/modules/jobs");
  const sync = await import("@/modules/jobs/sync");
  const store = await import("@/lib/integrations/store");
  const { db } = await import("@/lib/db");
  const { listAudit } = await import("@/modules/audit");
  return { jobs, sync, store, db, listAudit, calls };
}

beforeEach(() => vi.restoreAllMocks());
afterEach(async () => {
  vi.doUnmock("@/lib/integrations/sync");
  (await import("@/modules/jobs/worker")).stopWorker();
});

describe("queue", () => {
  it("dedupes a queued or running job by key, per workspace, and allows a new one after it finishes", async () => {
    const { jobs } = await fresh();
    const a = jobs.enqueue("ws1", "x", { n: 1 }, { dedupeKey: "k", now: NOW });
    const b = jobs.enqueue("ws1", "x", { n: 2 }, { dedupeKey: "k", now: NOW });
    expect(b).toMatchObject({ id: a.id, deduped: true, dedupeKey: "k" });
    expect(jobs.enqueue("ws2", "x", {}, { dedupeKey: "k", now: NOW }).deduped).toBe(false); // another org has its own keys
    jobs.claim({ now: NOW });
    expect(jobs.enqueue("ws1", "x", {}, { dedupeKey: "k", now: NOW }).id).toBe(a.id); // still running
    jobs.complete(a.id, { fine: true }, NOW);
    const c = jobs.enqueue("ws1", "x", {}, { dedupeKey: "k", now: NOW });
    expect(c.deduped).toBe(false);
    expect(c.id).not.toBe(a.id);
  });

  it("reads a job only inside its own workspace", async () => {
    const { jobs } = await fresh();
    const a = jobs.enqueue("ws1", "x", {}, { now: NOW });
    expect(jobs.getJob("ws1", a.id)?.status).toBe("queued");
    expect(jobs.getJob("ws2", a.id)).toBeNull();
  });

  it("claims only due jobs, oldest first, with a lease, and never twice", async () => {
    const { jobs } = await fresh();
    const later = jobs.enqueue("ws1", "x", {}, { runAt: NOW + HOUR, now: NOW });
    const first = jobs.enqueue("ws1", "x", {}, { runAt: NOW - 2000, now: NOW });
    const second = jobs.enqueue("ws1", "x", {}, { runAt: NOW - 1000, now: NOW });
    const c = jobs.claim({ now: NOW, leaseMs: 5000 });
    expect(c).toMatchObject({ id: first.id, status: "running", attempts: 1, leaseUntil: NOW + 5000 });
    expect(jobs.claim({ now: NOW })?.id).toBe(second.id);
    expect(jobs.claim({ now: NOW })).toBeNull(); // "later" is not due yet
    expect(jobs.claim({ now: NOW + HOUR })?.id).toBe(later.id);
  });

  it("retries a failure with exponential backoff, then marks it failed", async () => {
    const { jobs } = await fresh();
    const a = jobs.enqueue("ws1", "x", {}, { maxAttempts: 3, now: NOW });
    jobs.claim({ now: NOW });
    expect(jobs.fail(a.id, "boom", NOW)).toBe("queued");
    expect(jobs.getJob("ws1", a.id)).toMatchObject({ status: "queued", runAt: NOW + 30_000, lastError: "boom" });
    jobs.claim({ now: NOW + 30_000 });
    jobs.fail(a.id, "boom", NOW + 30_000);
    expect(jobs.getJob("ws1", a.id)?.runAt).toBe(NOW + 30_000 + 60_000);
    jobs.claim({ now: NOW + HOUR });
    expect(jobs.fail(a.id, "boom again", NOW + HOUR)).toBe("failed");
    expect(jobs.getJob("ws1", a.id)).toMatchObject({ status: "failed", attempts: 3, lastError: "boom again", finishedAt: NOW + HOUR });
    expect(jobs.backoffMs(20)).toBe(HOUR); // capped
  });

  it("recovers jobs whose lease ran out", async () => {
    const { jobs } = await fresh();
    const retry = jobs.enqueue("ws1", "x", {}, { maxAttempts: 2, now: NOW });
    const last = jobs.enqueue("ws1", "y", {}, { maxAttempts: 1, now: NOW });
    jobs.claim({ now: NOW, leaseMs: 1000, id: retry.id });
    jobs.claim({ now: NOW, leaseMs: 1000, id: last.id });
    expect(jobs.recoverExpired(NOW + 500)).toBe(0);
    expect(jobs.recoverExpired(NOW + 2000)).toBe(2);
    expect(jobs.getJob("ws1", retry.id)?.status).toBe("queued");
    expect(jobs.getJob("ws1", last.id)).toMatchObject({ status: "failed", lastError: "The run stopped before finishing." });
  });

  it("runs a job through its handler and audits the outcome", async () => {
    const { jobs, listAudit } = await fresh();
    jobs.registerHandler("echo", async (j) => ({ got: j.payload.v }));
    jobs.registerHandler("bad", async () => {
      throw new Error("nope");
    });
    const ok = jobs.enqueue("ws1", "echo", { v: 7 });
    expect(await jobs.runOne()).toMatchObject({ id: ok.id, status: "done", result: { got: 7 } });
    const bad = jobs.enqueue("ws1", "bad", {}, { maxAttempts: 2 });
    expect(await jobs.runOne()).toMatchObject({ id: bad.id, status: "queued", lastError: "nope" });
    const none = jobs.enqueue("ws1", "unknown", {}, { maxAttempts: 5 });
    expect(await jobs.runOne({ id: none.id })).toMatchObject({ status: "failed", lastError: 'No handler for job kind "unknown".' });
    expect(await jobs.runOne()).toBeNull(); // the retry is not due yet
    const actions = listAudit("ws1").map((a) => `${a.action}:${(a.detail as any).kind}`).sort();
    expect(actions).toEqual(["job.done:echo", "job.failed:unknown", "job.retry:bad"]);
  });

  it("waitForJob runs the job itself when no worker is running", async () => {
    const { jobs } = await fresh();
    jobs.registerHandler("echo", async () => "hi");
    const a = jobs.enqueue("ws1", "echo");
    expect(await jobs.waitForJob("ws1", a.id, 1000)).toMatchObject({ status: "done", result: "hi" });
    const b = jobs.enqueue("ws1", "echo");
    expect((await jobs.waitForJob("ws1", b.id, 50, { workerRunning: true, pollMs: 10 }))?.status).toBe("queued"); // left to the worker
  });
});

describe("sync jobs", () => {
  it("records the sync result, and a failed sync as the job's error", async () => {
    const { jobs, sync } = await fresh(async (_ws, id) => (id === "bad" ? { ok: false, error: "Token rejected" } : { ok: true, counts: { tasks: 1 }, notes: [], partial: [] }));
    const good = sync.enqueueSync("ws1", "good");
    const bad = sync.enqueueSync("ws1", "bad");
    await jobs.runOne();
    await jobs.runOne();
    expect(sync.syncOutcome(jobs.getJob("ws1", good.id))).toEqual({ ok: true, counts: { tasks: 1 }, notes: [], partial: [] });
    expect(sync.syncOutcome(jobs.getJob("ws1", bad.id))).toEqual({ ok: false, error: "Token rejected" }); // one attempt for manual syncs
    expect(sync.syncOutcome(sync.enqueueSync("ws1", "other"))).toMatchObject({ ok: false, pending: true });
  });

  it("schedules syncs for stale integrations only, and not again within the window", async () => {
    const { store, sync, db, jobs } = await fresh();
    store.ensureWorkspace("ws1");
    const stale = store.saveIntegration({ workspaceId: "ws1", provider: "github", label: "Old", config: {}, secret: "t" });
    const freshId = store.saveIntegration({ workspaceId: "ws1", provider: "jira", label: "New", config: {}, secret: "t" });
    const never = store.saveIntegration({ workspaceId: "ws1", provider: "clickup", label: "Never", config: {}, secret: "t" });
    db().prepare("UPDATE integrations SET last_sync_at = ? WHERE id = ?").run(NOW - 7 * HOUR, stale);
    db().prepare("UPDATE integrations SET last_sync_at = ? WHERE id = ?").run(NOW - HOUR, freshId);
    const queued = sync.scheduleDueSyncs(NOW);
    const ids = queued.map((id) => jobs.getJob("ws1", id)!.payload.integrationId).sort();
    expect(ids).toEqual([never, stale].sort());
    expect(jobs.getJob("ws1", queued[0])!.maxAttempts).toBe(3);
    db().prepare("UPDATE jobs SET status = 'failed'").run();
    expect(sync.scheduleDueSyncs(NOW + HOUR)).toEqual([]); // a failing tool is not retried every tick
    expect(sync.scheduleDueSyncs(NOW + 7 * HOUR)).toHaveLength(3); // next window: all three are stale now
    process.env.SYNC_EVERY_HOURS = "0";
    db().prepare("UPDATE jobs SET status = 'done'").run();
    expect(sync.scheduleDueSyncs(NOW + 100 * HOUR)).toEqual([]);
  });

  it("the worker tick runs due jobs one after another and starts only once", async () => {
    const { jobs, sync, calls } = await fresh();
    const worker = await import("@/modules/jobs/worker");
    sync.enqueueSync("ws1", "a");
    sync.enqueueSync("ws1", "b");
    await worker.tick({ busy: false, lastSchedule: Date.now() }, { scheduleEveryMs: HOUR });
    expect(calls.map((c) => c.id)).toEqual(["a", "b"]);
    const busy = { busy: true, lastSchedule: 0 };
    sync.enqueueSync("ws1", "c");
    await worker.tick(busy, { scheduleEveryMs: 0 });
    expect(calls).toHaveLength(2); // a tick never overlaps a running one
    expect(worker.startWorker({ intervalMs: 60_000 })).toBe(true);
    expect(worker.startWorker()).toBe(false);
    expect(worker.workerRunning()).toBe(true);
    worker.stopWorker();
    expect(worker.workerRunning()).toBe(false);
    expect(jobs.getJob("ws1", "missing")).toBeNull();
  });
});

describe("sync routes", () => {
  async function signedIn() {
    const env = await fresh();
    const auth = await import("@/lib/platform/auth");
    const owner = await auth.signUp({ email: "boss@acme.com", name: "Boss", password: PW, workspaceName: "Acme" });
    const other = await auth.signUp({ email: "x@other.com", name: "X", password: PW, workspaceName: "Other" });
    const cookie = (u: { userId: string; workspaceId: string }) => `px_session=${auth.createSession(u.userId, u.workspaceId).token}`;
    const integ = env.store.saveIntegration({ workspaceId: owner.workspaceId, provider: "github", label: "GitHub", config: {}, secret: "ghp_x" });
    return { ...env, owner, other, integ, ownerCookie: cookie(owner), otherCookie: cookie(other) };
  }
  const post = (path: string, cookie: string) => new Request(`http://localhost${path}`, { method: "POST", headers: { cookie } });
  const get = (path: string, cookie: string) => new Request(`http://localhost${path}`, { headers: { cookie } });
  const p = (id: string) => ({ params: Promise.resolve({ id }) });

  it("queues one job per click (deduped), answers at once, and the job status is org-scoped", async () => {
    const { integ, ownerCookie, otherCookie, calls } = await signedIn();
    const { POST } = await import("@/app/api/cxo/integrations/[id]/sync/route");
    const { GET } = await import("@/app/api/cxo/jobs/[id]/route");
    const r1 = await POST(post(`/api/cxo/integrations/${integ}/sync`, ownerCookie), p(integ));
    expect(r1.status).toBe(202);
    const { jobs } = await r1.json();
    expect(jobs).toEqual([{ id: expect.any(String), integrationId: integ }]);
    const again = await (await POST(post(`/api/cxo/integrations/${integ}/sync`, ownerCookie), p(integ))).json();
    expect(again.jobs[0].id).toBe(jobs[0].id); // a double click does not queue twice
    expect(calls).toHaveLength(0); // nothing ran inside the request
    const s = await GET(get(`/api/cxo/jobs/${jobs[0].id}`, ownerCookie), p(jobs[0].id));
    expect(await s.json()).toMatchObject({ id: jobs[0].id, kind: "sync", status: "queued", result: null, error: null });
    expect((await GET(get(`/api/cxo/jobs/${jobs[0].id}`, otherCookie), p(jobs[0].id))).status).toBe(404);
    expect((await POST(post(`/api/cxo/integrations/${integ}/sync`, otherCookie), p(integ))).status).toBe(404);
  });

  it("?wait=1 keeps the old answers for both sync routes", async () => {
    const { integ, ownerCookie } = await signedIn();
    const one = await import("@/app/api/cxo/integrations/[id]/sync/route");
    const r = await one.POST(post(`/api/cxo/integrations/${integ}/sync?wait=1&full=1`, ownerCookie), p(integ));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: true, counts: { tasks: 3 }, jobs: [{ integrationId: integ }] });
    const all = await import("@/app/api/cxo/sync/route");
    const body = await (await all.POST(post("/api/cxo/sync?wait=1", ownerCookie))).json();
    expect(body.results).toEqual([expect.objectContaining({ id: integ, provider: "github", label: "GitHub", ok: true })]);
    expect(body.jobs).toHaveLength(1);
    const quick = await all.POST(post("/api/cxo/sync", ownerCookie));
    expect(quick.status).toBe(202);
    expect(Object.keys(await quick.json())).toEqual(["jobs"]);
  });

  it("?wait=1 reports a failed sync with 502", async () => {
    const env = await signedIn();
    const { jobs } = env;
    jobs.registerHandler("sync", async () => {
      throw new Error("Bad credentials");
    });
    const { POST } = await import("@/app/api/cxo/integrations/[id]/sync/route");
    const r = await POST(post(`/api/cxo/integrations/${env.integ}/sync?wait=1`, env.ownerCookie), p(env.integ));
    expect(r.status).toBe(502);
    expect(await r.json()).toMatchObject({ ok: false, error: "Bad credentials" });
  });
});
