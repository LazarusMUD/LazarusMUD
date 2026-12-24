import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useEscapeLayer } from "../components/escapeLayer.js";
import { askDigit, type AskChoice } from "./slotKinds.js";
import "./actionBars.css";

/**
 * The "who" list a cast opens (v15-slot-editor-redesign "Ask each time"): You first, then who is here; a pick sends that one line.
 * Shared by the Action Bars' keys and the Spell Book's Cast (spellbook-cast-choose-target). One list per character.
 */

/**
 * v15-bar-live-states: the line each character's last key press sent, so a cast refusal answering exactly that line
 * (`GameState.castRefusal.after`) shows under that key, until the next command.
 */
const lastSent = new Map<string, { key: string; sent: string }>();
export const sentOf = (owner: string) => lastSent.get(owner);
/** Exported for the render tests (a press is what calls it in play). */
export const noteSent = (owner: string, key: string, line: string): void => { lastSent.set(owner, { key, sent: line.trim() }); };

const askOpen = new Map<string, { key: string; choices: AskChoice[] }>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((f) => f());
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export function openAsk(owner: string, key: string, choices: AskChoice[]): void {
  askOpen.set(owner, { key, choices });
  notify();
}
export function closeAsk(owner: string): void {
  if (askOpen.delete(owner)) notify();
}
export const askOf = (owner: string) => askOpen.get(owner) ?? null;
export const useAsk = (owner: string) => useSyncExternalStore(subscribe, () => askOf(owner), () => null);
/** A pick from an Ask list (a click, a tap or its number key): close it and send that one line. */
export function pickAsk(owner: string, at: string, c: AskChoice, send: (line: string) => void): void {
  closeAsk(owner);
  noteSent(owner, at, c.send);
  send(c.send);
}

/** "Ask each time": the short list above the key (You first, then who is here); a pick sends that one line. Each choice shows
 * its number key (1-9, 0) on a desktop; a phone has no keyboard, so no numbers (`inline`: the bar's own row; `touch`: the floating list, a finger tall). On a desktop the list floats
 * above the pressed key outside the panel (`row`: the bar row it belongs to, or the Cast button), so a panel's edge never clips it. */
export function AskList({ owner, at, choices, send, inline = false, touch = false, row }: { owner: string; at: string; choices: AskChoice[]; send(line: string): void; inline?: boolean; touch?: boolean; row?: HTMLElement | null }) {
  const askRef = useRef<HTMLSpanElement>(null);
  useEscapeLayer(() => closeAsk(owner), { ref: askRef, focus: false }); // the topmost layer closes on Esc (escapeLayer.ts)
  const list = (
    <span ref={askRef} className={`lz-ask${inline ? " inline" : touch ? " touch" : ""}`} role="menu" aria-label="Cast it on">
      {choices.map((c, i) => (
        <button key={c.label} type="button" role="menuitem" className="lz-ask-choice" autoFocus={i === 0} aria-keyshortcuts={askDigit(i) ?? undefined} onClick={(e) => { e.stopPropagation(); pickAsk(owner, at, c, send); }}>
          {!inline && !touch && askDigit(i) && <kbd className="lz-ask-num" aria-hidden="true">{askDigit(i)}</kbd>}{c.label}
        </button>
      ))}
      <button type="button" role="menuitem" className="lz-ask-choice" onClick={(e) => { e.stopPropagation(); closeAsk(owner); }}>Cancel</button>
    </span>
  );
  return inline ? list : <AskFloat owner={owner} at={at} row={row ?? null}>{list}</AskFloat>;
}

/** The floating Ask list's place: fixed, its bottom edge just above the pressed key; where that has no room (the Spell Book's upper
 * rows) under it, and scrolling inside itself if neither side holds it all. Always inside the window. */
function AskFloat({ owner, at, row, children }: { owner: string; at: string; row: HTMLElement | null; children: ReactNode }) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [place, setPlace] = useState<CSSProperties | null>(null);
  useLayoutEffect(() => {
    const index = Number(at.split("#")[1] ?? 0);
    const key = row?.querySelector(`[data-slot="${index + 1}"]`) ?? row;
    if (!key) return;
    const r = key.getBoundingClientRect();
    const w = el?.offsetWidth ?? 0;
    const h = el?.offsetHeight ?? 0;
    const left = Math.max(4, Math.min(r.left, window.innerWidth - w - 4));
    const above = r.top - 8;
    const below = window.innerHeight - r.bottom - 8;
    const held = (room: number) => (h > room ? { maxHeight: room } : {});
    setPlace(h <= above || above >= below ? { left, bottom: window.innerHeight - r.top + 4, ...held(above) } : { left, top: r.bottom + 4, ...held(below) });
  }, [el, row, at]);
  useEffect(() => {
    // A scroll of something holding the key, or a resize, moves the key out from under the list: close it rather than float it
    // in the wrong place. Other scrolls (the terminal as game text arrives) leave it be.
    const moved = (e: Event) => { if (e.target === document || (e.target instanceof Node && row !== null && e.target.contains(row))) closeAsk(owner); };
    const resized = () => closeAsk(owner);
    window.addEventListener("scroll", moved, true);
    window.addEventListener("resize", resized);
    return () => { window.removeEventListener("scroll", moved, true); window.removeEventListener("resize", resized); };
  }, [row, owner]);
  if (typeof document === "undefined") return <>{children}</>;
  return createPortal(
    <div ref={setEl} className="lz-ask-float" data-scroll="" style={{ ...(place ?? { left: 0, bottom: 0 }), ...(place?.maxHeight ? { overflowY: "auto" } : {}) }}>{children}</div>,
    document.body,
  );
}

