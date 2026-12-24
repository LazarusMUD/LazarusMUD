/**
 * `perform_routine_spell_player_upk` (DLL `_PERFORM_ROUTINE_SPELL_PLAYER_UPK`) — the per-MEDIUM-round
 * effect of ONE lasting spell on a player. `medium_update_character` calls it for every occupied spell slot
 * AFTER the slot's rounds are counted down and BEFORE the termination test, with the slot's stored strength; this module is that
 * call (SYS-spells/player-routine-spell-effects). The caller (`createTimedEffectSubsystem`) keeps the loop order.
 *
 * Each of the spell's ten ability slots acts with its own value, or the strength when that is 0 (`val`):
 *   1 / 8   hp -= val (a 16-bit word), the prompt, and `knock_out_user(-1, plr)` when hp <= 0 and hp + val > 0 (just went down)
 *   11      energy += val (an unsigned word), capped at the maximum energy
 *   15 / 16 hunger / thirst += val
 *   18      hp += val, capped at the maximum, then the prompt
 *   20      poison -= val when that lowers it (a negative val is ignored), floored at 0
 *   60      genrnd(0,100) < val: `pick_valid_random_direction`, and when it names an exit `move_user(usernum, dir, HOW_SPELL = 6)`
 *   150     mana += val, kept between 0 and the maximum, then the prompt
 * every other id does nothing. Driven over every shipped spell record + synthetic ones by `configs/player_routine_spell.json`
 * (gen-player-routine-spell.py), diffed by `playerRoutineSpell.truthTable.test.ts`.
 */
import type { Direction } from "../types/common.js";
import type { Player } from "../types/player.js";
import type { Rng } from "../util/rng.js";
import { genrnd } from "../combat/resolve.js";
import { s16Biased, u16 } from "../util/int16.js";

/** `HOW_SPELL`: `move_user`'s `how` for a move a spell sends. */
export const HOW_SPELL = 6;

/** The collaborators the routine reaches out to (the server's per-player host, or a test double). */
export interface RoutineSpellHost {
  rng: Rng;
  /** `prf_prompt(usernum); tell_user(usernum)`: the prompt line, to the player. */
  prompt(): void;
  /** `knock_out_user(-1, plr)`: the knock-out state, then the knock-down line (grey on red, bell) to the whole room, the player too. */
  knockOut(): void;
  /** `pick_valid_random_direction(plr->map, plr->room)`: a direction, or null for none (-1). Draws in the DLL's order. */
  pickDirection(): Direction | null;
  /** `move_user(usernum, dir, HOW_SPELL)`: the move (its refusals are `_MOVE_USER`'s, already shown). */
  move(dir: Direction): void;
}


export const ROUTINE_ABILITY = {
  damageNoArmour: 1,
  stealHp: 8,
  energy: 11,
  hunger: 15,
  thirst: 16,
  heal: 18,
  curePoison: 20,
  flee: 60,
  healMana: 150,
} as const;

/** The ability ids that act in a round; the census (docs/systems/spells.md) and the tests use it. */
export const ROUTINE_ABILITY_IDS: ReadonlySet<number> = new Set(Object.values(ROUTINE_ABILITY));

/** One spell's round: `abilities` in slot order (an empty slot, id 0, does nothing), `power` = the strength stored in the player's slot. */
export function performRoutineSpellPlayer(
  host: RoutineSpellHost,
  p: Player,
  abilities: readonly { id: number; value: number }[],
  power: number,
): void {
  for (const a of abilities) {
    const val = s16Biased(a.value !== 0 ? a.value : power); // abilvals[i] == 0 -> the strength
    switch (a.id) {
      case ROUTINE_ABILITY.flee:
        if (genrnd(host.rng, 0, 100) < val) {
          const dir = host.pickDirection();
          if (dir !== null) host.move(dir);
        }
        break;
      case ROUTINE_ABILITY.damageNoArmour:
      case ROUTINE_ABILITY.stealHp:
        p.hp = s16Biased(p.hp - val);
        p.dirty = true;
        host.prompt();
        if (p.hp <= 0 && s16Biased(p.hp + val) > 0) host.knockOut();
        break;
      case ROUTINE_ABILITY.energy:
        p.energy = u16(p.energy + val);
        if (p.energy > u16(p.maxEnergy)) p.energy = u16(p.maxEnergy);
        break;
      case ROUTINE_ABILITY.hunger:
        p.hunger = s16Biased((p.hunger ?? 0) + val);
        break;
      case ROUTINE_ABILITY.thirst:
        p.thirst = s16Biased((p.thirst ?? 0) + val);
        break;
      case ROUTINE_ABILITY.heal:
        p.hp = s16Biased(p.hp + val);
        if (p.hp > p.maxHp) p.hp = p.maxHp;
        p.dirty = true;
        host.prompt();
        break;
      case ROUTINE_ABILITY.healMana:
        p.sp = s16Biased(p.sp + val);
        if (p.sp < 0) p.sp = 0;
        if (p.sp > u16(p.maxSp)) p.sp = u16(p.maxSp);
        p.dirty = true;
        host.prompt();
        break;
      case ROUTINE_ABILITY.curePoison: {
        const poison = p.poison ?? 0;
        if (s16Biased(poison - val) < poison) p.poison = s16Biased(poison - val);
        if ((p.poison ?? 0) < 0) p.poison = 0;
        p.dirty = true;
        break;
      }
      default:
        break;
    }
  }
}
