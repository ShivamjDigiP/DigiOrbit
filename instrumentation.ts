import * as Sentry from "@sentry/nextjs";

// Next.js calls register() once when the server starts: load the right Sentry setup for this runtime, then (Node only, not
// during the build) re-seal stored tokens with DATA_KEY and start the background job worker.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./sentry.server.config");
    if (process.env.NEXT_PHASE === "phase-production-build" || process.env.VITEST) return;
    try {
      const { resealSecrets } = await import("./lib/integrations/store");
      const r = resealSecrets();
      if (r.resealed || r.unreadable) console.log(`[startup] re-sealed ${r.resealed} stored tokens with DATA_KEY (${r.unreadable} unreadable)`);
    } catch (e) {
      console.error("[startup] could not re-seal stored tokens:", (e as Error).message);
    }
    if (process.env.DIGIORBIT_WORKER !== "off") {
      const { startWorker } = await import("./modules/jobs/worker");
      startWorker();
    }
  }
  if (process.env.NEXT_RUNTIME === "edge") await import("./sentry.edge.config");
}

// Reports errors that Next.js catches while rendering pages and running API routes.
export const onRequestError = Sentry.captureRequestError;
