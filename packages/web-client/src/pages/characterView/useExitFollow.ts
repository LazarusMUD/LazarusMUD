import { useEffect, useRef, type RefObject } from "react";
import type { ExitFollow } from "@lazarus/automation/automation/partyExit";
import { HeldWatch } from "@lazarus/automation/automation/partyCure";
import { gameNow } from "@lazarus/automation/model/gameClock";
import type { PartySignal } from "@lazarus/automation/model/partySignal";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import type { NavCatalog } from "@lazarus/automation/nav/catalog";
import type { RoomTracker } from "../../stream/room-tracker.js";
import { exitFollowStep } from "../../automation/exitFollowHost.js";

/**
 * SYS-platform-beta/party-typed-exits: this character follows its leader through a typed exit (`ExitFollow`). It answers the
 * leader whatever is on; it types only with auto-combat on and automation allowed (`auto`), and otherwise the terminal shows
 * the player what to type.
 */
export function useExitFollow(follow: ExitFollow, state: GameState, tracker: RefObject<RoomTracker | null>, catalog: NavCatalog | null, auto: boolean,
  send: (command: string) => number, sendParty: (to: string | null, signal: PartySignal) => void, note: (text: string) => void): void {
  const heldWatch = useRef(new HeldWatch());
  const step = useRef(() => {});
  step.current = () => {
    const now = gameNow();
    const held = heldWatch.current.next(state, now);
    const next = exitFollowStep(follow, state, tracker.current?.roomGraph ?? null, catalog, held, auto, now);
    if (!next) return;
    if (next.tell) sendParty(next.tell.to, next.tell.signal);
    if (next.note) note(next.note);
    if (next.command) follow.sent(send(next.command));
  };
  useEffect(() => step.current(), [state, auto]);
  // Its waits come due with nothing changing too.
  useEffect(() => {
    const id = setInterval(() => step.current(), 500); // cap: engineering the runners' own tick
    return () => clearInterval(id);
  }, []);
}
