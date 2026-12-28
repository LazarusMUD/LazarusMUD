import { useEffect, useRef, useState } from "react";
import { useEscapeLayer } from "../../components/escapeLayer.js";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import { gameNow } from "@lazarus/automation/model/gameClock";
import { windowTally } from "@lazarus/automation/nav/loopWindow";
import { Icon } from "../../components/Icon.js";
import { useNow } from "../../hooks/useNow.js";
import { useTravelContext } from "../../nav/travelContext.js";
import { OnlineList, SessionModule, formatDuration, xpPerHour } from "../../modules/social.js";
import { ExpCard, expCardRows, useQuietExpTable } from "../../modules/expCard.js";
import type { ModuleProps } from "../../modules/types.js";

/**
 * vellum-parity-leaves, owner picks round 2 (s781, page Rnx9GikC2XukVLMErJACc7): where the 1.5 screen's Session and Online live in
 * the book. Session A: time played at the Exp line's end, a click opens the Session figures; while a loop runs the loop's exp/hr
 * takes its place (the card adds This Loop, as SessionModule does). Online B: a people icon and the count in the running head; a
 * click opens the Online list (search past WHO_SEARCH_MIN names, as the 1.5 list).
 */

/** Open/closed for a small card: Escape or a press outside closes it. */
function useCard(): [boolean, (open: boolean) => void, React.RefObject<HTMLSpanElement | null>] {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const press = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("pointerdown", press);
    return () => window.removeEventListener("pointerdown", press);
  }, [open]);
  useEscapeLayer(() => setOpen(false), { open, ref: root, focus: false }); // the topmost layer closes on Esc (escapeLayer.ts)
  return [open, setOpen, root];
}

/** The cue's words: the loop's exp/hr while a loop runs, else time played. */
export function sessionCueText(state: GameState, now: number, loopRate: string | null): string {
  return loopRate !== null ? `Loop: ${loopRate} exp/hr` : formatDuration(now - state.sessionStartTime);
}

export function SessionCue(props: ModuleProps & { first?: boolean }) {
  const { state } = props;
  const now = useNow(1000, gameNow);
  const loop = useTravelContext()?.loopStats;
  const lap = loop?.onLoop ? windowTally(loop.window, state) : null;
  const [open, setOpen, root] = useCard();
  useEffect(() => { if (props.first) setOpen(true); }, [props.first, setOpen]);
  return (
    <span className="vl-cuewrap" ref={root}>
      <button type="button" className="vl-cue" aria-expanded={open} title="This Session" onClick={() => setOpen(!open)}>
        {sessionCueText(state, now, lap ? xpPerHour(lap, now) : null)}
      </button>
      {open && (
        <div className="vl-card" role="dialog" aria-label="This Session">
          <span className="vl-head">This Session</span>
          <SessionModule {...props} />
        </div>
      )}
    </span>
  );
}

export function OnlineCount({ state, first }: { state: GameState; first?: boolean }) {
  const count = state.playersOnline.length;
  const [open, setOpen, root] = useCard();
  useEffect(() => { if (first) setOpen(true); }, [first, setOpen]);
  return (
    <span className="vl-onlwrap" ref={root}>
      <button type="button" className="tbtn vl-onl" aria-expanded={open} title="Online" aria-label={`Online: ${count}`} onClick={() => setOpen(!open)}>
        <Icon name="people" size={16} />{count}
      </button>
      {open && (
        <div className="vl-onlpop" role="dialog" aria-label="Online">
          <span className="vl-head">Online · {count}</span>
          <OnlineList state={state} />
        </div>
      )}
    </span>
  );
}

/**
 * SYS-platform-beta/vellum-gap-exp-time-to-level (owner s807): the Exp figure opens the time-to-level card (modules/expCard.tsx,
 * shared with Original), as the time played at the line's other end opens This Session.
 */
export function ExpCue({ state, send, first }: { state: GameState; send(command: string): void; first?: boolean }) {
  const now = useNow(10_000, gameNow);
  const [open, setOpen, root] = useCard();
  useEffect(() => { if (first) setOpen(true); }, [first, setOpen]);
  const { rows, missing } = expCardRows(state, now);
  useQuietExpTable(open, missing, state.level, send);
  return (
    <span className="vl-cuewrap vl-xpwrap" ref={root}>
      <button type="button" className="vl-cue vl-xpcue" aria-expanded={open} title="Time to Level" onClick={() => setOpen(!open)}>
        <span className="vl-xptext">Exp: {state.xpTotal} · Level: {state.level}</span>
      </button>
      {open && <ExpCard state={state} rows={rows} />}
    </span>
  );
}
