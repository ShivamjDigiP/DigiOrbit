import type { Metadata } from "next";
import { RolesScreen } from "@/components/cxo/admin/RolesScreen";

export const metadata: Metadata = { title: "Roles" };

export default function Page() {
  return <RolesScreen />;
}
