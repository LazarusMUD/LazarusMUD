import type { ReactNode } from "react";

/** A labelled meter. `kind` picks the skin's fill (hp, pool, xp). */
export function Bar({ label, value, valueSlot, percent, kind, thin, stat, title }: {
  label: ReactNode;
  value: string;
  /** Stands in for the value's text where the figure is a control (Original's Exp figure opens the time-to-level card). */
  valueSlot?: ReactNode;
  percent: number;
  kind: "hp" | "pool" | "xp";
  thin?: boolean;
  stat?: string;
  /** The value's full text on hover, where `value` is a short form (the phone strip's Exp). */
  title?: string;
}) {
  const pct = Math.max(0, Math.min(100, percent));
  return (
    <div data-stat={stat} title={title}>
      <div className="bar-l">
        {typeof label === "string" ? <span className="bar-n">{label}</span> : label} {valueSlot ?? <b>{value}</b>}
      </div>
      <div className={`track${thin ? " thin" : ""}`}>
        <div className={`fill ${kind}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
