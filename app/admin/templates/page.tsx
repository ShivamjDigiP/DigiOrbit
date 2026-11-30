import type { Metadata } from "next";
import { TemplatesScreen } from "@/components/cxo/admin/TemplatesScreen";

export const metadata: Metadata = { title: "Templates" };

export default function Page() {
  return <TemplatesScreen />;
}
