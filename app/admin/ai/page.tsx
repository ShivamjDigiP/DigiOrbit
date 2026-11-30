import type { Metadata } from "next";
import { AiUsageScreen } from "@/components/hr/AiUsageScreen";

export const metadata: Metadata = { title: "AI usage" };

export default function Page() {
  return <AiUsageScreen />;
}
