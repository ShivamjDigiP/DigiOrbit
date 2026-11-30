import type { Metadata } from "next";
import { OrgScreen } from "@/components/cxo/admin/OrgScreen";

export const metadata: Metadata = { title: "Org settings" };

export default function Page() {
  return <OrgScreen />;
}
