// A card: a titled panel with its ? (required: owner s411, every card explains itself), an optional status chip, one
// line saying what it does (wording rule 6), the body, and an optional footer of actions.
import { Children, type CSSProperties, type ReactNode } from "react";
import { HelpButton, type HelpEntry } from "./Help";
import { cardId } from "../lib/option-search";

export function Card(props: {
  title: ReactNode;
  /** The ? popover. The aria label reads "About <about>" (defaults to the title when it is plain text). */
  help: HelpEntry;
  about?: string;
  status?: ReactNode;
  hint?: ReactNode;
  footer?: ReactNode;
  /** Defaults to `cardId(title)` for a plain-text title, so the console search (lib/option-search.ts) can scroll to it. */
  id?: string;
  className?: string;
  /** SYS-platform-beta/console-instant-reads: true before the card's first answer. The body becomes a skeleton (owner
   *  s507: never an empty card); once there is data, a reload keeps showing it. */
  loading?: boolean;
  children?: ReactNode;
}) {
  const about = props.about ?? (typeof props.title === "string" ? props.title.toLowerCase() : "this card");
  return (
    <section className={`card${props.className ? ` ${props.className}` : ""}`} id={props.id ?? (typeof props.title === "string" ? cardId(props.title) : undefined)}>
      <div className="card-head">
        <h2>{props.title}</h2>
        {props.status}
        <span className="grow" />
        <HelpButton help={props.help} about={about} />
      </div>
      {props.hint && <p className="hint">{props.hint}</p>}
      {props.loading ? <Skeleton /> : props.children}
      {props.footer && <div className="card-foot">{props.footer}</div>}
    </section>
  );
}

/** Grey bars where a card's content will be, while its first read is on its way (`Card loading`). */
export const Skeleton = ({ lines = 3 }: { lines?: number }) => (
  <div className="skeleton" role="status" aria-label="Loading">{Array.from({ length: lines }, (_, i) => <span key={i} />)}</div>
);

/** A page: its title, one line under it, and its cards. */
export function Page({ title, hint, children, wide }: { title: string; hint?: ReactNode; children?: ReactNode; wide?: boolean }) {
  return (
    <div className={`page${wide ? " wide" : ""}`}>
      <div className="page-head">
        <h1>{title}</h1>
        {hint && <p className="hint">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

/** Cards side by side when there is room. */
/** Cards side by side. A card with a wide table goes in `<Wide>`, which spans the whole row. */
export const Grid = ({ children }: { children?: ReactNode }) => <div className="grid">{children}</div>;
export const Wide = ({ children }: { children?: ReactNode }) => <div className="span-all">{children}</div>;

/** A small heading inside a card. */
export const Sub = ({ children }: { children?: ReactNode }) => <h3>{children}</h3>;

/** An Overview tile: a label with its ?, a value, and an optional link to the page that owns it. */
export function Tile({ label, help, value, sub, onOpen, tone }: { label: string; help: HelpEntry; value: ReactNode; sub?: ReactNode; onOpen?: () => void; tone?: "ok" | "warn" | "bad" }) {
  return (
    <div className={`tile${tone ? ` ${tone}` : ""}`}>
      <div className="k"><span>{label}</span><HelpButton help={help} about={`${label.toLowerCase()} tile`} /></div>
      {onOpen ? <button type="button" className="v link" onClick={onOpen}>{value}</button> : <div className="v">{value}</div>}
      {sub && <div className="s">{sub}</div>}
    </div>
  );
}

/** Columns on a wide screen: the most (up to 6) that never leave one tile alone on the last row. */
export const tileColumns = (n: number): number => {
  if (n <= 6) return Math.max(n, 1);
  for (const c of [6, 5, 4, 3]) if (n % c !== 1) return c;
  return 6;
};
/** The status tiles, in rows that fill the width: the last row's tiles stretch to share it (console.css `.tiles`). */
export const Tiles = ({ children }: { children?: ReactNode }) => (
  <div className="tiles" style={{ "--cols": tileColumns(Children.toArray(children).length) } as CSSProperties}>{children}</div>
);
