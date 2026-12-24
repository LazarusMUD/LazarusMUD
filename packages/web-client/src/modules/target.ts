import { hereList } from "@lazarus/automation/model/occupants";
import type { GameState } from "@lazarus/automation/model/stream/game-state";

/**
 * The monster the Target panel (and the phone's top strip) names (SYS-platform-beta/classic-ui-pass, owner pick b, s726):
 * the first landed hit's name once there is one, else the engine's fighting mark, as Here shows it, so Target fills as
 * the fight starts and not at the first hit. Shows nothing Here doesn't already show. "" = no target.
 */
export function targetName(state: Pick<GameState, "inCombat" | "combatTarget" | "occupants" | "monstersInRoom" | "playersOnline">): string {
  if (state.inCombat && state.combatTarget) return state.combatTarget;
  const here = hereList(state);
  return here.fighting !== undefined ? (here.monsters[here.fighting] ?? "") : "";
}
