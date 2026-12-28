import { cannotMove } from "@lazarus/automation/automation/cannotAct";
import type { ExitFollow, ExitFollowStep } from "@lazarus/automation/automation/partyExit";
import { hereList, bareName } from "@lazarus/automation/model/occupants";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import type { RoomGraph } from "@lazarus/automation/model/stream/room-graph";
import type { NavCatalog } from "@lazarus/automation/nav/catalog";
import { burdenOf } from "../modules/burden.js";
import { travellerOf } from "../nav/useTravel.js";

/**
 * SYS-platform-beta/party-typed-exits, the member's half: one step of `StreamCore.exitFollow` from the game state. The tab
 * (`useExitFollow`) and the headless client (`HeadlessClient`) step it through this alone. `auto`: this client may type for its
 * player. Null with nothing to do, or no map to read the exit from.
 */
export function exitFollowStep(follow: ExitFollow, state: GameState, graph: RoomGraph | null, catalog: NavCatalog | null | undefined, held: boolean, auto: boolean, now: number): ExitFollowStep | null {
  if (!graph || !follow.due(state)) return null;
  return follow.step({
    party: state.party, room: state.currentRoomId, roomPlayers: hereList(state).players.map(bareName), roomDark: state.roomDark, blind: state.blind,
    hp: state.hp, burden: burdenOf(state)?.percent ?? null, held: cannotMove(state, held), exitCalls: state.exitCalls, letGo: state.letGo, leftGame: state.leftGame,
    invitesReceived: state.invitesReceived, linesDone: state.linesDone, unreadRooms: state.unreadRooms, refusedLines: state.refusedLines, auto,
  }, graph, () => travellerOf(state, undefined, catalog?.items, catalog), now);
}
