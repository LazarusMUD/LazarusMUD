import type { RoomCoords } from "../types/common.js";
import type { GameData, MonsterTemplate } from "../types/templates.js";
import type { MonsterInstance } from "../types/world.js";
import type { Rng } from "../util/rng.js";
import { genrnd } from "../combat/resolve.js";
import { getMonsterAbilityValue } from "../combat/fighter.js";
import { CONFUSION_ABILITY, CONFUSION_MESSAGE_ABILITY } from "../player/confusion.js";
import { dll } from "../originals/text.js";

/** DS:0x5b5, the fallback room line when the monster has no (resolvable) message row. */
const defaultToRoom = (): string => dll("1118:25e9").slice(0, -1); // a format the caller fills, so not dllLine

/**
 * `_CHECK_MONSTER_CONFUSION` (check_monster_confusion). SYS-monster-ai/confusion.
 *
 *   1. value = `_GET_MONSTER_ABILITY_VALUE(0x47)` (active spells, template, items; stinking cloud's 71 = 0 takes the slot's
 *      power); value < 1 -> 0, no draw.
 *   2. ONE GENRDN(0,100) (driven site 0008:6568); value <= roll -> 0.
 *   3. Confused: msg(`_GET_MONSTER_ABILITY_VALUE(0x65)`).line2 with the monster's name (+0x8e) to the room, or the
 *      DS:0x5b5 default when there is no such row; `_TELL_ROOM(map, room, -1, -1, ...)` reaches everyone there. Returns 1.
 *
 * An empty line2 (paralysis msg 730) is a lone "\r" in the DLL; as the player gate (player/confusion.ts, F-156) nothing is
 * broadcast. Callers (v2.c): the wander leg's group-5 and default arms (19975 / 19962, world/wander.ts), the FAST pursuit
 * (20067, world/pursuit.ts) and `_ATTACK_MONSTER_USER` (27998, combat/autocombat.ts). The +0x88 hunt sites (19989, 21373) are
 * `huntLeg` (world/wander.ts) and the ENERGY pass's `huntMonster` (combat/autocombat.ts); the field's one producer is a
 * Summon Creature cast at a monster (world/hunting.ts).
 */
export function checkMonsterConfusion(
  monster: MonsterInstance,
  template: MonsterTemplate,
  gameData: GameData,
  rng: Rng,
  send: (coords: RoomCoords, text: string) => void,
): boolean {
  const data = { spells: gameData.spells, items: gameData.items };
  const chance = getMonsterAbilityValue(CONFUSION_ABILITY, monster, template, data);
  if (chance < 1 || chance <= genrnd(rng, 0, 100)) return false;
  const msgId = getMonsterAbilityValue(CONFUSION_MESSAGE_ABILITY, monster, template, data);
  const msg = msgId !== 0 ? gameData.messages?.get(msgId) : undefined;
  const line = (msg ? msg.line2 : defaultToRoom()).replace("%s", monster.name);
  if (line) send(monster.room, line);
  return true;
}
