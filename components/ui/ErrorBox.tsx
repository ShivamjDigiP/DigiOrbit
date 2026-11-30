import { Icon } from "./Icon";

// What failed and what to do. role=alert, so only for errors the person can act on.
export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex items-start gap-3 rounded-card border border-[color-mix(in_srgb,var(--coral)_60%,transparent)] bg-[color-mix(in_srgb,var(--coral)_10%,transparent)] px-4 py-3 text-body text-fg">
      <span className="mt-px text-[var(--ink-coral)]"><Icon name="warning" size={18} /></span>
      <p className="min-w-0 flex-1">
        {message}
        {onRetry && (
          <button type="button" onClick={onRetry} className="ui-focus ml-3 rounded-[var(--radius-xs)] text-accent underline-offset-2 hover:underline">
            Try again
          </button>
        )}
      </p>
    </div>
  );
}
