import type { Metadata } from "next";
import { Suspense } from "react";
import { ConnectorsAdminScreen } from "@/components/connectors/ConnectorsAdminScreen";
import { Skeleton } from "@/components/ui/Skeleton";

export const metadata: Metadata = { title: "Connectors" };

export default function Page() {
  return (
    <Suspense fallback={<Skeleton variant="card" />}>
      <ConnectorsAdminScreen />
    </Suspense>
  );
}
