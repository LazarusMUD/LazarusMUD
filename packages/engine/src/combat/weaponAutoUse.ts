import { type AttackType, MAX_SWINGS } from "../types/common.js";
import type { AttackResultData, FighterStruct, Player } from "../types/player.js";
import type { ItemTemplate } from "../types/templates.js";
import type { MonsterInstance } from "../types/world.js";
import { isMartialAttackType } from "./fighter.js";
import { type AfterLockEffect, type Rng, genrnd } from "./resolve.js";
import { ABL_AUTOUSE, ABL_ONETIMECAST } from "@lazarus/game-model";

/**
 * `use_monster_target(weapon, usr, monster, DIR_AUTOUSE)`, the slot walk: each Auto Use slot (114) rolls
 * `genrdn(0,100) < value` (0 always triggers; draw site 0C84) and, once triggered, every later One Time Cast slot (43) casts its
 * spell. A 43 before the first triggered 114 is skipped; in DIR_AUTOUSE the 114 does not stop the list. Every other ability only
 * prints sysop debug lines (no-finding: the engine has no sysop debug flag). `cast` = the 43 arm: the spell
 * lookup, `user_can_use_spell` and `cast_monster_target(spl, usr, monster, 1)` (the host's).
 */
export function weaponAutoUse(weapon: ItemTemplate, rng: Rng, cast: (spellId: number) => void): void {
  let trig = false;
  for (const ab of weapon.abilities.slice(0, 20)) {
    if (ab.id === ABL_AUTOUSE) {
      if (ab.value === 0 || genrnd(rng, 0, 100) < ab.value) trig = true;
    } else if (ab.id === ABL_ONETIMECAST && trig) cast(ab.value);
  }
}

/** What `autoUseAfterLock` needs from the round it runs in. */
export interface AutoUseRound {
  player: Player;
  monster: MonsterInstance;
  weapon: ItemTemplate | null;
  attack: AttackResultData;
  roundType: AttackType;
  rng: Rng;
  /** The damage the round has applied so far, and its applied swings (each already paid for: `field_ba -= cost`). */
  dealt: number;
  swung: number;
  /** The fighter's energy per swing. */
  cost: number;
  /** The cost of every swing after the first, when it differs (a round opened by a backstab). */
  laterCost?: number;
  /** One 43 arm (`weaponAutoUse`'s `cast`), run on the live HP and energy. */
  cast: (spellId: number) => void;
  /**
   * `check_kill_monster(mon, usr)` after the casts: true = dead, either by the cast's own death pipeline or, with the
   * HP at or below 0, by this one (which pays no experience: `attack_user_monster` sets only `done`).
   */
  checkKill: () => boolean;
  /** `move_monster_to_fighter` for the next blow: a cast can change the monster's slot spells. */
  rebuildDefender: () => FighterStruct;
}

/**
 * The Auto Use half of the weapon branch (attack_user_monster, after Steal HP): a weapon blow (not punch, kick or
 * jumpkick) on a monster still alive, with a 114 on the weapon, runs `use_monster_target(weapon, usr, monster, DIR_AUTOUSE)` and then
 * `check_kill_monster`; a kill ends the round. The casts run inside the melee round (`inautocmb` set): they read the monster's HP less
 * the round's blows and the swinger's energy less the swings paid for, and spend from that pool, so the loop's energy test sees what
 * they left. The round applies its damage and energy after it ends, so the live words are set for the casts and put back here, the
 * cast's share returned as `AfterLockEffect`. Undefined = no Auto Use on this blow. SYS-melee-combat/weapon-spell-proc.
 */
export function autoUseAfterLock(r: AutoUseRound): AfterLockEffect | undefined {
  const { player, monster, weapon } = r;
  if (!weapon || isMartialAttackType(r.attack.attackType ?? r.roundType)) return undefined;
  if (!weapon.abilities.some((a) => a.id === ABL_AUTOUSE)) return undefined;
  const hp0 = monster.hp;
  const energy0 = player.energy;
  const later = r.laterCost ?? r.cost;
  const liveHp = hp0 - r.dealt;
  const liveEnergy = Math.max(0, energy0 - r.cost - (r.swung - 1) * later);
  monster.hp = liveHp;
  player.energy = liveEnergy;
  let casts = 0;
  weaponAutoUse(weapon, r.rng, (id) => {
    casts++;
    r.cast(id);
  });
  const damage = liveHp - monster.hp;
  const spent = liveEnergy - player.energy;
  const killed = casts > 0 && r.checkKill();
  monster.hp = hp0;
  player.energy = energy0 - spent;
  const fx: AfterLockEffect = {};
  if (damage !== 0) fx.damage = damage;
  if (killed) fx.killed = true;
  else if (casts > 0) fx.defender = r.rebuildDefender();
  if (spent !== 0 && later > 0) {
    fx.swings = r.swung + Math.min(MAX_SWINGS - r.swung, Math.max(0, Math.floor((liveEnergy - spent) / later)));
  }
  return fx;
}
