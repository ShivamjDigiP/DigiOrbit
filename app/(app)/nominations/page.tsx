import type { Metadata } from "next";
import { NominationsScreen } from "@/components/kudos/NominationsScreen";

export const metadata: Metadata = { title: "Nominations" };

export default function Page() {
  return <NominationsScreen />;
}
