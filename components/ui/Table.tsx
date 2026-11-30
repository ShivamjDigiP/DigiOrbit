"use client";

import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import { Icon } from "./Icon";
import { byName } from "./people";
import { Skeleton } from "./Skeleton";

export type Column<R> = {
  key: string;
  header: string;
  align?: "left" | "right";
  cell: (row: R) => ReactNode;
  sortValue?: (row: R) => string | number;
  numeric?: boolean;
  hideBelow?: "sm" | "md" | "lg";
  mobile?: "title" | "subtitle" | "meta" | "hidden";
};

export type TableProps<R> = {
  caption: string;
  columns: Column<R>[];
  rows: R[];
  rowKey: (r: R) => string;
  rowsArePeople?: boolean;
  defaultSort?: { key: string; dir: "asc" | "desc" };
  presorted?: boolean; // the rows arrive in the order the page chose (for example most active first); keep it until a column is clicked
  empty?: ReactNode;
  loading?: boolean;
  minWidth?: number;
};

type Sort = { key: string; dir: "asc" | "desc" } | null;

// People rules: a numeric column can never be sorted (nobody can sort people by output), and the default is the
// name A to Z. Text columns (name, role, manager) can still be sorted.
export function sortableKeys<R>(columns: Column<R>[], rowsArePeople: boolean) {
  return new Set(columns.filter((c) => c.sortValue && !(rowsArePeople && c.numeric)).map((c) => c.key));
}

export function initialSort<R>(columns: Column<R>[], rowsArePeople: boolean, defaultSort?: { key: string; dir: "asc" | "desc" }): Sort {
  const sortable = sortableKeys(columns, rowsArePeople);
  if (rowsArePeople) {
    const name = columns.find((c) => c.mobile === "title" && sortable.has(c.key)) ?? columns.find((c) => sortable.has(c.key));
    if (defaultSort && defaultSort.key !== name?.key && process.env.NODE_ENV !== "production") {
      throw new Error(`Table: people rows default to the name, A to Z (got "${defaultSort.key}")`);
    }
    return name ? { key: name.key, dir: "asc" } : null;
  }
  return defaultSort && sortable.has(defaultSort.key) ? defaultSort : null;
}

export function sortRows<R>(rows: R[], columns: Column<R>[], sort: Sort): R[] {
  const col = sort && columns.find((c) => c.key === sort.key);
  if (!sort || !col?.sortValue) return rows;
  const get = col.sortValue;
  const out = [...rows].sort((a, b) => {
    const x = get(a);
    const y = get(b);
    return typeof x === "number" && typeof y === "number" ? x - y : byName(String(x), String(y));
  });
  return sort.dir === "desc" ? out.reverse() : out;
}

const HIDE: Record<NonNullable<Column<unknown>["hideBelow"]>, string> = { sm: "hidden sm:table-cell", md: "hidden md:table-cell", lg: "hidden lg:table-cell" };

// Replaces the hand-written tables. Sits inside a Card with padding="none". Under 640px each row becomes a small card.
export function Table<R>({ caption, columns, rows, rowKey, rowsArePeople = false, defaultSort, presorted = false, empty, loading, minWidth = 640 }: TableProps<R>) {
  const sortable = useMemo(() => sortableKeys(columns, rowsArePeople), [columns, rowsArePeople]);
  const [sort, setSort] = useState<Sort>(() => (presorted ? null : initialSort(columns, rowsArePeople, defaultSort)));
  const sorted = useMemo(() => sortRows(rows, columns, sort), [rows, columns, sort]);

  if (loading) return <div className="p-4"><Skeleton variant="table" rows={5} /></div>;
  if (rows.length === 0) return <>{empty ?? null}</>;

  const title = columns.find((c) => c.mobile === "title") ?? columns[0];
  const subtitle = columns.filter((c) => c.mobile === "subtitle");
  const meta = columns.filter((c) => c !== title && !subtitle.includes(c) && c.mobile !== "hidden");

  return (
    <>
      <div className="hidden overflow-x-auto sm:block">
        <table className="w-full text-body" style={{ minWidth }}>
          <caption className="sr-only">{caption}</caption>
          <thead className="bg-surface-2">
            <tr>
              {columns.map((c) => {
                const right = c.align === "right" || c.numeric;
                const on = sort?.key === c.key;
                return (
                  <th
                    key={c.key}
                    scope="col"
                    aria-sort={on ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}
                    className={`h-10 px-4 text-label font-medium uppercase tracking-[var(--tracking-label)] text-fg-muted ${right ? "text-right" : "text-left"} ${c.hideBelow ? HIDE[c.hideBelow] : ""}`}
                  >
                    {sortable.has(c.key) ? (
                      <button
                        type="button"
                        onClick={() => setSort((s) => ({ key: c.key, dir: s?.key === c.key && s.dir === "asc" ? "desc" : "asc" }))}
                        className={`ui-focus inline-flex items-center gap-1 rounded-[var(--radius-xs)] uppercase hover:text-fg ${on ? "text-fg" : ""}`}
                      >
                        {c.header}
                        {on && <Icon name={sort.dir === "asc" ? "chevron-up" : "chevron-down"} size={14} />}
                      </button>
                    ) : (
                      c.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => (
              <tr key={rowKey(r)} className="border-t border-line align-middle transition-colors hover:bg-[var(--surface-hover)]">
                {columns.map((c) => (
                  <td key={c.key} className={`h-[52px] px-4 py-3 ${c.align === "right" || c.numeric ? "text-right" : ""} ${c.numeric ? "tabular-nums" : ""} ${c.hideBelow ? HIDE[c.hideBelow] : ""}`}>
                    {c.cell(r)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul className="space-y-2 p-3 sm:hidden" aria-label={caption}>
        {sorted.map((r) => (
          <li key={rowKey(r)} className="rounded-control bg-surface-2 p-3">
            <div className="min-w-0">{title.cell(r)}</div>
            {subtitle.map((c) => (
              <div key={c.key} className="mt-1 text-small text-fg-muted">{c.cell(r)}</div>
            ))}
            {meta.length > 0 && (
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-small">
                {meta.map((c) => (
                  <div key={c.key} className="min-w-0">
                    <dt className="text-label uppercase tracking-[var(--tracking-label)] text-fg-muted">{c.header}</dt>
                    <dd className={`mt-0.5 min-w-0 ${c.numeric ? "tabular-nums" : ""}`}>{c.cell(r)}</dd>
                  </div>
                ))}
              </dl>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

// The name cell for people rows: avatar, name (the real link), and a muted second line.
export function NameCell({ href, name, sub, avatar }: { href?: string; name: string; sub?: ReactNode; avatar?: ReactNode }) {
  const inner = (
    <>
      {avatar}
      <span className="min-w-0">
        <span className="block truncate font-medium text-fg">{name}</span>
        {sub && <span className="block truncate text-small text-fg-muted">{sub}</span>}
      </span>
    </>
  );
  return href ? (
    <Link href={href} className="ui-focus group flex min-w-0 items-center gap-3 rounded-chip [&>span>span:first-child]:group-hover:underline">
      {inner}
    </Link>
  ) : (
    <span className="flex min-w-0 items-center gap-3">{inner}</span>
  );
}
