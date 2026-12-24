// A danger button that asks the sysop to type a word before it runs (the old console's confirmTyped, as a dialog
// instead of window.prompt, so it reads like the rest of the console and works in the installed app).
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Button } from "./Button";

/** `rowLabel`, on a button in a table row, names the row too ("Erase kel_t now, for good"). */
export function ConfirmTyped({ label, word, warning, run, kind = "danger", disabled, rowLabel }: {
  label: ReactNode;
  rowLabel?: string;
  word: string;
  warning: ReactNode;
  run: () => Promise<unknown> | unknown;
  kind?: "danger" | "primary" | "plain";
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal?.();
    if (!open && d.open) d.close();
  }, [open]);
  const ok = typed.trim().toLowerCase() === word.toLowerCase();
  const go = async () => {
    if (!ok) return;
    setOpen(false);
    setTyped("");
    await run();
  };
  return (
    <>
      <Button kind={kind} disabled={disabled} onClick={() => setOpen(true)} aria-label={rowLabel}>{label}</Button>
      <dialog ref={ref} className="confirm" aria-labelledby={`${id}-t`} onClose={() => setOpen(false)}>
        <h2 id={`${id}-t`}>{label}</h2>
        <div className="confirm-body">{warning}</div>
        <label htmlFor={`${id}-w`}>Type <b>{word}</b> to confirm.</label>
        <input id={`${id}-w`} className="in" value={typed} placeholder={word} autoComplete="off"
          onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void go(); }} />
        <div className="actions">
          <Button onClick={() => { setOpen(false); setTyped(""); }}>Cancel</Button>
          <Button kind={kind === "plain" ? "primary" : kind} disabled={!ok} onClick={() => void go()}>{label}</Button>
        </div>
      </dialog>
    </>
  );
}
