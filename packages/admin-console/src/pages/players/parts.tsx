// Small pieces the Players pages share: a table whose rows can be picked, a load error line, and the lines an action
// reports when one button runs several verbs. (Not a page: it has no `help`.)
import type { ReactNode } from "react";
import type { Say, SayExtra, SayKind } from "../../lib/actions";
import { Button, HeadCells, Skeleton, PhoneSort, sortRows, nextSort, toast, useTableSort, type Column, type SortProps, type SortState, ErrorLine } from "../../kit";
import "../../styles/players.css";

export type Col<T> = Column<T>;
export { sortRows, nextSort, type SortState };

/** DataTable with a row that can be clicked (the old `table.clickable`) and one that shows as picked (`tr.sel`). */
export function RowTable<T>(props: SortProps<T> & {
  columns: Col<T>[];
  rows: T[];
  rowKey: (row: T) => string | number;
  empty?: ReactNode;
  onRow?: (row: T) => void;
  picked?: (row: T) => boolean;
  /** True before the first read answers: a skeleton stands where the table will be (owner s507). */
  loading?: boolean;
}) {
  const { columns, rowKey, empty, onRow, picked } = props;
  const { rows, sort, onSort } = useTableSort(props);
  if (props.loading) return <Skeleton />;
  return (
    <div className="table-box">
      <PhoneSort columns={columns} sort={sort} onSort={onSort} />
      <table className={`cards rowtable${onRow ? " clickable" : ""}`}>
        <thead><tr><HeadCells columns={columns} sort={sort} onSort={onSort} /></tr></thead>
        <tbody>
          {rows.length === 0
            ? <tr><td colSpan={columns.length} className="muted">{empty ?? "Nothing yet."}</td></tr>
            : rows.map((r) => (
              <tr key={rowKey(r)} className={[onRow ? "pick" : "", picked?.(r) ? "sel" : ""].join(" ").trim() || undefined} onClick={onRow ? () => onRow(r) : undefined}>
                {columns.map((c) => (
                  <td key={c.key} data-l={c.label ?? (typeof c.head === "string" ? c.head : undefined)} className={c.wrap ? "wrap" : undefined}>{c.cell(r)}</td>
                ))}
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  );
}

/** A load that failed, in red, under the card's hint (kit `ErrorLine`). */
export const LoadError = ({ error }: { error: string | undefined }) => <ErrorLine text={error} />;

export interface ResultLine { id: string; text: string; kind: SayKind; extra?: SayExtra }

/** The lines for several actions run by one button. Each action gets its own `Say`. */
export function LineList({ lines }: { lines: ResultLine[] }) {
  if (!lines.length) return null;
  return (
    <div className="lines" role="status">
      {lines.map((l) => (
        <div key={l.id} className={`line ${l.kind}`}>
          {l.text}
          {l.extra && <> <Button onClick={l.extra.run}>{l.extra.label}</Button></>}
        </div>
      ))}
    </div>
  );
}

/** A `Say` that writes into a keyed list (see LineList). */
export const sayInto = (set: (f: (ls: ResultLine[]) => ResultLine[]) => void, id: string): Say => (text, kind = "", extra) =>
  set((ls) => (ls.some((l) => l.id === id) ? ls.map((l) => (l.id === id ? { id, text, kind, extra } : l)) : [...ls, { id, text, kind, extra }]));

/** For actions with no button bubble (ConfirmTyped runs): the result as a toast. */
export const toastSay: Say = (text, kind = "", extra) => {
  if (kind === "wait" && !extra) return;
  toast(text, kind === "err");
};
