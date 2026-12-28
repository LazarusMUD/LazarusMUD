// Yes/no confirms (console-confirm-modal, owner s417): `await ask("Ban 1.2.3.4?", { yes: "Ban" })` opens one modal built on
// the native <dialog> (focus trap, Esc, backdrop) and resolves true only on the yes button. It replaces window.confirm,
// which the installed iOS app shows as a bare system alert with the page's address for a title. `<AskHost/>` is mounted
// once by the shell; a second `ask` while one is open answers the first with false.
import { useEffect, useId, useRef, useSyncExternalStore, type ReactNode } from "react";

export type AskOptions = {
  /** The heading. Defaults to the yes label. */
  title?: string;
  /** The yes button: a verb (wording rule 9), like "Ban" or "Remove". Defaults to "Continue". */
  yes?: string;
  /** The no button. Defaults to "Cancel". */
  no?: string;
  /** "danger" (red yes button, the default) or "primary" for a change that is easy to undo. */
  kind?: "danger" | "primary";
};

type Pending = AskOptions & { id: number; body: ReactNode; resolve: (yes: boolean) => void };
let current: Pending | null = null;
let next = 1;
const subs = new Set<() => void>();
const emit = () => { for (const f of subs) f(); };

/** Ask a yes/no question in the console's modal. Resolves true on yes, false on no, Esc, or a newer question. */
export function ask(body: ReactNode, opts: AskOptions = {}): Promise<boolean> {
  current?.resolve(false);
  return new Promise<boolean>((resolve) => {
    const id = next++;
    current = { ...opts, id, body, resolve: (yes) => { if (current?.id === id) { current = null; emit(); } resolve(yes); } };
    emit();
  });
}

/** Answer the open question as its buttons do (the unit test drives it without a DOM). No-op when none is open. */
export function answerAsk(yes: boolean): void { current?.resolve(yes); }

/** The modal `ask` opens. Mount once. */
export function AskHost() {
  const q = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => current);
  const ref = useRef<HTMLDialogElement>(null);
  const yesRef = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (q && !d.open) { d.showModal?.(); yesRef.current?.focus(); }
    if (!q && d.open) d.close();
  }, [q]);
  const yes = q?.yes ?? "Continue";
  const kind = q?.kind ?? "danger";
  return (
    <dialog ref={ref} className="confirm ask" aria-labelledby={`${id}-t`} aria-describedby={`${id}-b`}
      // The close event comes after close() returns: when a second question follows at once (Stop Series, then "end the run
      // that is on?"), the dialog is already open again for it, and that late event must not answer it.
      onClose={() => { if (!ref.current?.open) q?.resolve(false); }} onCancel={() => q?.resolve(false)}>
      {q && (
        <>
          <h2 id={`${id}-t`}>{q.title ?? yes}</h2>
          <div id={`${id}-b`} className="confirm-body">{q.body}</div>
          <div className="actions">
            <button type="button" className="btn" onClick={() => q.resolve(false)}>{q.no ?? "Cancel"}</button>
            <button ref={yesRef} type="button" className={`btn ${kind}`} onClick={() => q.resolve(true)}>{yes}</button>
          </div>
        </>
      )}
    </dialog>
  );
}
