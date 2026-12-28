// A table that turns into label/value cards on a phone (the old console's `table.cards` + data-l labels).
import { useMemo, useState, type ReactNode } from "react";
import { Icon } from "./Icon";

export interface Column<T> { key: string; head: ReactNode; label?: string; cell: (row: T) => ReactNode; wrap?: boolean; className?: string;
  /** Makes the column sortable: the value rows are ordered by (numbers numerically, text without regard to case; null last). */
  sort?: (row: T) => string | number | null }

export interface SortState { key: string; dir: "asc" | "desc" }

/** The rows ordered by a column. Equal values keep the `tie` order (e.g. by name) whichever way the column runs. */
export function sortRows<T>(rows: T[], col: Pick<Column<T>, "sort"> | undefined, dir: "asc" | "desc", tie?: (a: T, b: T) => number): T[] {
  const get = col?.sort;
  if (!get) return rows;
  const sign = dir === "asc" ? 1 : -1;
  const cmp = (a: T, b: T): number => {
    const x = get(a), y = get(b);
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1; // empty values last, either way
    const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), undefined, { sensitivity: "base", numeric: true });
    return c * sign;
  };
  return [...rows].sort((a, b) => cmp(a, b) || (tie ? tie(a, b) : 0));
}

/** A header press: a new column sorts up; the same column again reverses. */
export const nextSort = (cur: SortState, key: string): SortState => (cur.key === key ? { key, dir: cur.dir === "asc" ? "desc" : "asc" } : { key, dir: "asc" });

/** The sort a table remembered under `storageKey` (none when storage is blocked or holds nothing usable). */
export function loadSort(storageKey: string): SortState {
  if (!storageKey) return { key: "", dir: "asc" };
  try {
    const v = JSON.parse(localStorage.getItem(storageKey) ?? "null") as SortState | null;
    if (v && typeof v.key === "string" && (v.dir === "asc" || v.dir === "desc")) return v;
  } catch { /* storage blocked: start unsorted */ }
  return { key: "", dir: "asc" };
}

/** A table's sort, remembered in the browser under its own key. Give `rows` and `sortProps` to the table. With no sort
 *  chosen the rows keep the order they came in. */
export function useSort<T>(storageKey: string, columns: Column<T>[], rows: T[], tie?: (a: T, b: T) => number): { rows: T[]; sortProps: { sort: SortState; onSort: (key: string) => void } } {
  const [sort, setSort] = useState<SortState>(() => loadSort(storageKey));
  const onSort = (key: string) => setSort((cur) => {
    const n = nextSort(cur, key);
    if (storageKey) try { localStorage.setItem(storageKey, JSON.stringify(n)); } catch { /* not remembered */ }
    return n;
  });
  const col = columns.find((c) => c.key === sort.key);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const sorted = useMemo(() => sortRows(rows, col, sort.dir, tie), [rows, sort.key, sort.dir]);
  return { rows: sorted, sortProps: { sort, onSort } };
}

/** What a table component does with its sort props: `sortKey` makes the table keep its own sort (remembered under that key);
 *  a caller that sorts the rows itself passes `sort` and `onSort` instead. With neither, headers are plain. */
export function useTableSort<T>(p: { sortKey?: string; sort?: SortState; onSort?: (key: string) => void; columns: Column<T>[]; rows: T[]; tie?: (a: T, b: T) => number }): { rows: T[]; sort?: SortState; onSort?: (key: string) => void } {
  const own = useSort(p.sortKey ?? "", p.columns, p.rows, p.tie);
  if (p.onSort) return { rows: p.rows, sort: p.sort, onSort: p.onSort };
  if (p.sortKey) return { rows: own.rows, ...own.sortProps };
  return { rows: p.rows };
}

/** The header cells of a table: a plain cell, or (for a column with `sort`) a button that sorts by it. */
export function HeadCells<T>({ columns, sort, onSort }: { columns: Column<T>[]; sort?: SortState; onSort?: (key: string) => void }) {
  return <>{columns.map((c) => {
    if (!c.sort || !onSort) return <th key={c.key}>{c.head}</th>;
    const on = sort?.key === c.key;
    return (
      <th key={c.key} aria-sort={on ? (sort!.dir === "asc" ? "ascending" : "descending") : "none"}>
        <button type="button" className="sorthead" onClick={() => onSort(c.key)}>{c.head}<span aria-hidden="true" className="sortarrow">{on && <Icon name={sort!.dir === "asc" ? "up" : "down"} size={12} />}</span></button>
      </th>
    );
  })}</>;
}

/**
 * SYS-platform-beta/console-sort-phone (owner s507: reuse the sort that is already there): on a phone the table header is
 * hidden (rows become cards), so the same header labels show as one line above the cards. Tap one to sort by it, tap it
 * again to reverse, as on a wide screen. CSS shows it only at phone width.
 */
const colName = <T,>(c: Column<T>): string => c.label ?? (typeof c.head === "string" ? c.head : c.key);
export function PhoneSort<T>({ columns, sort, onSort }: { columns: Column<T>[]; sort?: SortState; onSort?: (key: string) => void }) {
  const cols = columns.filter((c) => c.sort);
  if (!onSort || cols.length === 0) return null;
  return (
    <div className="phone-sort" role="group" aria-label="Sort by">
      {cols.map((c) => {
        const on = c.key === sort?.key;
        return <button key={c.key} type="button" className={`phone-head${on ? " on" : ""}`} aria-pressed={on} onClick={() => onSort(c.key)}>
          {colName(c)}<span aria-hidden="true" className="sortarrow">{on && <Icon name={sort!.dir === "asc" ? "up" : "down"} size={12} />}</span></button>;
      })}
    </div>
  );
}

export interface SortProps<T> {
  /** Makes the table keep its own sort, remembered in the browser under this key (columns with a `sort` get button headers). */
  sortKey?: string;
  /** Equal values keep this order whichever way a column runs. */
  tie?: (a: T, b: T) => number;
  /** Or: the caller sorts `rows` itself and passes the sorted column and what to do when a header is pressed. */
  sort?: SortState;
  onSort?: (key: string) => void;
}

export function DataTable<T>(props: SortProps<T> & {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T, i: number) => string | number;
  empty?: ReactNode;
  className?: string;
}) {
  const { columns, rowKey, empty, className } = props;
  const { rows, sort, onSort } = useTableSort(props);
  return (
    <div className="table-box">
      <PhoneSort columns={columns} sort={sort} onSort={onSort} />
      <table className={`cards${className ? ` ${className}` : ""}`}>
        <thead><tr><HeadCells columns={columns} sort={sort} onSort={onSort} /></tr></thead>
        <tbody>
          {rows.length === 0
            ? <tr><td colSpan={columns.length} className="muted">{empty ?? "Nothing yet."}</td></tr>
            : rows.map((r, i) => (
              <tr key={rowKey(r, i)}>
                {columns.map((c) => (
                  <td key={c.key} data-l={c.label ?? (typeof c.head === "string" ? c.head : undefined)} className={[c.wrap ? "wrap" : "", c.className ?? ""].join(" ").trim() || undefined}>{c.cell(r)}</td>
                ))}
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  );
}

/** A long list shown a page at a time (owner s411: no list that grows without end). `shown` rows, then a Show More button
 *  that names how many are left; `reset` puts it back to the first page (a new filter or a reload). */
export function usePaged<T>(rows: T[], size = 10): { shown: T[]; more: ReactNode } {
  const [n, setN] = useState(size);
  const shown = rows.slice(0, n);
  const left = rows.length - shown.length;
  const more = left > 0
    ? <div className="row show-more"><button type="button" className="btn" onClick={() => setN(n + size)}>
        {`Show ${Math.min(size, left)} More`}</button><span className="small muted">{`${shown.length} of ${rows.length} shown`}</span></div>
    : null;
  return { shown, more };
}
