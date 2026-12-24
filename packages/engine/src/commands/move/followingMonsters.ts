/** `_HANDLE_FOLLOWING_MONSTERS`: the monsters that follow a player out of the room. Moved whole from commands/move.ts (SYS-platform-beta/file-splits); that file's header holds the sources. */
import type { Direction, RoomCoords } from "../../types/common.js";
import type { RoomExit } from "../../types/templates.js";
import type { CommandContext } from "../dispatch.js";
import { moveMonsterDll } from "../../world/moveMonster.js";
import type { MoveMonsterDeps } from "../../world/moveMonster.js";
import { defaultRng } from "../../util/rng.js";

// F-121: same-tick monster follow-through-door. Ports the DLL
// `_HANDLE_FOLLOWING_MONSTERS`, reached at the move
// commit — which the DLL enters only AFTER the pre-move free-attack
// (:3295) returned no swing (F-125). On a NORMAL (non-sneak) player move through an exit, each
// monster in the DEPARTURE room locked on the mover (+0x1a), and that passes the
// follow roll, moves same-tick through the SAME exit. The DLL calls only
// `_MOVE_MONSTER` here; the lock stays and the ENERGY-tick pass fights (live: lockChase.oracle.test.ts).
//   - Sneak gate: DLL local_1f — suppressed on a successful sneak move (caller
//     passes wasSneaking; this fn is only invoked when !wasSneaking).
//   - Roll: GENRDN(0,100) < instance follow (field_0x108). follow is per-INSTANCE
//     (0 for post-boot spawns — F-102), so read `monster.follow`, not the template.
//   - Walk: the departure room's 15 slots, read live (a monster a pack leader already pulled away is gone). No
//     exit-type pre-check: every locked monster draws, then `_MOVE_MONSTER` (world/moveMonster.ts) applies its gates,
//     prints the generic F-124 lines and pulls the pack. A refused monster is skipped (not the FAST tick, so the stale
//     counter is left alone).
//   - Strings reach the moving player too: sendToRoomAt broadcasts to coords (the 2026-08-29 live capture).
export function handleFollowingMonsters(
  ctx: CommandContext,
  departure: RoomCoords,
  _exit: RoomExit,
  dirIndex: Direction,
  wiped = false,
): void {
  const rng = ctx.rng ?? defaultRng;
  const deps = { world: ctx.world, gameData: ctx.gameData, rng, send: (c: RoomCoords, t: string) => ctx.sendToRoomAt?.(c, t) };
  followThrough(deps, departure, ctx.player.id, dirIndex, wiped);
}

/** The `_HANDLE_FOLLOWING_MONSTERS` slot walk over the departure room, for the player `playerId` (`wiped`: his record was wiped by a deletion). */
export function followThrough(deps: MoveMonsterDeps, departure: RoomCoords, playerId: number, dirIndex: Direction, wiped = false): void {
  const room = deps.world.getRoom(departure);
  if (!room) return;
  for (let slot = 0; slot < room.monsters.length; slot++) {
    const id = room.monsters[slot];
    if (id === null || id === undefined) continue;
    const monster = deps.world.getMonster(id);
    // `sameas(plr->firstname, mon->following)`: a WIPED mover's name is empty, so it is the monsters following nobody
    // that match and roll (driven, free-attack-move.json lives0-*); a living mover's name is the monsters locked on him
    if (!monster || (wiped ? monster.aggroTarget != null : monster.aggroTarget !== playerId)) continue;
    // GENRDN(0,100) < instance follow (F-102: 0 post-boot), drawn at follow 0 too (live lockchase).
    if (deps.rng.roll(0, 99) >= (monster.follow ?? 0)) continue;
    moveMonsterDll(deps, monster, dirIndex);
  }
}
