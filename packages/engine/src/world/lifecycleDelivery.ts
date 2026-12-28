import type { RoomCoords } from "../types/common.js";
import type { GameData } from "../types/templates.js";
import type { Player } from "../types/player.js";
import { formatMonsterAreaHitSpell, type MonsterHitSpellOutcome } from "../combat/monsterHitSpell.js";

/**
 * Delivery of a creation / death spell's AREA cast to the room's players (SYS-monster-spellcasting/lifecycle-area-delivery).
 *
 * `monster_cast_spell_by_number` runs `monster_cast_area(.., slot -1,..)` from `generate_monster` (:917) and
 * `check_kill_monster` (:1090). The cast's effect on each marked player (timed adds, HP) is applied by `castLifecycleSpell`; this tells
 * what the DLL told while it ran, in its order (the casts are driven in combat/monsterCast.drivenTrace.test.ts, death-cast.json):
 *  - each landed target: `monster_display_spell_success(tgt, ...)` = `_TELL_USER` to that target (with the prompt), `_TELL_ROOM` to the
 *    rest of the room (a wear-off line of a dispelled spell goes to the target alone);
 *  - a no-player display (a Summon Creature's "everyone", a self line): the whole room, told once;
 *  - `knock_out_user`: the knock-down line to the whole room, the fallen player included
 *  - `check_kill_user`: the death pipeline, right after the display that preceded it.
 * Nothing here draws or changes a stat: HP is already applied, the death pipeline is the host's (`playerDied`).
 */
export interface LifecycleDeliveryHost {
  /** `_TELL_USER` (+ `_PRF_PROMPT`): the lines to one player. */
  tell(player: Player, lines: string[]): void;
  /** `_TELL_ROOM(.., except player)`: the lines to the rest of the room that player stands in. */
  tellRoomExcept(player: Player, lines: string[]): void;
  /** `_TELL_ROOM(map, room, -1, -1)`: the lines to the whole room. */
  tellRoom(coords: RoomCoords, lines: string[]): void;
  /** `_CHECK_KILL_USER` found the player dead: and the death pipeline (combat/combatEvents.ts `playerDeath`). */
  playerDied(player: Player): void;
}

/** The monster cast's area outcome told in order; `where` is the casting monster's room (the no-player displays go there). */
export function deliverLifecycleAreaCast(
  host: LifecycleDeliveryHost,
  gameData: GameData,
  outcome: MonsterHitSpellOutcome,
  monsterName: string,
  where: RoomCoords,
): void {
  const area = outcome.area;
  if (!area) return;
  const blocks = formatMonsterAreaHitSpell(gameData, outcome, monsterName);
  const deaths = area.deaths ?? [];
  const diedAfter = (n: number): void => {
    for (const d of deaths) if (d.afterDisplays === n) host.playerDied(d.player);
  };
  blocks.forEach((b, i) => {
    diedAfter(i);
    const display = area.displays[i];
    if (b.recipient === null) {
      if (b.toRoom.length > 0) host.tellRoom(where, b.toRoom); // a display with no player: told once, to everyone
    } else if (display?.knockDown) {
      host.tellRoom(b.recipient.room, b.toRoom); // the whole room, the fallen player included
    } else {
      if (b.toUser.length > 0) host.tell(b.recipient, b.toUser);
      if (b.toRoom.length > 0) host.tellRoomExcept(b.recipient, b.toRoom);
    }
  });
  diedAfter(blocks.length);
}
