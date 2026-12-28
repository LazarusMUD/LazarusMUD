import { AttackType } from "../types/common.js";
import type { Player } from "../types/player.js";
import type { GameData, MonsterTemplate } from "../types/templates.js";
import { liveUserAbilities } from "../player/stats.js";
import { MAGICAL_ABILITY } from "../commands/equip.js";
import { dllLine } from "../originals/text.js";

/** Ability 142 (0x8e, HitMagic): Witchunter 10, Mystic 5, some weapons and two spells. */
export const HIT_MAGIC_ABILITY = 0x8e;

/**
 * F-161 — the "magical monster" gate of `_ATTACK_USER_MONSTER` (disassembled
 * 2026-10-11), run on a MANUAL attack only (== 0), after the
 * evil-points award and before
 *
 *   sum  = every ability-28 value on the KNOWN monster template (10 slots, summed)
 *   rem  = hitMagic < sum ? sum - hitMagic : 0          (signed, strict)
 *   rem != 0 and (unarmed or attack type 1/2/3)
 *            (%s = "fists", or "feet" for kick/jumpkick)
 *   rem != 0 and weapon's first ability-28 value < rem
 *
 * The attack returns 0: no combat state. Live 2026-10-11 (fixtures/f160/{witch,ctl}-p2..p4.json,
 * practice dummy #200 armed): Witchunter fists vs 15 refused, vs 2 engaged; Warrior fists vs 1
 * refused; Warrior weapon 28=1 vs 15 and vs 1+1 refused, vs 1 engaged; `bash` takes the weapon path.
 * Returns the refusal line, or null to proceed.
 */
export function hitMagicRefusal(
  player: Player,
  template: MonsterTemplate | undefined,
  attackType: AttackType,
  gameData: GameData,
): string | null {
  if (!template) return null;
  let sum = 0;
  for (const a of template.abilities ?? []) if (a.id === MAGICAL_ABILITY) sum += a.value;
  if (sum === 0) return null;
  const hitMagic = liveUserAbilities(player, gameData).get(HIT_MAGIC_ABILITY) ?? 0;
  const remainder = hitMagic < sum ? sum - hitMagic : 0;
  if (remainder === 0) return null;
  if (!player.weapon || attackType === AttackType.Punch || attackType === AttackType.Kick || attackType === AttackType.Jumpkick) {
    const limb = attackType === AttackType.Kick || attackType === AttackType.Jumpkick ? "feet" : "fists";
    return dllLine("1148:ced", limb);
  }
  const weapon = gameData.items.get(player.weapon.templateId);
  const weaponValue = weapon?.abilities.find((a) => a.id === MAGICAL_ABILITY)?.value ?? 0; // _GET_ITEM_ABILITY_VALUE: first match
  return weaponValue < remainder ? dllLine("1148:d1b") : null;
}
