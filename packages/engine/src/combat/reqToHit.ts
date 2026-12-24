import type { Player } from "../types/player.js";
import type { GameData, MonsterTemplate } from "../types/templates.js";
import type { MonsterInstance } from "../types/world.js";
import { getMonsterAbilityValue } from "./fighter.js";
import { dllLine } from "../originals/text.js";

/** Ability 158 (ABL_REQTOHIT): on 9 monsters (spectral knight 3, Gulgulthra 2,...) and 5 weapons. */
export const REQ_TO_HIT_ABILITY = 158;

/** attack_user_monster: a plain `prf`, no colour. Driven: attack-user-monster-reqtohit.json. */
export const reqToHitRefusal = (): string => dllLine("1148:c99");

/**
 * `user_can_hit_monster`, called by attack_user_monster on the attack command only (not in an
 * autocombat round): the monster's 158, summed over its active spells, template and items (`get_monster_ability_value`), must be met
 * by a wielded weapon whose FIRST 158 slot (`get_item_ability_value`) holds exactly that value. A monster whose total is 0 can always
 * be hit; bare hands never meet a requirement. True when the attack is refused. The spell counterpart is castMonsterTarget.ts /
 * castNoTarget.ts (`spell_can_hit_monster`).
 */
export function reqToHitRefused(player: Player, monster: MonsterInstance, template: MonsterTemplate, gameData: GameData): boolean {
  // a template record always carries its ten slots; partial test records may not (as hitMagic.ts: `?? []`)
  const tpl = template.abilities ? template : { ...template, abilities: [] };
  const required = getMonsterAbilityValue(REQ_TO_HIT_ABILITY, monster, tpl, { spells: gameData.spells, items: gameData.items });
  if (required === 0) return false;
  if (!player.weapon) return true;
  const weapon = gameData.items.get(player.weapon.templateId);
  return (weapon?.abilities.find((a) => a.id === REQ_TO_HIT_ABILITY)?.value ?? 0) !== required;
}
