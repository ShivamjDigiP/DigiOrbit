import type { Metadata } from "next";
import { RecognitionScreen } from "@/components/recognition/RecognitionScreen";

export const metadata: Metadata = { title: "Recognition" };

export default function Page() {
  return <RecognitionScreen />;
}
