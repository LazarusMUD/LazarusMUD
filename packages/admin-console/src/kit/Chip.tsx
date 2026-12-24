import type { ReactNode } from "react";

export type Tone = "ok" | "warn" | "bad" | "accent";
/** Status as a short chip: one word, then the detail (wording rule 8). */
export function Chip({ tone, title, children, onClick, className }: { tone?: Tone; title?: string; children?: ReactNode; onClick?: () => void; className?: string }) {
  const cls = `chip${tone ? ` ${tone}` : ""}${className ? ` ${className}` : ""}`;
  return onClick
    ? <button type="button" className={`${cls} as-button`} title={title} onClick={onClick}>{children}</button>
    : <span className={cls} title={title}>{children}</span>;
}

/** A count badge beside a nav item. */
export const Badge = ({ n, title, tone }: { n: number; title?: string; tone?: Tone }) =>
  n > 0 ? <span className={`badge${tone ? ` ${tone}` : ""}`} title={title}>{n}</span> : null;
