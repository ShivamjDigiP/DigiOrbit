import { ConnectorError } from "./oauth";

// Turns a ConnectorError into a JSON answer with its status (withPlatform only passes 400, 403 and 404 through). Everything else
// is left to withPlatform, which reports it. "not configured" is a 409 with code "not_configured", never a crash.
export async function guarded(fn: () => Promise<Response> | Response): Promise<Response> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ConnectorError) return Response.json({ error: e.message, ...(e.reconnect ? { reconnect: true } : {}), ...(e.status === 409 ? { code: "conflict" } : {}) }, { status: e.status });
    throw e;
  }
}

export async function jsonBody(req: Request): Promise<Record<string, unknown>> {
  try {
    const b = await req.json();
    return b && typeof b === "object" && !Array.isArray(b) ? (b as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
