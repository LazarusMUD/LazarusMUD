import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import { levelTimes, type LevelTime } from "@lazarus/automation/model/stream/rates";
import { useEscapeLayer } from "../components/escapeLayer.js";
import { useScreenSocket } from "../interface/screen.js";
import { armQuietExp, EXP_TABLE_COMMAND } from "../stream/quietExp.js";
import { xpBar } from "./character.js";

/**
 * The time-to-level card, one component for both interfaces (SYS-platform-beta/vellum-gap-exp-time-to-level, owner s807;
 * SYS-platform-beta/original-exp-time-to-level-card). It lists the next levels up to the levels the server lets a character bank
 * (at most five): the experience still to earn for each, from the game's own `? exp` table (asked quietly, stream/quietExp.ts),
 * and the time at the recent rate (rates.ts `levelTimes`, the rate Original's Exp bar uses). With levels banked it says how many
 * are ready to train. Lazarus opens it from the Exp figure (vellum/BookCues.tsx `ExpCue`), Original from the Exp bar's figure.
 */

/** The levels the card lists, and whether the `? exp` table still lacks one of them (the card asks for it then). */
export function expCardRows(state: GameState, now: number): { rows: LevelTime[]; missing: boolean } {
  const bank = state.serverOptions?.levelBank ?? 3;
  const rows = levelTimes(state, state.expTable, bank, now);
  return { rows, missing: rows.length < Math.min(Math.max(1, bank), 5) };
}

/** One quiet `? exp` per level while the card is open and the table lacks a level it lists (the table covers the next five). */
export function useQuietExpTable(open: boolean, missing: boolean, level: number, send: (command: string) => void): void {
  const ws = useScreenSocket();
  const asked = useRef<number | null>(null);
  useEffect(() => {
    if (!open || !missing || !ws || ws.readyState !== WebSocket.OPEN || asked.current === level) return;
    asked.current = level;
    armQuietExp(ws);
    send(EXP_TABLE_COMMAND);
  }, [open, missing, ws, send, level]);
}

/** A row's time: "Ready to train" once earned, the time at the recent rate, or "—" with no rate yet (the Session card's word). */
const etaWords = (eta: string | null): string => (eta === "ready" ? "Ready to train" : eta ?? "—");

/** The card itself: the levels banked, then a row per level, then a word while there is no rate yet. `className` places it. */
export function ExpCard({ state, rows, className = "vl-card vl-xpcard", style }: {
  state: GameState;
  rows: LevelTime[];
  className?: string;
  style?: React.CSSProperties;
}) {
  const xp = xpBar(state);
  const noRate = rows.some((r) => r.eta === null);
  return (
    <div className={className} style={style} role="dialog" aria-label="Time to Level">
      <span className="vl-head xpc-head">Time to Level</span>
      {xp.banked && <p className="xpc-bank">{xp.text}</p>}
      <dl className="kv">
        {rows.map((r) => (
          <XpRow key={r.level} row={r} />
        ))}
        {rows.length === 0 && (
          <>
            <dt>Level {state.level + 1}</dt>
            <dd>—</dd>
          </>
        )}
      </dl>
      {noRate && <p className="xpc-note">Earn exp to see times</p>}
    </div>
  );
}

function XpRow({ row }: { row: LevelTime }) {
  return (
    <>
      <dt>Level {row.level}</dt>
      <dd>{row.toGo > 0 ? <><span className="xpc-togo">{row.toGo.toLocaleString("en-US")} exp</span> · </> : null}{etaWords(row.eta)}</dd>
    </>
  );
}

/**
 * Original's Exp figure (SYS-platform-beta/original-exp-time-to-level-card, owner s807): the bar's value is the card's control,
 * on the computer's panel and the phone strip alike; the inline time stays in the value. The panels clip their overflow, so the
 * card opens in a fixed layer under the figure, kept on screen (as the avatar picks, character.tsx `PanelAvatar`).
 */
export function ExpFigure({ state, send, value, now }: { state: GameState; send(command: string): void; value: string; now: number }) {
  const [at, setAt] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const open = at !== null;
  useEffect(() => {
    if (!open) return;
    const press = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!btn.current?.contains(t) && !card.current?.contains(t)) setAt(null);
    };
    document.addEventListener("pointerdown", press);
    return () => document.removeEventListener("pointerdown", press);
  }, [open]);
  useEscapeLayer(() => setAt(null), { open, ref: card, focus: false }); // the topmost layer closes on Esc (escapeLayer.ts)
  const { rows, missing } = open ? expCardRows(state, now) : { rows: [], missing: false }; // the bar re-renders every tick
  useQuietExpTable(open, missing, state.level, send);
  const toggle = () => {
    if (open) return setAt(null);
    const r = btn.current!.getBoundingClientRect();
    // cap: screen  the card's 280 px (layout.css .xp-card) and an 8 px margin keep it on screen, right-aligned to the figure
    const left = Math.max(8, Math.min(r.right - 280, window.innerWidth - 288));
    // Under the figure on the computer's panel; above it on the phone strip, which sits low on the screen.
    setAt(r.bottom > window.innerHeight / 2 ? { left, bottom: window.innerHeight - r.top + 6 } : { left, top: r.bottom + 6 });
  };
  return (
    <>
      <button ref={btn} type="button" className="bar-v" aria-expanded={open} title="Time to Level" onClick={toggle}>
        <b>{value}</b>
      </button>
      {at &&
        createPortal(
          <div ref={card}>
            <ExpCard state={state} rows={rows} className="xp-card" style={at} />
          </div>,
          document.body,
        )}
    </>
  );
}
