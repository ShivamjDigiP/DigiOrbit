// Errors of the kudos, cycles and HR modules. withPlatform turns 400/403/404 into JSON; `guarded` also handles 409/429 with a code.
export class KudosError extends Error {
  constructor(
    message: string,
    public status: 400 | 403 | 404 | 409 | 429 = 400,
    public code?: string,
  ) {
    super(message);
  }
}

// Runs a route body and turns a KudosError into a JSON response with its status and code (everything else is left to withPlatform).
export async function guarded(fn: () => Promise<Response> | Response): Promise<Response> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof KudosError) return Response.json({ error: e.message, ...(e.code ? { code: e.code } : {}) }, { status: e.status });
    throw e;
  }
}

export async function bodyOf(req: Request): Promise<Record<string, unknown>> {
  try {
    const b = await req.json();
    return b && typeof b === "object" && !Array.isArray(b) ? (b as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function cleanUrls(raw: unknown, max = 5): string[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new KudosError("Links must be a list.");
  const out: string[] = [];
  for (const u of raw) {
    if (typeof u !== "string" || !u.trim()) continue;
    let url: URL;
    try {
      url = new URL(u.trim());
    } catch {
      throw new KudosError(`"${u.slice(0, 60)}" is not a valid link.`);
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new KudosError("Links must start with http:// or https://.");
    out.push(url.toString());
  }
  if (out.length > max) throw new KudosError(`At most ${max} links.`);
  return out;
}

// "2026-11-01" or epoch milliseconds. A date-only upper bound means the end of that day (UTC).
export function parseWhen(raw: string | null, end: boolean): number | null {
  if (raw === null || raw === "") return null;
  if (/^\d{9,}$/.test(raw)) return Number(raw);
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const t = Date.parse(`${raw}T00:00:00Z`);
    return Number.isFinite(t) ? (end ? t + 86_400_000 - 1 : t) : null;
  }
  const t = Date.parse(raw);
  return Number.isFinite(t) ? t : null;
}

export function safeJson<T>(raw: string | null | undefined, fallback: T): T {
  try {
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
