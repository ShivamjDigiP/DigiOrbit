"use client";

import { useState } from "react";
import { motion } from "motion/react";
import { BRAND } from "@/lib/brand";
import { Btn, inputCls } from "@/components/cxo/ui";

const ERRORS: Record<string, string> = {
  cancelled: "Sign-in was cancelled. You can try again.",
  expired: "That sign-in took too long or was started in another browser. Please try again.",
  state: "The sign-in couldn't be verified. Please try again.",
  failed: "Something went wrong while signing in. Please try again.",
  not_allowed: "This account is not allowed to sign in here. Ask the owner for access.",
  google_unavailable: "Google sign-in is not set up on this server.",
};

// One sign-in page for everyone.
// Your DigiOrbit account (e-mail and password, or Google). ClickUp is connected afterwards, under My work > Configs.
export function LoginForm({ google, error, next }: { google: boolean; error: string | null; next: string }) {
  const [mode, setMode] = useState<"in" | "up">("in");
  const [form, setForm] = useState({ name: "", email: "", password: "", workspaceName: "" });
  const [busy, setBusy] = useState<"account" | null>(null);
  const [message, setMessage] = useState<string | null>(error ? (ERRORS[error] ?? ERRORS.failed) : null);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submitAccount(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy("account");
    setMessage(null);
    try {
      const res = await fetch(mode === "in" ? "/api/platform/login" : "/api/platform/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(mode === "in" ? { email: form.email, password: form.password } : form),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; destination?: string };
      if (!res.ok) throw new Error(data.error ?? `Sign-in failed (HTTP ${res.status}).`);
      // a full page load on purpose: the new session cookie must apply to every request from here on.
      // The server says where this account belongs; a link that was clicked inside the dashboards takes you back there.
      window.location.assign(next !== "/" ? next : (data.destination ?? "/"));
    } catch (err) {
      setMessage((err as Error).message);
      setBusy(null);
    }
  }

  return (
    <main className="relative grid min-h-dvh place-items-center px-5 py-10 pb-[calc(2.5rem+env(safe-area-inset-bottom))] pt-[calc(2.5rem+env(safe-area-inset-top))]">
      <motion.div className="w-full max-w-sm" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}>
        <div className="orb mx-auto h-20 w-20" style={{ animation: "none" }} aria-hidden />
        <h1 className="mt-8 text-center text-3xl font-light tracking-tight">{BRAND.name}</h1>
        <p className="mt-2 text-center text-sm text-[var(--muted)]">{mode === "in" ? "Sign in to your workspace." : "Create your workspace. You connect your tools once."}</p>

        <div className="glass mt-8 p-5">
          <div className="mb-4 flex gap-1.5">
            {(["in", "up"] as const).map((m) => (
              <button key={m} type="button" aria-pressed={mode === m} onClick={() => { setMode(m); setMessage(null); }} className="chip flex-1 justify-center">
                {m === "in" ? "Sign in" : "Create account"}
              </button>
            ))}
          </div>

          {message && (
            <p role="alert" className="mb-4 rounded-xl border border-[var(--coral)] bg-[color-mix(in_srgb,var(--coral)_10%,transparent)] px-3 py-2 text-sm">
              {message}
            </p>
          )}

          <form onSubmit={submitAccount} className="space-y-3">
            {mode === "up" && (
              <>
                <input className={inputCls} placeholder="Your name" autoComplete="name" required value={form.name} onChange={set("name")} />
                <input className={inputCls} placeholder="Workspace name (e.g. your company)" value={form.workspaceName} onChange={set("workspaceName")} />
              </>
            )}
            <input className={inputCls} type="email" placeholder="Work e-mail" autoComplete="email" required value={form.email} onChange={set("email")} />
            <input className={inputCls} type="password" placeholder={mode === "up" ? "Password (10+ characters)" : "Password"} autoComplete={mode === "up" ? "new-password" : "current-password"} required minLength={mode === "up" ? 10 : 1} value={form.password} onChange={set("password")} />
            <button disabled={busy !== null} className={`${Btn.primary} w-full`} style={Btn.primaryStyle}>
              {busy === "account" ? "One moment…" : mode === "in" ? "Sign in" : "Create account"}
            </button>
          </form>

          {google && (
            <>
              <p className="my-4 text-center text-[11px] uppercase tracking-widest text-[var(--muted)]">or</p>
              {/* a real page load to Google, not an in-app route */}
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
              <a href="/api/platform/google/start" className="block rounded-full border border-[var(--glass-border)] px-5 py-2.5 text-center text-sm hover:bg-[rgb(var(--tint)/0.06)]">
                Continue with Google
              </a>
            </>
          )}
        </div>

        <p className="mt-5 text-center text-[11px] leading-relaxed text-[var(--muted)]">
          Your connected tools stay connected: you set them up once per workspace. Questions you ask the assistant are sent, with the figures needed to answer, to an AI service (Google Gemini, or Groq as a backup).
        </p>
      </motion.div>
    </main>
  );
}
