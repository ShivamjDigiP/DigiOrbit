// Grey shapes only: a skeleton never holds a number or a name.
const block = "rounded-control bg-surface-2 animate-pulse motion-reduce:animate-none";

export function Skeleton({ variant, rows = 4 }: { variant: "kpi" | "card" | "table" | "list" | "text"; rows?: number }) {
  if (variant === "kpi") {
    return (
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6" aria-hidden>
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="min-h-32 rounded-card border border-line bg-surface-1 p-5">
            <div className={`${block} h-3 w-24`} />
            <div className={`${block} mt-4 h-8 w-20`} />
          </div>
        ))}
      </div>
    );
  }
  if (variant === "table") {
    return (
      <div className="space-y-2" aria-hidden>
        <div className={`${block} h-10`} />
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className={`${block} h-[52px]`} />
        ))}
      </div>
    );
  }
  if (variant === "list") {
    return (
      <ul className="space-y-3" aria-hidden>
        {Array.from({ length: rows }, (_, i) => (
          <li key={i} className="flex items-center gap-3">
            <div className="h-8 w-8 shrink-0 animate-pulse rounded-full bg-surface-2 motion-reduce:animate-none" />
            <div className="flex-1 space-y-2">
              <div className={`${block} h-3 w-1/3`} />
              <div className={`${block} h-3 w-2/3`} />
            </div>
          </li>
        ))}
      </ul>
    );
  }
  if (variant === "card") return <div className={`${block} h-40 rounded-card`} aria-hidden />;
  return (
    <div className="space-y-2" aria-hidden>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={`${block} h-3`} style={{ width: `${90 - (i % 3) * 15}%` }} />
      ))}
    </div>
  );
}
