"use client";

import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "@/components/cxo/api";

// Like useApi, but keeps the HTTP status so a screen can tell "not allowed" (403) from "broke".
type State<T> = { key: string; data: T | null; error: string | null; status: number | null };

export function useLoad<T>(url: string | null) {
  const [tick, setTick] = useState(0);
  const [res, setRes] = useState<State<T>>({ key: "", data: null, error: null, status: null });
  const key = `${url}#${tick}`;
  useEffect(() => {
    if (!url) return;
    let live = true;
    api<T>(url)
      .then((d) => live && setRes({ key, data: d, error: null, status: 200 }))
      .catch((e: ApiError) => live && e.status !== 401 && setRes((r) => ({ key, data: r.data, error: e.message, status: e.status })));
    return () => {
      live = false;
    };
  }, [url, key]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data: res.data, error: res.error, status: res.status, loading: !!url && res.key !== key, reload };
}

// Runs one write, tracks busy and the plain error, then reloads.
export function useAction(after: () => void) {
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const run = useCallback(
    async (id: string, url: string, method: "POST" | "PATCH" | "DELETE", body?: unknown) => {
      setBusy(id);
      setProblem(null);
      try {
        const out = await api(url, { method, body });
        after();
        return out;
      } catch (e) {
        setProblem((e as Error).message);
        return null;
      } finally {
        setBusy(null);
      }
    },
    [after],
  );
  return { busy, problem, run, clear: () => setProblem(null) };
}
