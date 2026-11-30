import type { AdapterDeps } from "./adapters/types";

// The outside world as the connectors see it: fetch, the clock and the environment. Tests replace it with recorded fixtures
// (setConnectorDeps); production uses the real ones. Kept on globalThis so a hot reload keeps the override.
const g = globalThis as unknown as { __connectorDeps?: Partial<AdapterDeps> | null };

export const setConnectorDeps = (d: Partial<AdapterDeps> | null) => void (g.__connectorDeps = d);

export function connectorDeps(over: Partial<AdapterDeps> = {}): AdapterDeps {
  const o = g.__connectorDeps ?? {};
  return { fetch: over.fetch ?? o.fetch ?? fetch, now: over.now ?? o.now ?? Date.now(), env: over.env ?? o.env ?? process.env };
}
