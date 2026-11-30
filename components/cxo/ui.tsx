import Link from "next/link";
import type { ReactNode } from "react";
import { Avatar as UiAvatar } from "@/components/ui/Avatar";
import { buttonClass } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Icon } from "@/components/ui/Icon";
import { Skeleton } from "@/components/ui/Skeleton";
import { Sparkline as UiSparkline } from "@/components/ui/charts/Sparkline";

// Older names for the CXO screens, now built on components/ui. New code imports from "@/components/ui".
export { Notes, type Note } from "@/components/ui/Notes";
export { LAYER_COLOR, colorForKey } from "@/components/ui/metricColor";
export { fmt, pctText, dateText, initials } from "@/components/ui/format";
export { SplitBar } from "@/components/ui/charts/SplitBar";
export { ErrorBox } from "@/components/ui/ErrorBox";
export { PageHeader } from "@/components/ui/shell";

export function Avatar({ name, size = 32 }: { name: string; size?: number }) {
  return <UiAvatar name={name} size={size} />;
}

export function Sparkline({ values, color = "var(--accent)", width = 84, height = 26 }: { values: number[]; color?: string; width?: number; height?: number }) {
  return <UiSparkline values={values} color={color} width={width} height={height} />;
}

export function Section({ title, hint, children, className = "", right }: { title: string; hint?: ReactNode; children: ReactNode; className?: string; right?: ReactNode }) {
  return (
    <Card title={title} hint={hint} actions={right} className={className}>
      {children}
    </Card>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: { href: string; label: string } }) {
  return (
    <div className="grid place-items-center rounded-card border border-line bg-surface-1 px-6 py-12 text-center shadow-card">
      <div className="max-w-[420px]">
        <span className="mx-auto grid h-10 w-10 place-items-center text-fg-subtle"><Icon name="info" size={40} /></span>
        <h2 className="mt-4 text-lead font-medium">{title}</h2>
        {children && <p className="mt-2 text-body leading-relaxed text-fg-muted">{children}</p>}
        {action && (
          <Link href={action.href} className={`${buttonClass("primary")} mt-5`}>
            {action.label}
          </Link>
        )}
      </div>
    </div>
  );
}

export const Btn = {
  primary: buttonClass("primary", "md"),
  primaryStyle: {} as const,
  ghost: buttonClass("ghost", "sm"),
  danger: buttonClass("danger", "sm"),
};

export const inputCls = "ui-focus w-full rounded-control border border-line-control bg-surface-2 px-3 py-2 text-body text-fg placeholder:text-fg-subtle";

export const TableSkeleton = ({ rows = 5 }: { rows?: number }) => <Skeleton variant="table" rows={rows} />;
