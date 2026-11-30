import type { Metadata } from "next";
import { MembersScreen } from "@/components/cxo/admin/MembersScreen";

export const metadata: Metadata = { title: "Members & invites" };

export default function Page() {
  return <MembersScreen />;
}
