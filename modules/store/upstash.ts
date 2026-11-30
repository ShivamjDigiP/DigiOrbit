// Read-only Upstash Redis client. Kept only so the one-time importer can copy old data out of Redis;
// nothing in the app writes to Redis any more. Only read commands are ever sent.
export type LegacyEntry = { key: string; value: unknown; list?: boolean; expiresAt?: number | null };

const NS = "clickup-assistant:";

export function upstashSource(url: string, token: string) {
  async function cmd(args: (string | number)[]): Promise<unknown> {
    const res = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(args),
      cache: "no-store",
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.error) throw new Error(`Storage error: ${body.error ?? res.status}`);
    return body.result;
  }
  const parse = <T,>(s: string | null | undefined): T | null => (s === null || s === undefined ? null : (JSON.parse(s) as T));

  const keys = async (prefix = ""): Promise<string[]> => {
    const out: string[] = [];
    let cursor = "0";
    do {
      const [next, batch] = (await cmd(["SCAN", cursor, "MATCH", `${NS}${prefix}*`, "COUNT", 200])) as [string, string[]];
      out.push(...batch.map((k) => k.slice(NS.length)));
      cursor = String(next);
    } while (cursor !== "0");
    return out;
  };
  const get = async <T,>(k: string) => parse<T>((await cmd(["GET", NS + k])) as string | null);
  const list = async <T,>(k: string, n = -1): Promise<T[]> => ((await cmd(["LRANGE", NS + k, 0, n < 0 ? -1 : n - 1])) as string[]).map((s) => JSON.parse(s) as T); // newest first

  return {
    keys,
    get,
    list,
    // Every key with its value and remaining lifetime. Lists come back oldest first, like the old file backend stored them.
    async entries(now = Date.now()): Promise<LegacyEntry[]> {
      const out: LegacyEntry[] = [];
      for (const key of await keys()) {
        if (!/^[A-Za-z0-9][A-Za-z0-9/_-]*$/.test(key) || key.startsWith("rl/")) continue; // rate-limit counters are not data
        const type = String(await cmd(["TYPE", NS + key]));
        const ttl = Number(await cmd(["PTTL", NS + key]));
        const expiresAt = ttl > 0 ? now + ttl : null;
        try {
          if (type === "list") out.push({ key, value: (await list(key)).reverse(), list: true, expiresAt });
          else if (type === "string") out.push({ key, value: await get(key), expiresAt });
        } catch (e) {
          if (!(e instanceof SyntaxError)) throw e; // network trouble: fail the import so it is tried again
          // a value that is not JSON was not written by this app: skip it
        }
      }
      return out;
    },
  };
}
