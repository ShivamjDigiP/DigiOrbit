import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { googleEnabled } from "@/lib/platform/google";
import { BRAND } from "@/lib/brand";
import { InviteForm } from "./InviteForm";

export const metadata: Metadata = { title: `Invitation · ${BRAND.name}`, robots: { index: false, follow: false } };

type Props = { params: Promise<{ token: string }> };

// An invitation link: shows which org it is for, then lets the person create their account or sign in.
async function Content({ params }: Props) {
  await connection();
  const { token } = await params;
  return <InviteForm token={token} google={googleEnabled()} />;
}

export default function Page(props: Props) {
  return (
    <Suspense fallback={<div className="grid min-h-dvh place-items-center text-sm text-[var(--muted)]">Loading…</div>}>
      <Content {...props} />
    </Suspense>
  );
}
