import type { Metadata } from "next";
import { KudosScreen } from "@/components/kudos/KudosScreen";

export const metadata: Metadata = { title: "Kudos" };

export default function Page() {
  return <KudosScreen />;
}
