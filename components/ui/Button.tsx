import Link from "next/link";
import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { Icon, type IconName } from "./Icon";
import { Tooltip } from "./Tooltip";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "link";
export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: "sm" | "md";
  icon?: IconName;
  iconRight?: IconName;
  loading?: boolean;
  href?: string;
};

const BASE = "ui-focus inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap font-medium transition-[background-color,color,border-color] duration-[var(--dur-fast)] disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50";
const SIZE = { sm: "h-8 px-3 text-small", md: "h-10 px-4 text-body pointer-coarse:h-11" } as const;
const VARIANT: Record<ButtonVariant, string> = {
  primary: "rounded-full bg-accent-fill text-[var(--text-on-accent)] hover:bg-[color-mix(in_srgb,var(--accent-fill),white_8%)]",
  secondary: "rounded-full border border-line-control bg-surface-2 text-fg hover:bg-[color-mix(in_srgb,var(--surface-2),var(--text)_5%)]",
  ghost: "rounded-full border border-line text-fg-muted hover:border-line-strong hover:text-fg",
  danger: "rounded-full border border-coral text-[var(--ink-coral)] hover:bg-[color-mix(in_srgb,var(--coral)_12%,transparent)]",
  link: "h-auto! px-0! rounded-[var(--radius-xs)] text-accent underline-offset-2 hover:underline",
};

export function buttonClass(variant: ButtonVariant = "secondary", size: "sm" | "md" = "md", extra = "") {
  return `${BASE} ${SIZE[size]} ${VARIANT[variant]} ${extra}`;
}

function Inner({ icon, iconRight, loading, children, size }: { icon?: IconName; iconRight?: IconName; loading?: boolean; children?: ReactNode; size: "sm" | "md" }) {
  const s = size === "sm" ? 14 : 16;
  return (
    <>
      {loading ? <Icon name="spinner" size={s} className="animate-spin motion-reduce:animate-none" /> : icon && <Icon name={icon} size={s} />}
      {children}
      {iconRight && <Icon name={iconRight} size={s} />}
    </>
  );
}

export function Button({ variant = "secondary", size = "md", icon, iconRight, loading, href, className = "", children, type, disabled, ...rest }: ButtonProps) {
  const cls = buttonClass(variant, size, className);
  if (href && !disabled) {
    return (
      <Link href={href} className={cls}>
        <Inner icon={icon} iconRight={iconRight} size={size}>{children}</Inner>
      </Link>
    );
  }
  return (
    <button type={type ?? "button"} className={cls} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      <Inner icon={icon} iconRight={iconRight} loading={loading} size={size}>{children}</Inner>
    </button>
  );
}

// Icon-only button: the label is the accessible name and the tooltip.
export function IconButton({ icon, label, size = "md", variant = "ghost", className = "", tooltip = true, ref, ...rest }: Omit<ButtonProps, "icon" | "iconRight" | "children" | "href"> & { icon: IconName; label: string; tooltip?: boolean; ref?: Ref<HTMLButtonElement> }) {
  const box = size === "sm" ? "h-7 w-7 pointer-coarse:h-11 pointer-coarse:w-11" : "h-10 w-10 pointer-coarse:h-11 pointer-coarse:w-11";
  const look = variant === "ghost" ? "rounded-full text-fg-muted hover:bg-[var(--surface-hover)] hover:text-fg" : VARIANT[variant];
  const btn = (
    <button ref={ref} type="button" aria-label={label} className={`ui-focus inline-grid shrink-0 place-items-center transition-colors duration-[var(--dur-fast)] disabled:cursor-not-allowed disabled:opacity-50 ${box} ${look} ${className}`} {...rest}>
      <Icon name={icon} size={size === "sm" ? 16 : 18} />
    </button>
  );
  return tooltip ? <Tooltip content={label}>{btn}</Tooltip> : btn;
}
