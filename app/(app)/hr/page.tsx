import type { Metadata } from "next";
import { HrScreen } from "@/components/hr/HrScreen";

export const metadata: Metadata = { title: "HR" };

export default function Page() {
  return <HrScreen />;
}
