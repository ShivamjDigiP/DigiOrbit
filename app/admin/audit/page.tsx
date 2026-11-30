import type { Metadata } from "next";
import { AuditScreen } from "@/components/cxo/admin/AuditScreen";

export const metadata: Metadata = { title: "Audit log" };

export default function Page() {
  return <AuditScreen />;
}
