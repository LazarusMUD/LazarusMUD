/**
 * The party follow's follower half (pollFollower) and the path a follower takes (split from commands/move.ts,
 * SYS-platform-beta/file-splits, review R2). The leader's half (moveFollowers, followOneHop) stays in move.ts: it runs
 * inside performPendingMove, and this file imports move.ts one way only (importCycleGate).
 */

import type { Direction } from "../types/common.js";
import { ExitType, roomKey } from "../types/templates.js";
import type { Player } from "../types/player.js";
import type { CommandContext } from "./dispatch.js";
import { followOneHop, PLAYER_TRAIL_MAX } from "./move.js";

/**
 * The follower's half, `_FAST_UPDATE_CHARACTER`, run at the top of every fast update: no leader slot or an
 * out-of-range one does nothing; a follower at HP < 1 or whose leader is not in the game clears +0x69c; else the exit
 * `_DIRECTION_PLAYER_TRAVELLING` finds (none: stay) is taken in mode 3, a refusal clears +0x69c. Exported for the tick.
 */
export function pollFollower(ctx: CommandContext): void {
  const f = ctx.player;
  if (f.leaderId === null || f.leaderId === undefined || !ctx.contextFor) return;
  const leader = ctx.world.getPlayer(f.leaderId);
  if (f.hp < 1 || !leader || leader.hungUp) {
    // party-auto-aid-dark-mark-lapse: who it dropped from, for the party channel's `down` route (net/partySignal.ts). Game state is unchanged.
    if (f.hp < 1 && leader && !leader.hungUp) f.droppedFrom = f.leaderId;
    f.leaderId = null;
    return;
  }
  const dir = directionPlayerTravelling(ctx.world, leader, f);
  if (dir === -1) return;
  followOneHop(ctx, leader, dir);
}

/**
 * `_DIRECTION_PLAYER_TRAVELLING`: the exit a follower takes to stay on its leader's path.
 * For history entries 1..19 (entry 0, the leader's own room, is skipped) equal to the follower's room, the first exit
 * of that room (0..9, not type 0xc) whose destination is the next-newer entry. -1 = none, or both in one room. Live
 * F-196 (partyhangup.json): a leader DB-armed into 1/849 (no history entry for it) moved east alone; after `w`, `e`
 * its history read [850, 849, ...] and every follower came.
 */
export function directionPlayerTravelling(world: CommandContext["world"], leader: Player, follower: Player): Direction | -1 {
  if (roomKey(leader.room) === roomKey(follower.room)) return -1;
  const history = leader.roomHistory ?? [];
  for (let k = 1; k < Math.min(history.length, PLAYER_TRAIL_MAX); k++) {
    const at = history[k];
    if (at.map !== follower.room.map || at.x !== follower.room.x) continue;
    const room = world.getRoom(follower.room);
    if (!room) continue;
    const next = history[k - 1];
    const exit = [...room.template.exits]
      .sort((a, b) => a.direction - b.direction)
      .find((e) => e.destination.map === next.map && e.destination.x === next.x && e.type !== ExitType.Blocked);
    if (exit) return exit.direction;
  }
  return -1;
}
