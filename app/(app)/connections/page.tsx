import type { Metadata } from "next";
import { Suspense } from "react";
import { ConnectionsScreen } from "@/components/connections/ConnectionsScreen";
import { Skeleton } from "@/components/ui/Skeleton";

export const metadata: Metadata = { title: "Connections" };

// The screen reads ?connected= and ?error= after a provider sign-in, so it waits for the browser inside Suspense.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton variant="card" />}>
      <ConnectionsScreen />
    </Suspense>
  );
}
