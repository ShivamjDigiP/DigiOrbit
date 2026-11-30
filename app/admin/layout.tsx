import type { Metadata } from "next";
import { CxoShell } from "@/components/cxo/CxoShell";
import { AdminNav } from "@/components/cxo/admin/shared";
import { BRAND } from "@/lib/brand";

export const metadata: Metadata = { title: { default: `Admin · ${BRAND.name}`, template: `%s · Admin · ${BRAND.name}` }, robots: { index: false, follow: false } };

// Org admin screens. The APIs behind them refuse anyone without Admin or Leadership access.
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <CxoShell>
      <AdminNav />
      {children}
    </CxoShell>
  );
}
