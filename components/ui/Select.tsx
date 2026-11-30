import { Icon } from "./Icon";

export type SelectProps<T extends string> = {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  showLabel?: boolean;
  size?: "sm" | "md";
  className?: string;
};

// A styled native <select>: keyboard and screen-reader friendly. The label is always the accessible name.
export function Select<T extends string>({ label, value, options, onChange, showLabel, size = "md", className = "" }: SelectProps<T>) {
  return (
    <label className={`inline-flex min-w-0 items-center gap-2 ${className}`}>
      <span className={showLabel ? "text-small text-fg-muted" : "sr-only"}>{label}</span>
      <span className="relative inline-flex min-w-0">
        <select
          value={value}
          onChange={(e) => onChange(e.target.value as T)}
          className={`ui-focus min-w-0 max-w-full appearance-none truncate rounded-full border border-line-control bg-surface-2 pl-3 pr-8 text-fg ${size === "sm" ? "h-8 text-small" : "h-9 text-body pointer-coarse:h-10"}`}
        >
          {options.map((o) => (
            <option key={o.value} value={o.value} className="bg-surface-3 text-fg">
              {o.label}
            </option>
          ))}
        </select>
        <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-fg-muted">
          <Icon name="chevron-down" size={16} />
        </span>
      </span>
    </label>
  );
}
