"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { BRAND } from "@/lib/brand";
import { Btn, inputCls } from "@/components/cxo/ui";

type Invite = { email: string; orgName: string; accessLabels: string[]; expiresAt: number };
type Load = { state: "loading" } | { state: "ok"; invite: Invite } | { state: "bad"; message: string };

const dayText = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

// The invited person sees the org and the address the invite was sent to, then creates an account or signs in with an
// existing one. Either way the invite is used once and they land in that org.
export function InviteForm({ token, google }: { token: string; google: boolean }) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [mode, setMode] = useState<"up" | "in">("up");
  const [form, setForm] = useState({ name: "", password: "" });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    fetch(`/api/platform/invite/${encodeURIComponent(token)}`, { cache: "no-store" })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!live) return;
        if (res.ok) setLoad({ state: "ok", invite: data as Invite });
        else setLoad({ state: "bad", message: (data as { error?: string }).error ?? "This invitation link is not valid any more. Ask for a new one." });
      })
      .catch(() => live && setLoad({ state: "bad", message: "Could not reach the server. Check your connection and try again." }));
    return () => {
      live = false;
    };
  }, [token]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || load.state !== "ok") return;
    setBusy(true);
    setMessage(null);
    const email = load.invite.email;
    try {
      const res = await fetch(mode === "up" ? "/api/platform/signup" : "/api/platform/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(mode === "up" ? { email, name: form.name, password: form.password, inviteToken: token } : { email, password: form.password, inviteToken: token }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; destination?: string; invite?: { ok: boolean; error?: string } };
      if (!res.ok) throw new Error(data.error ?? `That did not work (HTTP ${res.status}).`);
      if (data.invite && !data.invite.ok) {
        // signed in, but the invite itself could not be used: say why before moving on
        setMessage(`You are signed in, but the invite could not be used: ${data.invite.error ?? "it is no longer valid"}. Ask for a new one.`);
        setTimeout(() => window.location.assign(data.destination ?? "/"), 4000);
        return;
      }
      // a full page load on purpose: the new session cookie must apply to every request from here on
      window.location.assign(data.destination ?? "/");
    } catch (err) {
      setMessage((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <main className="relative grid min-h-dvh place-items-center px-5 py-10 pb-[calc(2.5rem+env(safe-area-inset-bottom))] pt-[calc(2.5rem+env(safe-area-inset-top))]">
      <div className="w-full max-w-sm">
        <div className="orb mx-auto h-16 w-16" style={{ animation: "none" }} aria-hidden />
        <h1 className="mt-6 text-center text-2xl font-light tracking-tight">{BRAND.name}</h1>

        {load.state === "loading" && <p className="mt-6 text-center text-sm text-[var(--muted)]" role="status">Checking the invitation…</p>}

        {load.state === "bad" && (
          <div className="glass mt-6 p-5 text-center">
            <p role="alert" className="text-sm">{load.message}</p>
            <Link href="/login" className="mt-4 inline-block text-sm underline underline-offset-2">Go to sign in</Link>
          </div>
        )}

        {load.state === "ok" && (
          <>
            <p className="mt-2 text-center text-sm text-[var(--muted)]">
              You are invited to join <b className="text-[var(--fg)]">{load.invite.orgName}</b>.
            </p>
            <div className="glass mt-6 p-5">
              <dl className="mb-4 space-y-1.5 text-sm">
                <div className="flex justify-between gap-3"><dt className="text-[var(--muted)]">E-mail</dt><dd className="truncate">{load.invite.email}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-[var(--muted)]">Access</dt><dd className="text-right">{load.invite.accessLabels.join(", ") || "Employee"}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-[var(--muted)]">Valid until</dt><dd>{dayText(load.invite.expiresAt)}</dd></div>
              </dl>

              <div className="mb-4 flex gap-1.5">
                {(["up", "in"] as const).map((m) => (
                  <button key={m} type="button" aria-pressed={mode === m} onClick={() => { setMode(m); setMessage(null); }} className="chip flex-1 justify-center">
                    {m === "up" ? "Create account" : "I have an account"}
                  </button>
                ))}
              </div>

              {message && <p role="alert" className="mb-4 rounded-xl border border-[var(--coral)] bg-[color-mix(in_srgb,var(--coral)_10%,transparent)] px-3 py-2 text-sm">{message}</p>}

              <form onSubmit={submit} className="space-y-3">
                <input className={`${inputCls} opacity-70`} type="email" value={load.invite.email} readOnly aria-label="E-mail (from the invite)" />
                {mode === "up" && <input className={inputCls} placeholder="Your name" autoComplete="name" required maxLength={80} value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />}
                <input className={inputCls} type="password" placeholder={mode === "up" ? "Password (10+ characters)" : "Password"} autoComplete={mode === "up" ? "new-password" : "current-password"} required minLength={mode === "up" ? 10 : 1} value={form.password} onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))} />
                <button disabled={busy} className={`${Btn.primary} w-full`} style={Btn.primaryStyle}>
                  {busy ? "One moment…" : mode === "up" ? `Join ${load.invite.orgName}` : "Sign in and join"}
                </button>
              </form>

              {google && (
                <>
                  <p className="my-4 text-center text-[11px] uppercase tracking-widest text-[var(--muted)]">or</p>
                  {/* a real page load to Google, not an in-app route */}
                  <a href={`/api/platform/google/start?invite=${encodeURIComponent(token)}`} className="block rounded-full border border-[var(--glass-border)] px-5 py-2.5 text-center text-sm hover:bg-[rgb(var(--tint)/0.06)]">
                    Continue with Google as {load.invite.email}
                  </a>
                </>
              )}
            </div>
            <p className="mt-5 text-center text-[11px] leading-relaxed text-[var(--muted)]">The invite works once, for this e-mail address only. You will see your own page; more depends on the access above.</p>
          </>
        )}
      </div>
    </main>
  );
}
