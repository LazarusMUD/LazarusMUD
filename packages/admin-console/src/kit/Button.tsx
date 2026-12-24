// Buttons. Wording rule 9: buttons are verbs. `ActionButton` runs something and shows its result in a small bubble right
// under the button (it stays mounted across re-renders, so a repaint never loses it); lines fade after 8 s (errors 15 s).
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import type { Say, SayExtra, SayKind } from "../lib/actions";
import { withLogsLink } from "./LogsLink";
import { Icon } from "./Icon";
import { ask } from "./Ask";

type Kind = "plain" | "primary" | "danger" | "warn";
type Props = ButtonHTMLAttributes<HTMLButtonElement> & { kind?: Kind };
export const Button = ({ kind = "plain", className, type = "button", ...p }: Props) =>
  <button type={type} {...p} className={`btn${kind === "plain" ? "" : ` ${kind}`}${className ? ` ${className}` : ""}`} />;

type Line = { id: number; text: string; kind: SayKind; extra?: SayExtra };

/** A result bubble's lines, and `say` to add one: each call to `begin()` opens a line that later `say`s update. */
export function useSay(): { lines: Line[]; begin: () => Say; clear: () => void } {
  const [lines, setLines] = useState<Line[]>([]);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const next = useRef(1);
  useEffect(() => () => { for (const t of timers.current.values()) clearTimeout(t); }, []);
  const begin = (): Say => {
    const id = next.current++;
    return (text, kind = "", extra) => {
      setLines((ls) => (ls.some((l) => l.id === id) ? ls.map((l) => (l.id === id ? { id, text, kind, extra } : l)) : [...ls, { id, text, kind, extra }]));
      clearTimeout(timers.current.get(id));
      if (kind !== "wait") timers.current.set(id, setTimeout(() => setLines((ls) => ls.filter((l) => l.id !== id)), kind === "err" ? 15000 : 8000));
    };
  };
  return { lines, begin, clear: () => setLines([]) };
}

export function Bubble({ lines, onClose }: { lines: Line[]; onClose: () => void }) {
  if (!lines.length) return null;
  return (
    <div className="bubble" role="status">
      <button type="button" className="x" aria-label="Close" onClick={onClose}><Icon name="x" size={14} /></button>
      {lines.map((l) => (
        <div key={l.id} className={`line ${l.kind}`}>
          {withLogsLink(l.text)}
          {l.extra && <> <Button onClick={l.extra.run}>{l.extra.label}</Button></>}
        </div>
      ))}
    </div>
  );
}

/**
 * A button that runs `run(say)` and shows what `say` reports under it. While `run` is pending the button is disabled.
 * `confirm` asks first in the console's modal (`confirmYes` names its yes button; use ConfirmTyped for a typed word).
 * `label`, on a button in a table row, names the row too ("Cancel Deletion of kel_t"): it starts with the visible words.
 */
export function ActionButton({ run, children, kind, disabled, confirm, confirmYes, title, label }: {
  run: (say: Say) => Promise<unknown> | unknown;
  children: ReactNode;
  kind?: Kind;
  disabled?: boolean;
  confirm?: string;
  confirmYes?: string;
  title?: string;
  label?: string;
}) {
  const { lines, begin, clear } = useSay();
  const [busy, setBusy] = useState(false);
  const click = async () => {
    if (confirm && !(await ask(confirm, { yes: confirmYes }))) return;
    setBusy(true);
    try {
      await run(begin());
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="act">
      <Button kind={kind} disabled={disabled || busy} onClick={() => void click()} title={title} aria-label={label}>{children}</Button>
      <Bubble lines={lines} onClose={clear} />
    </span>
  );
}

/** A row of buttons. */
export const Actions = ({ children }: { children?: ReactNode }) => <div className="actions">{children}</div>;
