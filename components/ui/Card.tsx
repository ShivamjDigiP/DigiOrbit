import type { ReactNode } from "react";

export type CardProps = {
  as?: "section" | "div" | "article";
  surface?: "solid" | "glass";
  title?: string;
  hint?: ReactNode;
  actions?: ReactNode;
  padding?: "md" | "none";
  className?: string;
  id?: string;
  children: ReactNode;
};

export const cardClass = (surface: "solid" | "glass" = "solid") =>
  `min-w-0 rounded-card shadow-card ${surface === "glass" ? "ui-glass" : "border border-line bg-surface-1"}`;

export function Card({ as: Tag = "section", surface = "solid", title, hint, actions, padding = "md", className = "", id, children }: CardProps) {
  const pad = padding === "md" ? "p-4 sm:p-5" : "";
  return (
    <Tag id={id} className={`${cardClass(surface)} ${pad} ${className}`}>
      {(title || hint || actions) && (
        <div className={`mb-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 ${padding === "none" ? "px-4 pt-4 sm:px-5 sm:pt-5" : ""}`}>
          {title && <h2 className="text-label font-medium uppercase tracking-[var(--tracking-label)] text-fg-muted">{title}</h2>}
          {(hint || actions) && (
            <div className="flex min-w-0 flex-wrap items-center gap-3 text-small text-fg-muted">
              {hint}
              {actions}
            </div>
          )}
        </div>
      )}
      {children}
    </Tag>
  );
}

// "Label · hint" as the card hint, e.g. "right now" or "last 12 weeks"
export const SectionLabel = ({ children }: { children: ReactNode }) => <span className="text-small text-fg-muted">{children}</span>;
