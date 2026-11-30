import { Suspense } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { destinationFor, resolveSession, SESSION_COOKIE } from "@/lib/platform/auth";

// The front door: sends each person to where they belong (team overview, their own page, or My work), or to sign in.
async function Forward(): Promise<null> {
  await connection();
  const ctx = resolveSession((await cookies()).get(SESSION_COOKIE)?.value);
  redirect(ctx ? destinationFor(ctx) : "/login");
}

export default function Home() {
  return (
    <Suspense fallback={null}>
      <Forward />
    </Suspense>
  );
}
