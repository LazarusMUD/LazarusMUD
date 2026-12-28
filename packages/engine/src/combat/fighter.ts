import { AttackType } from "../types/common.js";
import type { FighterStruct, Player } from "../types/player.js";
import type { ClassTemplate, ItemTemplate, MonsterTemplate, SpellTemplate } from "../types/templates.js";
import { getLegalLevel } from "../commands/equip.js";
import { hasAbilitySource } from "../player/abilities.js";
import type { MonsterInstance } from "../types/world.js";
import { applyAttackTypeMultiplier, baseSpeedForAttackType } from "./formulas.js";
import { s16, u16 } from "../util/int16.js";

const UNARMED_BASE_SPEED = 1200;

// DLL: ability IDs for martial arts attack types
const MARTIAL_ABILITY: Record<number, number> = {
  [AttackType.Punch]: 29,
  [AttackType.Kick]: 30,
  [AttackType.Jumpkick]: 35,
};

const MARTIAL_ACC_ABILITY: Record<number, number> = {
  [AttackType.Punch]: 89,
  [AttackType.Kick]: 90,
  [AttackType.Jumpkick]: 91,
};

const MARTIAL_DMG_ABILITY: Record<number, number> = {
  [AttackType.Punch]: 92,
  [AttackType.Kick]: 93,
  [AttackType.Jumpkick]: 94,
};

function getAbilityValue(cls: ClassTemplate | null, abilityId: number): number {
  if (!cls) return 0;
  const ab = cls.abilities.find((a) => a.id === abilityId);
  return ab?.value ?? 0;
}

// F-108 ability ids for the type-4 backstab damage substitution: 117 (0x75) is the
// backstab bonus MIN, 118 (0x76) the bonus MAX. F-115 to-hit: 116 (0x74). The DLL
// aggregates them across ALL the character's ability sources (race + class + level-
// gated + worn gear + weapon + active spells). When buildPlayerFighter is given the
// aggregated `abilityValues` map (autocombat builds it from gatherAbilitySources), it
// resolves ids over that full set — so gear/race-granted 116/117/118 now count, closing
// F-108's magnitude residual (1) and supplying F-115's attacker 0x74 term. When no map
// is supplied (unit-test callers), it falls back to the WEAPON table + class innate
// only, matching the old behaviour so those tests stay green.
const BACKSTAB_BONUS_MIN_ABILITY = 117;
const BACKSTAB_BONUS_MAX_ABILITY = 118;
const BACKSTAB_TOHIT_ABILITY = 116; // 0x74 — attacker backstab to-hit coefficient (F-115)

// F-131: the martial skill (29/30/35) and bonus (89-94) ids go through the same resolver.
// The DLL fetches every one live via `_GET_USER_ABILITY_VALUE`, a plain
// sum over active spells + race + class + worn items + weapon — never the class table alone —
// so kai forms (way of the tiger, form of the dragon/crane/…) and gear (clawed/enigma gloves,
// demonhide sandals, …) now count. The DLL walk also sums CARRIED non-weapon, unworn items
// and the player+0x722 grant table; gatherAbilitySources walks both (F-132).
function playerAbilityValue(
  abilityValues: ReadonlyMap<number, number> | undefined,
  weaponTemplate: ItemTemplate | null,
  cls: ClassTemplate | null,
  abilityId: number,
): number {
  if (abilityValues) return abilityValues.get(abilityId) ?? 0;
  const weaponVal = weaponTemplate?.abilities.find((a) => a.id === abilityId)?.value ?? 0;
  return weaponVal + getAbilityValue(cls, abilityId);
}

/**
 * A character fights with martial arts unarmed iff it has the Punch ability (29).
 * `_CMD_ATTACK` tests it with `_USER_HAS_ABILITY(0x1d)` — PRESENCE across
 * spells/race/class/worn/weapon, not value > 0 — so with the aggregated map a spell grant
 * (the jail-time spells 586/641-644 carry 29=1) counts too (F-131). Its spell loop guards
 * on the spell's ability slot indexed by the ACTIVE-SLOT number, a likely
 * vanilla index bug that can hide a spell grant; not modelled (F-132). Without the map it
 * falls back to the class table, value > 0 (the pre-F-131 behaviour unit callers rely on).
 */
export function isMartialArtsClass(
  cls: ClassTemplate | null,
  abilityValues?: ReadonlyMap<number, number>,
): boolean {
  if (abilityValues) return abilityValues.has(MARTIAL_ABILITY[AttackType.Punch]);
  return getAbilityValue(cls, MARTIAL_ABILITY[AttackType.Punch]) > 0;
}

export function isMartialAttackType(t: AttackType): boolean {
  return t === AttackType.Punch || t === AttackType.Kick || t === AttackType.Jumpkick;
}

/**
 * The attack type actually used in combat (F-030).
 *
 * The DLL fixes the type at COMMAND time (`_CMD_*` store it in)
 * and autocombat re-reads it every round; the engine recomputes it here instead,
 * so anything a command deliberately chose has to survive this function.
 *
 * F-101: it did not. `weaponTemplate -> Normal` came first, which silently threw
 * away Bash (6), Smash (7) and Backstab (4) — all three of which are *commanded*
 * with a weapon in hand — and was the reason those combat paths were unreachable
 * dead code. Commanded types are now honoured first.
 *
 * The remaining rule is unchanged and unrelated: on a plain `attack`, a
 * martial-arts class attacking unarmed AUTO-uses martial arts (`_CMD_ATTACK`
 * checks ability 0x1d when player[0x617]/[0x619] is empty). Oracle: a Mystic's
 * `a` → "You punch" for martial damage, not generic unarmed 1-2. Non-martial
 * classes stay Normal (fist 1-2).
 */
export function effectiveAttackType(
  player: Player,
  cls: ClassTemplate | null,
  weaponTemplate: ItemTemplate | null,
  abilityValues?: ReadonlyMap<number, number>,
): AttackType {
  if (isCommandedAttackType(player.attackType)) return player.attackType;
  if (weaponTemplate) return AttackType.Normal;
  if (isMartialArtsClass(cls, abilityValues)) return AttackType.Punch;
  return AttackType.Normal;
}

/**
 * Types that only ever arrive from an explicit command, so a later default must
 * not overwrite them. Normal (5) is excluded because it IS the default.
 */
export function isCommandedAttackType(t: AttackType): boolean {
  return (
    isMartialAttackType(t) ||
    t === AttackType.Backstab ||
    t === AttackType.Bash ||
    t === AttackType.Smash
  );
}

/**
 * The game data the monster ability getters read besides the template: the item and spell
 * tables (for the monster's items and active spells). Absent maps contribute nothing, which
 * is only right for a monster with no items/spells — production callers pass GameData.
 */
export interface MonsterAbilityData {
  items?: ReadonlyMap<number, ItemTemplate>;
  spells?: ReadonlyMap<number, SpellTemplate>;
}

// F-139/F-141: `_GET_MONSTER_ABILITY_VALUE` matches the id against an 11-entry CS
// table at whose handlers (all) switch the getter from SUM to MAX mode
// (seed -32000). The table is the jump table Ghidra could not recover; read off the DLL bytes.
const MONSTER_MAX_MODE_ABILITIES = new Set([3, 5, 22, 65, 66, 71, 72, 87, 101, 105, 106]);
const ABILITY_SENTINEL = -32000;
// Ability 124: an active spell carrying (124, id) negates ability `id` outright (getter
// returns 0 the moment it meets that entry).
const ABILITY_NEGATE = 124;


/**
 * The item numbers the monster ability getters walk, in DLL order: the 10 carried-item slots
 * (instance +0xb4, the drops `_GENERATE_MONSTER` kept at spawn = `carriedDrops`), the weapon
 * (instance +0xb0) and the equipped armour (instance +0xac). The last two are copied from the
 * template at spawn (template +0x60 / +0x5c) and equal it on every one of the 7460 live
 * WCCACMSR instances (N1 truth table, 2026-09-27), so they are read from the template here.
 */
function monsterItemIds(monster: MonsterInstance, template: MonsterTemplate): number[] {
  const ids = (monster.carriedDrops ?? []).map((d) => d.templateId);
  ids.push(template.weaponNumber ?? 0, template.equippedArmor ?? 0);
  return ids.filter((id) => id > 0);
}

/**
 * DLL `_GET_MONSTER_ABILITY_VALUE` (disassembled — the decompile loses the mode
 * switch). Sources, in order: the instance's active spells (spell ability value, or the
 * instance's per-slot value when the spell's is 0), the template's 10 abilities, then each
 * item (`_GET_ITEM_ABILITY_VALUE`: the item's FIRST matching slot). SUM mode adds them; MAX
 * mode (MONSTER_MAX_MODE_ABILITIES) keeps the largest, where an item lacking the ability
 * still offers 0. A result equal to the -32000 seed reads as 0.
 */
export function getMonsterAbilityValue(
  abilityId: number,
  monster: MonsterInstance,
  template: MonsterTemplate,
  data: MonsterAbilityData = {},
): number {
  const maxMode = MONSTER_MAX_MODE_ABILITIES.has(abilityId);
  let acc = maxMode ? ABILITY_SENTINEL : 0;
  const take = (v: number): void => {
    acc = maxMode ? Math.max(acc, v) : s16(acc + v);
  };
  for (const active of monster.activeSpells ?? []) {
    if (!active || active.spellId === 0) continue;
    const spell = data.spells?.get(active.spellId);
    if (!spell) continue;
    for (const a of spell.abilities) {
      if (a.id === abilityId) take(a.value !== 0 ? a.value : active.power);
      if (a.id === ABILITY_NEGATE && a.value === abilityId) return 0;
    }
  }
  for (const a of template.abilities) if (a.id === abilityId) take(a.value);
  for (const id of monsterItemIds(monster, template)) {
    const item = data.items?.get(id);
    take(item?.abilities.find((a) => a.id === abilityId)?.value ?? 0);
  }
  return acc === ABILITY_SENTINEL ? 0 : acc;
}

/** DLL `_MONSTER_HAS_ABILITY`: presence of the id on any active spell, the template or any item. */
export function monsterHasAbility(
  abilityId: number,
  monster: MonsterInstance,
  template: MonsterTemplate,
  data: MonsterAbilityData = {},
): boolean {
  for (const active of monster.activeSpells ?? []) {
    if (active && data.spells?.get(active.spellId)?.abilities.some((a) => a.id === abilityId)) return true;
  }
  if (template.abilities.some((a) => a.id === abilityId)) return true;
  return monsterItemIds(monster, template).some((id) =>
    data.items?.get(id)?.abilities.some((a) => a.id === abilityId),
  );
}

/** DLL : a monster template's alignment class (template +0xa9). 0 good, 1 neutral, 2 evil. */
export function monsterAlignmentClass(alignment: number): number {
  if (alignment === 0 || alignment === 4) return 0;
  if (alignment === 1 || alignment === 2 || alignment === 6) return 2;
  return 1;
}

/** DLL : a player's alignment class from `_GET_LEGAL_LEVEL(evil points)`. */
export function playerAlignmentClass(evilPoints: number): number {
  const legal = getLegalLevel(evilPoints);
  if (legal >= 2 && legal <= 5) return 2;
  if (legal === 6 || legal === 7) return 0;
  return 1;
}

/** `_MOVE_MONSTER_TO_FIGHTER`'s alignment argument when the monster is the ATTACKER (0xff: matches no class). */
export const NO_ALIGNMENT_CLASS = 0xff;

/**
 * The situational inputs of `_MOVE_PLAYER_TO_FIGHTER` that are not player fields. All optional:
 * absent = the ordinary attacker build (commanded type from `effectiveAttackType`, no opponent
 * alignment, no off-guard latch, lit room, no party rank).
 */
export interface PlayerFighterContext {
  /**
   * The slot-backed ids (2, 7, 10, 87, 99, 104, 107) as of the last `update_dynamic_stats`, when a quest grant is held
   * (`heldDynamicMap`, SYS-rest-meditate/derived-refresh-window). Absent: they read `abilityValues`.
   */
  slotValues?: ReadonlyMap<number, number>;
  /** F-128: the off-guard latch player[0x6e3]&0x80 (combat/offGuard.ts): −10 to the type-4 to-hit only (:25576). */
  flag6e3?: boolean;
  /** F-116(b): the viewer-relative `_GET_LIGHT_LEVEL` (commands/light.ts); > 900 = cannot see (:25710). */
  lightLevel?: number;
  /**
   * The DLL attack-type global the fighter is built under. Default: the player's own
   * `effectiveAttackType`. A DEFENDER is built under the ATTACKER's type — `_ATTACK_MONSTER_USER`
   * sets 5 — so defender builds pass AttackType.Normal.
   */
  attackType?: AttackType;
  /**
   * the INITIATING type. It differs from `attackType` only on a backstab's later
   * swings (`_ATTACK_USER_MONSTER` 27404 reverts 0002 4→5 but leaves 0000 at 4), and it alone
   * gates the type-4 damage substitution and the maxEnergy swing cost. Default: `attackType`.
   */
  initiatingType?: AttackType;
  /**
   * `_MOVE_PLAYER_TO_FIGHTER`'s third argument: the OPPONENT's alignment class. The ATTACKING
   * player passes 0xff (`_ATTACK_USER_MONSTER` 27317, `_ATTACK_USER_USER` 26557); a player
   * DEFENDING against a monster gets `monsterAlignmentClass(template.alignment)`
   * (`_ATTACK_MONSTER_USER` 28070-28071); a player defender in PvP gets the
   * attacker's `playerAlignmentClass` (`_ATTACK_USER_USER` 26560). Default 0xff.
   */
  opponentAlignClass?: number;
  /**
   * The item table, for the fighter's own walk of the wielded weapon + 20 worn slots (AC, DR,
   * accuracy, armour type). Absent = the legacy cached `armorClass`/`absorption` (unit callers).
   */
  items?: ReadonlyMap<number, ItemTemplate>;
  /**
   * Party rank player[0x69e] (`_CHANGE_USER_RANK`): 0 none, 2 = −10 to-hit / +15 bonus AC, any
   * other = +5 / +5 (:25697-25708). Set by commands/party.ts; the per-rank combat matrix is unproven live (F-075).
   */
  partyRank?: number;
}

/** @deprecated alias kept for existing callers. */
export type BackstabContext = PlayerFighterContext;

/**
 * the smash-stun to-hit/defense penalty (`_MOVE_PLAYER_TO_FIGHTER` :25780-25792).
 * A runtime-initialised DLL global; the micro-oracle reads it back as 35 after module init (every
 * row of the move-player-to-fighter truth tables, `g_stunPenalty`).
 */
export const STUN_FIGHTER_PENALTY = 35;

/** Unsigned 32-bit view (the DLL's `_LUDIV_` operands). */
const u32 = (v: number): number => v >>> 0;
/** Borland `_LXMUL_` + `_LUDIV_`: the 32-bit product, divided UNSIGNED. */
const mulUdiv = (a: number, b: number, d: number): number => Math.floor(u32(Math.imul(a, b)) / d);

/**
 * DLL `_COMPUTE_ENERGY_USED` (disassembled — the decompile loses the long args)
 *   t1 = cc*level + 45;  t2 = AGI + 150;  q = u32(t1*t2*1500) / 9000
 *   energy = (t1 == 0 || t2 == 0 || q == 0) ? 50 : u32(1000*speed) / q + extra
 * `extra` is the weapon's energy word +0x320 (0 for fists and martial moves
 * move_player_to_fighter). It is not the charges word +0x31E (`uses`). It is 0 on all 1,950 shipped
 * items (WCCITEMS scan 2026-10-22), so it is not extracted: no-finding: data-unreachable in 1.11p.
 */
function computeEnergyUsed(classCombat: number, level: number, speed: number, agi: number): number {
  const t1 = (Math.imul(classCombat, level) + 45) | 0;
  const t2 = (agi + 150) | 0;
  const q = mulUdiv(Math.imul(t1, t2), 1500, 9000);
  if (t1 === 0 || t2 === 0 || q === 0) return 50;
  return Math.floor(u32(Math.imul(1000, speed)) / q);
}

/** Martial base bounds (`_MOVE_PLAYER_TO_FIGHTER` :25240-25355), 16-bit arithmetic as shipped. */
function martialBaseBounds(type: AttackType, level: number, ab: number): { min: number; max: number } {
  if (level < 20) {
    const prod = u16(Math.imul(level, ab)); // uint16 product
    const min = (prod >>> 3) + 2;
    if (type === AttackType.Punch) return { min, max: (u16(Math.imul(level + 3, ab)) >>> 2) + 6 };
    return { min, max: Math.floor(prod / 6) + (type === AttackType.Kick ? 7 : 8) };
  }
  const x20 = s16(ab * 20);
  const min = Math.trunc(x20 / 8) + 2;
  if (type === AttackType.Punch) return { min, max: Math.trunc(s16(ab * 23) / 4) + 6 };
  return { min, max: Math.trunc(x20 / 6) + (type === AttackType.Kick ? 7 : 8) };
}

/**
 * Worn-slot walk (`_MOVE_PLAYER_TO_FIGHTER` :25525-25556): each worn TYPE-0 item adds its AC
 * (+0x342), DR (+0x39b) and accuracy (+0x399), and its armour type (+0x396) sets the
 * natural-armour divisor flag. Non-armour worn items contribute nothing.
 */
function wornArmourSums(player: Player, items: ReadonlyMap<number, ItemTemplate>) {
  let ac = 0;
  let dr = 0;
  let acc = 0;
  let t3to6 = false;
  let t7or8 = false;
  let t9 = false;
  for (const slot of player.equipment) {
    if (!slot) continue;
    const t = items.get(slot.templateId);
    if (!t || t.type !== 0) continue;
    ac += t.acValue;
    dr += t.absorption;
    acc += t.accuracy;
    if (t.armourType >= 3 && t.armourType <= 6) t3to6 = true;
    else if (t.armourType === 7 || t.armourType === 8) t7or8 = true;
    else if (t.armourType === 9) t9 = true;
  }
  return { ac, dr, acc, t3to6, t7or8, t9 };
}

/**
 * DLL `_MOVE_PLAYER_TO_FIGHTER`, reproduced word by word — driven byte-exact by the
 * move-player-to-fighter truth tables (`scripts/dll-driver/configs/move_player_to_fighter_*.json`,
 * `combat/playerFighter.truthTable.test.ts`: every fighter word, every attack type, every item and
 * spell, 431,744 rows). Inputs: the player's cached stat slots (accuracy 0x6f7, max-damage 0x6fb,
 * crit byte 0x6fd, crits 0x79b, encumbrance% 0x6f5, perception 0x5ed, stealth 0x5ef) as Player
 * fields; the slot-backed abilities (2 AC 0x6f9, 7 DR 0x79d, 10 natural armour 0x7a3, 87 speed
 * 0x7a1, 99 DR% 0x79f, 104 word-0x118 source 0x7a5, 107 blind 0x6e3&0x10, 102/103 the 0x7b7
 * stealth flags) and the live-getter abilities (9, 24, 25, 29/30/35, 34, 89-94, 116-118) from the
 * aggregated `abilityValues` map (gatherAbilitySources, the same sources the DLL getters walk).
 *
 * Fighter words: [0] to-hit (type 4: the backstab stat → `backstabStat`), [1] to-hit defense
 * (type 4: the backstab resist → `backstabResist`), [2] bonus AC, [3] DR (tenths), [6..7] energy,
 * [8]/[9] min/max (initiating type 4: the substituted backstab bounds → `backstabMin/MaxDamage`),
 * [10] dodge, [0x117] crit, [0x118] the attacker-accuracy adjust. `_CALCULATE_ATTACK` later
 * rescales [8]/[9] by the type's percent (kick 33, jumpkick 66, bash 10, smash 20; :26134);
 * the engine folds that in here, so minDamage/maxDamage are the post-rescale bounds.
 */
export function buildPlayerFighter(
  player: Player,
  weaponTemplate: ItemTemplate | null,
  classCombatMultiplier: number,
  cls?: ClassTemplate | null,
  // F-108/F-115: the player's FULL aggregated ability set (id -> summed value) from
  // gatherAbilitySources. Optional so unit callers (weapon + class only) keep working; absent,
  // ids resolve over the weapon + class tables and the slot-backed ids read 0.
  abilityValues?: ReadonlyMap<number, number>,
  context: PlayerFighterContext = {},
): FighterStruct {
  const ab = (id: number): number => playerAbilityValue(abilityValues, weaponTemplate, cls ?? null, id);
  const slot = (id: number): number => (context.slotValues ?? abilityValues)?.get(id) ?? 0;
  const has = (id: number): boolean =>
    abilityValues ? abilityValues.has(id) : ab(id) !== 0;

  const type = context.attackType ?? effectiveAttackType(player, cls ?? null, weaponTemplate, abilityValues);
  const initiating = context.initiatingType ?? type;
  const martial = isMartialAttackType(type);
  const weapon = martial ? null : weaponTemplate; // types 1-3 never read the weapon (:25228-25355)
  const level = player.level;
  const str = player.stats.str;
  const agi = player.stats.agi;
  const enc = player.encumbrance;
  const maxEnergy = u16(player.maxEnergy);
  const slow = player.hasSlowness; // player[0x7ae]&2 (ability 68)
  const stealth102 = has(102); // player[0x7b7]&0x40 (`_CALCULATE_SECONDARY_STATS` :4113-4135)
  const stealth103 = has(103); // player[0x7b7]&0x20

  // ── Word [2] bonus AC (:25168-25191): an opponent of a DIFFERENT alignment class 0 or 2 reads
  // ability 24 — the class-0 arm loads 25 and then falls through into the class-2 arm, which
  // overwrites it (the same shipped fall-through as `_MOVE_MONSTER_TO_FIGHTER`, F-141). +10 when
  // the player has ability 9 on any source. Operator ruled this fall-through a MECHANIC 2026-09-30 (Q2):
  // keep it — see vanilla-bug-fixes.md "Considered and ruled a mechanic".
  const opp = context.opponentAlignClass ?? NO_ALIGNMENT_CLASS;
  let bonusAc = 0;
  if (playerAlignmentClass(player.evilPoints) !== opp && (opp === 0 || opp === 2)) bonusAc = ab(24);
  if (has(9)) bonusAc += 10;

  // ── Word [0x117] crit (:25192-25196): byte 0x6fd + word 0x79b, floored at 1.
  let crit = Math.max(1, player.critBase + player.critChance);

  // ── Word [10] dodge (:25197-25206): ability 34 + CHR/level/AGI terms; −1 when HP < 1.
  let dodge = player.hp < 1
    ? -1
    : ab(34) + Math.trunc((player.stats.chr - 50) / 5) + Math.trunc(level / 5) + Math.trunc((agi - 50) / 3);

  // ── Base bounds + energy per branch (:25213-25490).
  let min = 1;
  let max = 4;
  let speed: number;
  let weaponBranch = false;
  if (martial) {
    const skill = ab(MARTIAL_ABILITY[type] ?? 29);
    ({ min, max } = martialBaseBounds(type, level, skill));
    speed = baseSpeedForAttackType(type, slow);
  } else if (weapon) {
    weaponBranch = true;
    min = weapon.minDamage;
    max = weapon.maxDamage;
    speed = slow ? Math.trunc(s16(weapon.speed * 3) / 2) : weapon.speed;
  } else {
    speed = slow ? 1800 : UNARMED_BASE_SPEED;
  }
  let energy = computeEnergyUsed(classCombatMultiplier, level, speed, agi);
  // F-050: under-strength wielding (:25403-25412), reqStr > STR compared UNSIGNED.
  let underStrength = false;
  if (weapon && u16(weapon.reqStr) > u16(str)) {
    energy = mulUdiv(energy, (weapon.reqStr - str) * 3 + 200, 200);
    underStrength = true;
  }

  // ── STR damage adjustment (:25499-25515), common to every type, then the clamp.
  max += Math.trunc((str - 50) / 10);
  const strMin = Math.trunc((str - 100) / 10) * 2;
  if (strMin > 0) min += strMin;
  if (max < min) min = max;
  if (min < 0) min = 0;
  if (max < 0) max = 0;

  // ── Worn walk (:25525-25556) and the weapon's own AC/accuracy (weapon branch only).
  const worn = context.items ? wornArmourSums(player, context.items) : null;
  const itemAc = worn ? worn.ac + (weaponBranch ? weapon!.acValue : 0) : 0;
  let localC = (worn?.acc ?? 0) + (weaponBranch ? weapon!.accuracy : 0);

  // ── Word [0] to-hit.
  let accuracy: number;
  let backstabStat: number | undefined;
  if (type === AttackType.Backstab) {
    // F-115 (:25557-25576): trunc(ab116/2) + ((stealth + AGI) >> 1), −15 for a 102-only stealther,
    // +5 with both 102 and 103; −10 on the off-guard latch.
    let l26 = u16(player.stealth + agi) >>> 1;
    if (stealth102) l26 += stealth103 ? 5 : -15;
    accuracy = Math.trunc(ab(BACKSTAB_TOHIT_ABILITY) / 2) + l26;
    if (context.flag6e3) accuracy -= 10;
  } else {
    // F-029/F-064 (:25580-25622): local_c = weapon + worn accuracy, 1 when zero, + the encumbrance
    // bonus (which also lands on dodge) while HP > 0; accuracy = 2*((cc-1)*2 + level/2 + local_c/2
    // + (cc-1)*isqrt(level)) + (STR-50)/3 + (AGI-50)/6, C truncation throughout.
    if (localC === 0) localC = 1;
    if (enc < 33 && player.hp > 0) {
      localC += 15 - Math.trunc(enc / 10);
      dodge += 10 - Math.trunc(enc / 10);
    }
    const cc1 = classCombatMultiplier - 1;
    let isqrt = 0;
    while ((isqrt + 1) * (isqrt + 1) <= level) isqrt++;
    accuracy =
      2 * (cc1 * 2 + (level >>> 1) + Math.trunc(localC / 2) + cc1 * isqrt) +
      Math.trunc((str - 50) / 3) +
      Math.trunc((agi - 50) / 6);
  }
  accuracy += player.accuracy; // 0x6f7, raw (:25624)

  // ── Word [1] to-hit defense (:25619-25631) + ability 2 (quartered under type 4).
  let defense: number;
  let backstabResist: number;
  if (worn) {
    const base = Math.trunc(itemAc / 10);
    defense = base + slot(2);
    backstabResist = Math.trunc((base + player.perception) / 2) + Math.trunc(slot(2) / 4);
  } else {
    // Legacy (no item table): the cached F-080 AC sum, which already folds ability 2 + natural armour.
    defense = Math.floor(player.armorClass / 10);
    backstabResist = Math.trunc((defense + player.perception) / 2);
  }

  // ── Max-damage slot 0x6fb (ability 4) (:25632).
  max += player.plusMaxDamage;

  // ── Word [3] DR (:25633-25636): worn DR + ability 7, scaled by (100 + ability 99)%.
  const drBase = s16(worn ? worn.dr + slot(7) : player.absorption);
  let absorption = s16(Math.trunc(Math.imul(drBase, slot(99) + 100) / 100));

  // ── Martial per-maneuver bonus (:25638-25659): accuracy id, and the damage id on both bounds.
  if (martial) {
    accuracy += ab(MARTIAL_ACC_ABILITY[type] ?? 0);
    const dmg = ab(MARTIAL_DMG_ABILITY[type] ?? 0);
    min += dmg;
    max += dmg;
  }

  // ── Initiating type 4 (:25660-25686): substituted bounds, and the swing costs maxEnergy.
  let backstabMinDamage: number | undefined;
  let backstabMaxDamage: number | undefined;
  if (initiating === AttackType.Backstab) {
    // F-108: pre = ab117 + 2*min + (2*level + stealth/10) / 2*max + ... + ab118; a 102-only
    // stealther takes ×75/100; then × (100 + level) / 100 via LXMUL/LUDIV (unsigned).
    const l26 = 2 * level + Math.trunc(player.stealth / 10);
    let bMin = s16(ab(BACKSTAB_BONUS_MIN_ABILITY) + 2 * min + l26);
    let bMax = s16(2 * max + l26 + ab(BACKSTAB_BONUS_MAX_ABILITY));
    if (stealth102 && !stealth103) {
      bMin = Math.trunc(s16(bMin * 75) / 100);
      bMax = Math.trunc(s16(bMax * 75) / 100);
    }
    backstabMinDamage = s16(mulUdiv(bMin, level + 100, 100));
    backstabMaxDamage = s16(mulUdiv(bMax, level + 100, 100));
    energy = maxEnergy;
  } else if (slot(87) !== 0) {
    // Ability 87 speed (0x7a1) rescales the energy word: u32(energy * speed87) / 100 (:25687-25693).
    energy = mulUdiv(energy, slot(87), 100);
  }

  // ── Party rank (:25697-25708): the to-hit half is skipped for a jumpkick.
  const rank = context.partyRank ?? 0;
  if (rank !== 0) {
    if (rank !== 2) {
      if (type !== AttackType.Jumpkick) accuracy += 15;
      bonusAc -= 10;
    }
    if (type !== AttackType.Jumpkick) accuracy -= 10;
    bonusAc += 15;
  }

  // ── Cannot see (:25709-25716): blind (ability 107 → 0x6e3&0x10) or light > 900: −10 to-hit, −10 bonus AC.
  if ((abilityValues ? hasAbilitySource(abilityValues, 107) : ab(107) !== 0) || (context.lightLevel ?? 0) > 900) {
    accuracy -= 10;
    bonusAc -= 10;
  }

  // ── Natural armour 0x7a3 (ability 10) (:25717-25741): divided by the worn armour class, quartered under type 4.
  const nat = worn ? slot(10) : 0;
  if (nat !== 0) {
    let v = nat;
    if (worn!.t9) v = Math.trunc(v / 4);
    else if (worn!.t7or8) v = Math.trunc(v / 3);
    else if (worn!.t3to6) v = Math.trunc(v / 2);
    defense += v;
    backstabResist += Math.trunc(v / 4);
  }

  // ── Encumbrance energy multiplier (:25744-25747): × (enc/2 + 75) / 100.
  energy = mulUdiv(energy, Math.trunc(enc / 2) + 75, 100);

  // ── Quick & Deadly (:25748-25760): a sub-200 swing (not under-strength, enc <= 66) adds
  // min(20, 200 - energy + (AGI-50)/10) to crit, halved at 33%+ encumbrance.
  const fastWeapon = energy < 200 && enc <= 66 && !underStrength;
  if (fastWeapon) {
    let qd = 200 - energy + Math.trunc((agi - 50) / 10);
    if (qd > 20) qd = 20;
    crit += enc < 33 ? qd : Math.trunc(qd / 2);
  }

  // ── Energy tail (:25761-25802): +10% unless type 4 or the cast allowance (0x6ed&4) is still
  // unspent this round; bash ×2; smash = maxEnergy; then clamp to [200, maxEnergy].
  if (type !== AttackType.Backstab && !player.castAvailableThisRound) energy = mulUdiv(energy, 110, 100);
  if (type === AttackType.Bash) energy = u32(energy * 2);
  else if (type === AttackType.Smash) energy = maxEnergy;

  // ── Smash stun (0x7ae&0x200) (:25780-25792): to-hit and defense lose the penalty, floored at 0.
  const stunClamp = (v: number): number => (v < STUN_FIGHTER_PENALTY ? 0 : v - STUN_FIGHTER_PENALTY);
  if (player.stunned) {
    accuracy = stunClamp(s16(accuracy));
    defense = stunClamp(s16(defense));
    backstabResist = stunClamp(s16(backstabResist));
  }
  if (energy < 200) energy = 200;
  if (energy > maxEnergy) energy = maxEnergy;

  // Type-4 words live in the backstab fields; [0]/[1] under type 4 ARE them.
  if (type === AttackType.Backstab) backstabStat = s16(accuracy);

  // `_CALCULATE_ATTACK` (:26114-26136) rescales the bounds of kick/jumpkick/bash/smash by
  // (100 + pct)/100, signed; folded here so resolve rolls the final bounds.
  // Under initiating type 4 the words [8]/[9] ARE the substituted bounds (:25660-25686), so every
  // `_CALCULATE_ATTACK` on this fighter rolls them — the type-4 swing AND, after the decay to type 5,
  // the round's discarded phantom swing on the rebuilt 0000=4/0002=5 fighter (F-155).
  const minDamage = backstabMinDamage ?? applyAttackTypeMultiplier(s16(min), type);
  const maxDamage = backstabMaxDamage ?? applyAttackTypeMultiplier(s16(max), type);

  return {
    accuracy: s16(accuracy),
    defense: s16(defense),
    bonusAc: s16(bonusAc),
    absorption,
    energyCost: energy,
    minDamage,
    maxDamage,
    // The bounds above are the DLL's fighter words [8]/[9] AFTER the STR adjustment (:25499),
    // which `_CALCULATE_ATTACK` :26188 rolls inclusively like every other attacker. The old
    // weapon "exclusive top" (F-028) was this STR term seen at STR 40: trunc((40-50)/10) = -1.
    inclusiveDamage: true,
    perception: player.perception,
    critChance: s16(crit),
    dodge: s16(dodge),
    // Word [0x118] = player[0x7a5] = ability 104 (`_UPDATE_DYNAMIC_WITH_ABILITY`) (:25743).
    attackerAccuracyAdjust: s16(slot(104)),
    backstabMinDamage,
    backstabMaxDamage,
    backstabStat,
    backstabResist: s16(backstabResist),
    fastWeapon,
  };
}

export interface MonsterFighterOptions extends MonsterAbilityData {
  /**
   * `_MOVE_MONSTER_TO_FIGHTER`'s alignment argument: the ATTACKING player's
   * `playerAlignmentClass` when the monster defends (`_ATTACK_USER_MONSTER`)
   * NO_ALIGNMENT_CLASS (0xff) when the monster attacks (`_ATTACK_MONSTER_USER` :28066).
   */
  attackerAlignClass?: number;
}

export function buildMonsterFighter(
  monster: MonsterInstance,
  template: MonsterTemplate,
  attackSlot: number,
  opts: MonsterFighterOptions = {},
): FighterStruct {
  const slot = Math.min(attackSlot, template.accuracy.length - 1);
  const ability = (id: number): number => getMonsterAbilityValue(id, monster, template, opts);
  const attackerAlign = opts.attackerAlignClass ?? NO_ALIGNMENT_CLASS;

  // F-141 bonus AC, word [2] (`_MOVE_MONSTER_TO_FIGHTER`, disassembled): when the
  // attacker's alignment class differs from the monster's, class 0 (good) and class 2 (evil)
  // both end on ability 24 — the class-0 arm reads ability 25 and then FALLS THROUGH into the
  // class-2 arm, which overwrites it (no break). Then +10 if the monster has
  // ability 9 on any source. Reproduced as shipped — operator ruled it a MECHANIC 2026-09-30 (Q2;
  // vanilla-bug-fixes.md "Considered and ruled a mechanic"). Do not fix.
  let bonusAc = 0;
  if (monsterAlignmentClass(template.alignment) !== attackerAlign && (attackerAlign === 0 || attackerAlign === 2)) {
    bonusAc = ability(24);
  }
  if (monsterHasAbility(9, monster, template, opts)) bonusAc += 10;

  // Ability 87 rescales the energy word: energy = u32(ability*energy)/100
  // capped at the template's Energy (+0x75), both compared unsigned. No shipped monster
  // source carries 87, so this is exercised by no live instance.
  let energyCost = template.energyCost[slot] ?? 0;
  const energyScale = ability(87);
  if (energyScale !== 0) {
    energyCost = Math.floor(((energyScale * energyCost) >>> 0) / 100);
    if (u16(template.maxEnergy) < energyCost) energyCost = u16(template.maxEnergy);
  }

  // F-139/F-141 item-sourced terms: `_GET_MONSTER_ABILITY_VALUE` over the template AND the
  // monster's items/spells.
  const damageBonus = ability(4);
  return {
    // Accuracy word [0] = the slot accuracy + abilities 22, 105, 106.
    accuracy: (template.accuracy[slot] ?? 0) + ability(22) + ability(105) + ability(106),
    // F-037: TO-HIT defense is the AC field (offset 102), NOT the DR field
    // (offset 100, which the engine mis-named monster.defense). Oracle + MMUD-Explorer
    // CalculateAttackDefense both use AC for the hit roll; DR is damage absorption
    // (F-038). instance.ac carries the spawn-overridden AC (95% of spawns override it),
    // mirroring how .defense carries spawn-overridden DR. Plus ability 2.
    defense: monster.ac + ability(2),
    bonusAc,
    // F-038: monster damage absorption = the DR field (offset 100, monster.defense),
    // subtracted directly from the rolled damage (oracle: a DR-2 dummy turned a 1-5
    // attacker into {glance,glance,1,2,3} — max 5-2=3). The DLL stores the fighter
    // absorption as DR*10 (_MOVE_MONSTER_TO_FIGHTER) and calculateDamage divides by 10
    // (== the player/item absorption convention), so feed DR*10 here, plus ability 7
    // (F-141: the Bloody Executioner's hood, 7 = -10, reads 40 not 50).
    // BF-002 (F-141): the DLL holds DR*10 in a signed 16-bit word, so DR >= 3277 wraps
    // (DR 9999 -> -31082) and _CALCULATE_ATTACK's `- word[3]/10` then ADDS ~3108 damage to
    // Timelord #370 / Spacelord #539 / grey portal #596. Vanilla bug, fixed with a note: the
    // engine keeps the unwrapped product, so DR 9999 blocks the swing as intended.
    absorption: monster.defense * 10 + ability(7),
    energyCost,
    minDamage: (monster.minDamage[slot] ?? 0) + damageBonus,
    maxDamage: (monster.maxDamage[slot] ?? 0) + damageBonus,
    // The DLL monster fighter has no perception word; ability 34 is its DODGE (below).
    perception: 0,
    // F-072 (decompile _MOVE_MONSTER_TO_FIGHTER 26002): monsters have crit chance 0 —
    // they NEVER crit (though _CALCULATE_ATTACK still draws the crit roll 1FD8 on a hit).
    critChance: 0,
    // F-139: dodge word [10] (byte 0x14) = ability 34 over the template AND the monster's
    // items (:26000). Gates the neg-dodge draw (< 0) and the dodge roll (> 0).
    dodge: ability(34),
    // Word [0x118] (byte 0x230) = ability 104; `_CALCULATE_ATTACK` adds the DEFENDER's word to
    // the attacker's accuracy on the ordinary hit roll.
    attackerAccuracyAdjust: ability(104),
    // F-072: monster damage uses the DLL's INCLUSIVE unified line. _MOVE_MONSTER_TO_FIGHTER
    // (25998-25999) loads the fighter max/min DIRECTLY from the monster data with NO -1
    // (unlike weapons, F-028), and _CALCULATE_ATTACK 26188 rolls `genrnd(0, (max-min)+1)`
    // → damage [min,max] inclusive. The engine's default (weapon) path is exclusive
    // (`genrnd(0, max-min)` → [min,max-1]), which under-rolled monster damage by 1 and
    // mis-sized the genrnd arg. ORACLE-CONFIRMED: giant rat (data max 10, min 2) drew
    // genrnd(0,9) = (10-2)+1, not genrnd(0,8) (logs/monoff-window.csv, 2026-07-05).
    inclusiveDamage: true,
    // F-115 (`_MOVE_MONSTER_TO_FIGHTER` :25984-25989): the type-4 backstab defender
    // RESIST term, folded from the monster's live defense/dodge field `[0x10c]` and the
    // template BSDefence byte (offset +0x6e):
    //   backstabResist = (monsterInstance[0x10c]/2 + BSDefence*2)/2   (integer truncation)
    // Consumed by resolveAttack ONLY on the type-4 swing. `[0x10c]` is the SAME field the
    // ordinary hit reads (the DLL `else` branch feeds it straight); the engine's ordinary
    // hit reads `monster.ac` (F-037/F-076). `[0x10c]`→monster.ac is now CONFIRMED (F-117,
    // 2026-08-26): the decompile shows `[0x10c]` is a direct copy of template AC at spawn
    // (`_GENERATE_MONSTER` :22161, 16-bit stride byte offset 102), with the WCCACMSR spawn
    // override taking precedence — exactly the engine's `spawn.ac>0?spawn.ac:base.ac`. A
    // live causal AC-arm capture pinned it (template AC 5→100 dropped the ordinary connect
    // rate ~6x). The earlier ~112 was a back-computation (retracted) — likely regime-mixing
    // (live abilities-absent hit-rate vs the armed attacker stat 57); see F-117 for detail.
    // Ability 2 lands on word [1] AFTER this fold, so it adds to the resist too.
    backstabResist: Math.trunc((Math.trunc(monster.ac / 2) + template.bsDefence * 2) / 2) + ability(2),
  };
}
