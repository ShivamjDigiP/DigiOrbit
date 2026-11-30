import type { Metadata } from "next";
import { Suspense } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { LoginForm } from "./LoginForm";
import { safeNext } from "@/lib/auth/config";
import { destinationFor, resolveSession, SESSION_COOKIE as PLATFORM_COOKIE } from "@/lib/platform/auth";
import { googleEnabled } from "@/lib/platform/google";
import { BRAND } from "@/lib/brand";

export const metadata: Metadata = { title: `Sign in · ${BRAND.name}`, robots: { index: false, follow: false } };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

// The one sign-in page. Someone who is already signed in is sent on to where they belong.
async function LoginContent({ searchParams }: Props) {
  await connection();
  const sp = await searchParams;
  const next = safeNext(first(sp.next));
  const jar = await cookies();

  const account = resolveSession(jar.get(PLATFORM_COOKIE)?.value);
  if (account && !first(sp.error)) redirect(next !== "/" ? next : destinationFor(account));

  return <LoginForm google={googleEnabled()} error={first(sp.error) ?? null} next={next} />;
}

export default function LoginPage(props: Props) {
  return (
    <Suspense fallback={<div className="grid min-h-dvh place-items-center text-sm text-[var(--muted)]">Loading…</div>}>
      <LoginContent {...props} />
    </Suspense>
  );
}
