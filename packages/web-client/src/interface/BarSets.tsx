import { useEffect, useRef, useState, type FormEvent } from "react";
import { useEscapeLayer } from "../components/escapeLayer.js";
import { useOpenActionsEditor } from "../actions/useActionLayout.js";
import { addSet, MAX_SETS, removeSet, renameSet, SET_NAME_MAX, setList, setNameFree, setShown, showSet, type Bars } from "./bars.js";
import "./barSets.css";

/**
 * SYS-platform-beta/v15-bar-sets-pages slice 2 (owner picks s733 on the Bar Sets pick page: A, Set key yes, P2, N1). A Bar Set is
 * a whole copy of the Action Bars with the player's name for it; only the player switches (AB4 A), and switching sends nothing.
 * With one set nothing about sets shows outside Settings. Here: the switch in the Action Bars head (A), the row in Settings'
 * Action Bars where sets are made, named and removed, and the phone's list under More (P2). Set keys are `slotKinds.ts`.
 */

const Layers = () => (
  <svg className="lz-set-ic" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
    <path d="M7 1.5 12.5 4.5 7 7.5 1.5 4.5Z M1.5 7 7 10 12.5 7 M1.5 9.5 7 12.5 12.5 9.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
  </svg>
);
const Chev = () => <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>;
const Tick = () => <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 6.5 5 9 9.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.8" /></svg>;

const shownName = (b: Bars) => setList(b).find((x) => x.id === setShown(b))!.name;

/** A (desktop): the shown set's name in the Action Bars head; a menu of the sets under it. Null with one set. */
export function SetMenu({ bars, update }: { bars: Bars; update(next: Bars): void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  const openEditor = useOpenActionsEditor();
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", down);
    return () => document.removeEventListener("pointerdown", down);
  }, [open]);
  useEscapeLayer(() => setOpen(false), { open, ref: root, focus: false }); // the topmost layer closes on Esc (escapeLayer.ts)
  const sets = setList(bars);
  if (sets.length < 2) return null;
  const shown = setShown(bars);
  return (
    <span className="lz-set-menu-wrap" ref={root}>
      <button type="button" className="lz-bar-tool lz-set-btn" aria-haspopup="menu" aria-expanded={open} aria-label={`Bar Set: ${shownName(bars)}`}
        title="Switch to another Bar Set" onClick={() => setOpen(!open)}>
        <Layers />{shownName(bars)}<Chev />
      </button>
      {open && (
        <div className="lz-set-menu" role="menu" aria-label="Bar Sets">
          {sets.map((x) => (
            <button key={x.id} type="button" role="menuitemradio" aria-checked={x.id === shown} className="lz-set-item"
              onClick={() => { update(showSet(bars, x.id)); setOpen(false); }}>
              <span className="lz-set-tick">{x.id === shown && <Tick />}</span>{x.name}
            </button>
          ))}
          {openEditor && (
            <>
              <div className="lz-set-sep" role="separator" />
              <button type="button" role="menuitem" className="lz-set-item quiet" onClick={() => { setOpen(false); openEditor(); }}>
                <span className="lz-set-tick" />Edit Bar Sets
              </button>
            </>
          )}
        </div>
      )}
    </span>
  );
}

/** Settings, Action Bars: which set is shown (and so edited), and New Set, Copy Set, Rename, Remove Set. Always shown there. */
export function SetsRow({ bars, update }: { bars: Bars; update(next: Bars): void }) {
  const [mode, setMode] = useState<"idle" | "rename" | "remove">("idle");
  const [name, setName] = useState("");
  const sets = setList(bars);
  const shown = setShown(bars);
  const full = sets.length >= MAX_SETS;
  useEffect(() => setMode("idle"), [shown]);
  const rename = (e: FormEvent) => {
    e.preventDefault();
    if (!setNameFree(bars, shown, name)) return;
    update(renameSet(bars, shown, name));
    setMode("idle");
  };
  if (mode === "rename") {
    const taken = name.trim() !== "" && !setNameFree(bars, shown, name);
    return (
      <form className="lz-sets-row" aria-label="Rename Bar Set" onSubmit={rename}>
        <label className="lz-sets-label">Name <input value={name} maxLength={SET_NAME_MAX} autoFocus autoComplete="off" spellCheck={false} onChange={(e) => setName(e.target.value)} /></label>
        <button type="submit" className="lz-bar-tool" disabled={!setNameFree(bars, shown, name)}>Save</button>
        <button type="button" className="lz-bar-tool" onClick={() => setMode("idle")}>Cancel</button>
        {taken && <span className="lz-sets-note" role="status">Name taken</span>}
      </form>
    );
  }
  if (mode === "remove") {
    return (
      <div className="lz-sets-row" role="group" aria-label="Remove Bar Set">
        <span className="lz-sets-note warn" role="status">Remove {shownName(bars)} and every key on it?</span>
        <button type="button" className="lz-bar-tool" onClick={() => { update(removeSet(bars, shown)); setMode("idle"); }}>Remove Set</button>
        <button type="button" className="lz-bar-tool" onClick={() => setMode("idle")}>Cancel</button>
      </div>
    );
  }
  return (
    <div className="lz-sets-row" role="group" aria-label="Bar Sets">
      <label className="lz-sets-label">Bar Set
        <select value={shown} onChange={(e) => update(showSet(bars, e.target.value))} disabled={sets.length < 2}>
          {sets.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
      </label>
      {sets.length > 1 && <span className="lz-sets-note">Active</span>}
      <button type="button" className="lz-bar-tool" onClick={() => { setName(shownName(bars)); setMode("rename"); }}>Rename</button>
      <button type="button" className="lz-bar-tool" disabled={full} title={full ? `Up to ${MAX_SETS} sets` : "Two empty bars"} onClick={() => update(addSet(bars, "empty"))}>New Set</button>
      <button type="button" className="lz-bar-tool" disabled={full} title={full ? `Up to ${MAX_SETS} sets` : `Same keys as ${shownName(bars)}`} onClick={() => update(addSet(bars, "copy"))}>Copy Set</button>
      {sets.length > 1 && <button type="button" className="lz-bar-tool" onClick={() => setMode("remove")}>Remove Set</button>}
    </div>
  );
}

/** P2 (phone): the Bar Sets list under More; a tap shows that set. Null with one set. */
export function PhoneSetList({ bars, update }: { bars: Bars; update(next: Bars): void }) {
  const sets = setList(bars);
  if (sets.length < 2) return null;
  const shown = setShown(bars);
  return (
    <div className="lz-set-list" role="radiogroup" aria-label="Bar Sets">
      {sets.map((x) => (
        <button key={x.id} type="button" role="radio" aria-checked={x.id === shown} className={`lz-set-row${x.id === shown ? " on" : ""}`}
          onClick={() => update(showSet(bars, x.id))}>
          <span className="lz-set-tick">{x.id === shown && <Tick />}</span>{x.name}{x.id === shown && <small>Shown</small>}
        </button>
      ))}
    </div>
  );
}

export { Layers as SetIcon };
