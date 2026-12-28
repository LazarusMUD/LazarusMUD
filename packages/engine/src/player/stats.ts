import type { AbilityEntry } from "../types/common.js";
import type { Player } from "../types/player.js";
import type {
  ClassTemplate,
  GameData,
  ItemTemplate,
  RaceTemplate,
} from "../types/templates.js";
import {
  type AccumulatedAbilities,
  accumulateAbilities,
  getAbility,
  hasAbility,
  hasAbilitySource,
  negateValues,
  PresenceAbilities,
  spellNegations,
} from "./abilities.js";
import {
  recalcNamedWords,
  critBase,
  disarmTraps,
  effectiveNaturalArmor,
  maxEncumbrance,
  maxWeight,
  naturalArmorScale,
  perception,
  picklocks,
  spRegenRate,
  stealth,
  thievery,
  tracking,
  traps,
} from "./formulas.js";
import { factTable } from "../originals/factTables.js";
import { s16 } from "../util/int16.js";

// Ability IDs from the DLL's ability table (mmud/docs/mechanics/abilities.md).
// IDs marked "confirmed" are verified against DLL binary extraction (confidence 5).
// IDs 900+ are placeholders for engine parameters that don't map to a DLL ability;
// they return 0 from lookups, which is correct until the mapping is resolved.
export const AbilityId = {
  // --- Confirmed (DLL abilities.md) ---
  Accuracy: 22,           // max-only semantics (also 105, 106 share this)
  DodgeBonus: 34,         // "Dodge" — dual purpose: dodge stat + accuracy display
  NaturalArmor: 10,       // "AC Blur" — natural armor accumulator at player[0x7A3]
  HpBonus: 88,            // "MaxHP" — added to computed max HP
  SpBonus: 69,            // "MaxMana" — added to spell power calculation
  SpRegenBonus: 70,       // "Spellcasting" — spell casting display stat (misleading name)
  Meditate: 187,          // "Meditate": `_CMD_MEDITATE` prints nothing without it (commands/meditate.ts)
  Stealthy: 103,          // "ClassStealth" — class grants stealth capability
  LightFooted: 102,       // "RaceStealth" — race grants stealth; -15 when solo
  StealthBonus: 27,       // "Stealth" — bonus added directly to stealth total
  ThieveryAbility: 39,    // "Thievery" — has-check and value
  ThieveryValue: 39,      // same ability — value used in formula
  TrackingAbility: 38,    // "Tracking" — has-check and value
  TrackingValue: 38,      // same ability — value used in formula
  PicklocksAbility: 37,   // "Picklocks" — has-check
  PicklocksValue: 180,    // "PickLocksValue" — DLL secondary bonus added to the formula
  FindTraps: 40,          // "FindTraps" — has-check and primary detection value
  DisarmTraps: 41,        // "DisarmTraps" — disarm skill bonus
  FindTrapsValue: 179,    // additional detection bonus (additive with 40)
  Punch: 29,
  Kick: 30,
  Jumpkick: 35,
  MartialArtsBase: 34,    // "Dodge" — also used in martial arts display stat
  MartialArtsBonus: 58,   // "Crits" — crit chance bonus at player[0x79B]
  Crits: 58,              // alias of the above: the combat crit-chance ability
  Encumbrance: 96,        // "Encumbrance" (0x60) — _GET_MAX_WEIGHT percentage bonus (Dwarf +20)

  // --- Placeholder (no DLL ability mapping found) — no-finding: engine-side IDs for DLL struct fields, not a missing mechanic ---
  // F-103 verified 2026-07-28: `player[0x463]`/`[0x467]` have NO WRITER anywhere in the
  // decompile — only a zeroing at character creation and the read in the maxHp/maxSp
  // formulas — so these terms are permanently zero in VANILLA too, and keeping them at zero
  // is faithful rather than a gap. The REAL gear HP/mana channel is `HpBonus` 88 / `SpBonus`
  // 69 above (the DLL's `_GET_USER_ABILITY_VALUE(0x58/0x45)` terms), which are already wired
  // and are granted by real items and spells. Gated by `player/abilityReachability.test.ts`.
  EquipmentHpBonus: 900,  // DLL uses player[0x463] struct field, not an ability — never written
  EquipmentSpBonus: 901,  // DLL uses player[0x467] struct field, not an ability — never written
  ThieveryBonus: 902,     // DLL thievery uses only ability 39, no separate bonus
  TrackingBonus: 903,     // DLL tracking uses only ability 38, no separate bonus

  // --- Confirmed via the golden oracle status matrix (10 races) ---
  SpellAccuracyBonus: 36,  // "SpellAccuracy" (0x24) — spell-accuracy stat 0xc0 = MagicRes display (F-004)
  PerceptionBonus: 77,     // "Perception" ability — added to the perception stat 0x5f1 (F-003)
  NaturalArmorAc: 2,       // "AC" ability — flat natural armor class (F-007)
  DamageReduction: 7,      // "DR" ability — damage reduction / absorption display (F-007)
  MinDamage: 1,            // "Damage" ability — +min damage, added to ALL attacks (F-033)
  MaxDamage: 4,            // "MaxDamage" ability — +max damage, added to ALL attacks (F-033)
  SpellcastingBonus: 70,   // "Spellcasting" (0x46) — added to the Spellcasting stat 0x5f9 (F-010)
} as const;

// F-174: the class+level floors of three abilities held in the player+0x722 grant table. `_LOAD_PLAYER`
// and `_SAVE_PLAYER` ZERO a 0x20 / 0xba / 0xbb slot whose holder is not a listed class at the
// listed level; nothing in the DLL writes them there except the script engine (`_PERFORM_MATCHED_ACTION` ->
// ). So the table is a cap on quest grants, not a grant: a plain L20 Mage has no 187
// (live 2026-10-15, multisession/aplus6.json: MEDITATE silent before and after a save). The floors are the world's
// `level_gated_abilities` fact table (originals/factTables.ts, O75: decoded from those compares in the operator's DLL).

/** Whether a class at a level may keep a level-gated ability (always true for an ability the table does not list). */
export function keepsLevelGatedAbility(abilityId: number, classId: number, level: number): boolean {
  const gate = factTable("level_gated_abilities").find((g) => g.abilityId === abilityId);
  if (!gate) return true;
  return gate.floors.some((f) => f.classId === classId && level >= f.minLevel);
}

/**
 * The `_LOAD_PLAYER` / `_SAVE_PLAYER` pass over the grant table: an unqualified 0x20 / 0xba / 0xbb slot's id is zeroed
 * and its value kept (class-floor pass; live 2026-10-30, meditate-grant.json: abils[0] 0, abilvals[0] 1).
 */
export function stripLevelGatedGrants(player: Pick<Player, "abilityGrants" | "classId" | "level">): void {
  for (const g of player.abilityGrants ?? []) {
    if (g.id !== 0 && !keepsLevelGatedAbility(g.id, player.classId, player.level)) g.id = 0;
  }
}

export function gatherAbilitySources(
  player: Player,
  race: RaceTemplate,
  cls: ClassTemplate,
  gameData: GameData,
  // The LIVE getter `_GET_USER_ABILITY_VALUE` reads each item through `_GET_ITEM_ABILITY_VALUE`,
  // which returns the item's FIRST matching slot only (a duplicated id on one item counts once —
  // the jeweled dirk #1594 carries 117 twice, 20 then 15, and `_MOVE_PLAYER_TO_FIGHTER` reads 20;
  // playerFighter.truthTable.test.ts). Spell/race/class entries still all sum. Set true when the
  // map feeds a live-getter consumer (the fighter build); default keeps every entry.
  itemFirstMatch = false,
  // Filled with the indexes of the spell sources that fail `user_has_ability`'s slot test (F-266; presentIds).
  slotFailing?: Set<number>,
): AbilityEntry[][] {
  // Source order is the DLL _UPDATE_DYNAMIC_STATS walk: grant table
  // spells, race, class, worn, weapon, carried. Order only matters for id 87 (AVERAGE, F-129).
  const sources: AbilityEntry[][] = [];
  const itemAbilities = (t: { abilities: AbilityEntry[] }): AbilityEntry[] =>
    itemFirstMatch ? t.abilities.filter((a, i, all) => all.findIndex((b) => b.id === a.id) === i) : t.abilities;

  // The player+0x722 grant table: the quest-script grants (`giveability` / `addability`
  // quests/script.ts), level-gated ones included (stripped at load and save, F-174).
  const granted = (player.abilityGrants ?? []).filter((g) => g.id !== 0);
  if (granted.length > 0) sources.push(granted);

  // DLL _UPDATE_DYNAMIC_STATS re-apply: a spell ability entry with
  // value 0 takes the slot's stored cast magnitude (player+0x54 = ActiveSpell.power);
  // a nonzero value is used as-is. 124 (NegateAbility) skips the substitution — the
  // DLL routes it to a deferred _NEGATE_DYNAMIC_WITH_ABILITY pass with its raw value;
  // that pass is `negateDynamic` / `updateDynamicFlags` (F-265), the getter's own negation `userAbilityMap`.
  for (const [slot, spell] of player.activeSpells.entries()) {
    if (spell == null) continue;
    const t = gameData.spells.get(spell.spellId);
    if (t) {
      if (t.abilitySlotMask !== undefined && (t.abilitySlotMask & (1 << slot)) === 0) slotFailing?.add(sources.length);
      sources.push(t.abilities.map((a) =>
        a.value === 0 && a.id !== 124 ? { id: a.id, value: spell.power } : a,
      ));
    }
  }

  sources.push(race.abilities, cls.abilities);

  for (const item of player.equipment) {
    if (item == null) continue;
    const t = gameData.items.get(item.templateId);
    if (t) sources.push(itemAbilities(t));
  }

  if (player.weapon) {
    const t = gameData.items.get(player.weapon.templateId);
    if (t) sources.push(itemAbilities(t));
  }

  // F-132: carried items count too — every inventory item that is
  // not a weapon (type 1) and not wearable (wornOn 0): scrolls, boats, ladders, gems.
  // One contribution per inventory slot.
  for (const item of player.inventory) {
    if (item == null) continue;
    const t = gameData.items.get(item.templateId);
    if (t && t.type !== 1 && t.wornOn === 0) sources.push(itemAbilities(t));
  }

  return sources;
}

/**
 * The live `_USER_HAS_ABILITY` / `_GET_USER_ABILITY_VALUE` view: every source summed, items read
 * first-match. Presence = `.has(id)`; value = `.get(id) ?? 0`. Empty when race/class are unknown.
 */
export function liveUserAbilities(player: Player, gameData: GameData): AccumulatedAbilities {
  const race = gameData.races.get(player.raceId);
  const cls = gameData.classes.get(player.classId);
  if (!race || !cls) return new Map();
  return userAbilityMap(player, race, cls, gameData, true);
}

/**
 * The window between an ability-source change and the DLL's next `update_dynamic_stats`. That call
 * re-derives the dynamic fields (the ST_FROMABILS / ST2_FROMABILS status bits, acbonus 2, avbonus 22/105/106, dmgbonus 4,
 * critbonus 58, drbonus 7, drpct 99, energyuse 87, shield 10, defmod 104, healrate 123, manarate 145, roomlight 14) from
 * every source. It runs from `calculate_secondary_stats` (its first act), `slow_update_character`
 * `cmd_any_attack`, `check_confusion` and the muted branch of `execute_input`.
 * The quest grant ops (`giveability` / `addability` / `removeability`, perform_matched_action) write the +0x722
 * slots without it, and so does `one_time_race_change` (not ported: SYS-character-creation/one-time-race-change).
 * So do cmd_give (the giver), sell_item and rob_user (the victim): `remove_item_from_inventory` only
 * undoes ability 88 / 160 and the weight. Until the next refresh, readers of the dynamic fields see the sources as they
 * were. The engine holds the grants, race and item slots at the first such change and drops the hold at every refresh
 * (SYS-rest-meditate/derived-refresh-window, SYS-rest-meditate/secondary-recalc-give-sell-rob).
 * The live getters (`user_has_ability` / `get_user_ability_value`) never wait: they keep reading `liveUserAbilities`.
 */
export function holdDynamicSources(player: Player): void {
  if (player.dynamicSources) return;
  player.dynamicSources = {
    abilityGrants: (player.abilityGrants ?? []).map((g) => ({ ...g })),
    raceId: player.raceId,
    items: { weapon: player.weapon, equipment: [...player.equipment], inventory: [...player.inventory] },
  };
}

/** The ability map the dynamic fields were derived from: the live sources, with grants and race as of the last refresh. */
export function dynamicAbilityMap(player: Player, gameData: GameData, itemFirstMatch = true): Map<number, number> {
  const held = player.dynamicSources;
  const view = held ? { ...player, ...held.items, abilityGrants: held.abilityGrants, raceId: held.raceId } : player;
  const race = gameData.races.get(view.raceId);
  const cls = gameData.classes.get(view.classId);
  if (!race || !cls) return new Map();
  return userAbilityMap(view, race, cls, gameData, itemFirstMatch);
}

/**
 * `_GET_MAX_WEIGHT` after an item left without `calculate_secondary_stats` (GIVE, SELL, ROB): the cached
 * base (`maxwgt`) with ability 96 read live, so a sold encumbrance item stops counting at once.
 */
export function refreshMaxWeight(player: Player, gameData: GameData): void {
  if (player.maxWeightBase === undefined) return;
  player.maxEncumbrance = maxWeight(player.maxWeightBase, getAbility(liveUserAbilities(player, gameData), AbilityId.Encumbrance));
}

/** The held map for a slot-backed reader, or undefined when nothing is held (the reader's live map is the same). */
export function heldDynamicMap(player: Player, gameData: GameData, itemFirstMatch = true): Map<number, number> | undefined {
  return player.dynamicSources ? dynamicAbilityMap(player, gameData, itemFirstMatch) : undefined;
}

/**
 * `update_dynamic_stats` at a refresh point other than `calculate_secondary_stats` (which recomputes everything itself):
 * drop the hold and re-derive the dynamic fields the engine stores. The status bits, DR, shield, energy, defmod, regen
 * rates and light are read through {@link dynamicAbilityMap}, so dropping the hold refreshes them.
 */
export function updateDynamicStats(player: Player, gameData: GameData): void {
  if (!player.dynamicSources) return;
  delete player.dynamicSources;
  const race = gameData.races.get(player.raceId);
  const cls = gameData.classes.get(player.classId);
  if (!race || !cls) return;
  writeDynamicFields(player, userAbilityMap(player, race, cls, gameData), activeSpellNegations(player, gameData));
}

/** The dynamic fields `calculateSecondaryStats` stores: avbonus (0x6f7), dmgbonus (0x6fb), critbonus (0x79b) and the status flags. */
function writeDynamicFields(player: Player, ab: AccumulatedAbilities, negated: ReadonlySet<number>): void {
  player.plusMaxDamage = getAbility(ab, AbilityId.MaxDamage);
  player.critChance = getAbility(ab, AbilityId.Crits);
  player.accuracy = getAbility(ab, AbilityId.Accuracy);
  // DLL 24-entry table: ability 67 ORs 0x04 (quick), ability 68 ORs 0x02 (slow)
  // into player[0x7AE]. Applied to movement delay in _CMD_MOVE.
  // A spell's (124, X) slot clears X's flag again at the end of the pass (negate_dynamic_with_ability, F-265).
  const flag = (id: number) => hasAbilitySource(ab, id) && !negated.has(id);
  player.hasQuickness = flag(67);
  player.hasSlowness = flag(68);
  player.held = flag(74);
  player.afraid = flag(60);
  player.blind = flag(107); // ST_BLIND (SYS-spells/blind-user-status)
}

/** The ids the player's active spells negate ((124, X) slots; F-265). */
export function activeSpellNegations(player: Pick<Player, "activeSpells">, gameData: GameData): Set<number> {
  const lists: AbilityEntry[][] = [];
  for (const s of player.activeSpells) {
    const t = s == null ? undefined : gameData.spells.get(s.spellId);
    if (t) lists.push(t.abilities);
  }
  return spellNegations(lists);
}

/**
 * The accumulated ability map with the getter's spell negation applied (`get_user_ability_value`, : a
 * (124, X) slot on an active spell makes X's total 0; presence is kept, as `user_has_ability` ignores negations). F-265.
 */
export function userAbilityMap(
  player: Player,
  race: RaceTemplate,
  cls: ClassTemplate,
  gameData: GameData,
  itemFirstMatch = false,
): Map<number, number> {
  const slotFailing = new Set<number>();
  const sources = gatherAbilitySources(player, race, cls, gameData, itemFirstMatch, slotFailing);
  const values = negateValues(accumulateAbilities(...sources), activeSpellNegations(player, gameData));
  return new PresenceAbilities(values, presentIds(sources, slotFailing));
}

/**
 * The ids `user_has_ability` finds: exact ids, skipping the spell in character slot i whose record's
 * ability slot i is empty (sic; F-266). The value getter walks every slot.
 */
function presentIds(sources: AbilityEntry[][], slotFailing: ReadonlySet<number>): Set<number> {
  const present = new Set<number>();
  sources.forEach((list, k) => {
    if (!slotFailing.has(k)) for (const a of list) present.add(a.id);
  });
  return present;
}

export function calculateSecondaryStats(
  player: Player,
  race: RaceTemplate,
  cls: ClassTemplate,
  gameData: GameData,
): void {
  // `update_dynamic_stats` is the first act of `calculate_secondary_stats`: the hold ends here.
  delete player.dynamicSources;
  const negated = activeSpellNegations(player, gameData);
  const ab = userAbilityMap(player, race, cls, gameData);
  // The words `_CALCULATE_SECONDARY_STATS` writes read the LIVE getter (`_GET_USER_ABILITY_VALUE`
  // `_USER_HAS_ABILITY`: items first-match). Diffed word by word: secondaryStats.truthTable.test.ts.
  const live = userAbilityMap(player, race, cls, gameData, true);

  // maxHp reads the NATURAL HEA (+0x9c), so a HEA buff (ability 47) does not move it.
  const named = recalcNamedWords({
    level: player.level,
    classHpPerLevel: cls.hpPerLevel,
    raceHpPerLevel: race.hpPerLevel,
    castingType: cls.castingType as number,
    spellMultiplier: cls.spellMultiplier,
    int: player.stats.int,
    wil: player.stats.wil,
    chr: player.stats.chr,
    natHea: player.naturalStats.hea,
    hpMod: player.initialHpModifier,
    ab: live,
  });
  player.maxHp = named.maxHp;

  // The DLL keeps the STR-only base at player+0xb2 and applies ability 96 in every
  // `_GET_MAX_WEIGHT` call (the live getter); every engine consumer of maxEncumbrance is a `_GET_MAX_WEIGHT`
  // call site, so the effective capacity is stored here (and by refreshMaxWeight).
  player.maxWeightBase = maxEncumbrance(player.stats.str);
  player.maxEncumbrance = maxWeight(player.maxWeightBase, getAbility(live, AbilityId.Encumbrance));

  player.critBase = critBase(
    player.level,
    player.stats.int,
    player.stats.agi,
    player.stats.chr,
  );

  // F-033: +damage secondary stats (DLL nPlusMinDamage/nPlusMaxDamage) = aggregated
  // item abilities 1 (min) / 4 (max) from worn gear. CalculateAttack adds these to
  // ALL attacks (weapon + martial + fists), line 1580-81. 67 items carry ability 4
  // (gauntlets of power, belt of might, …); 0 currently carry ability 1. (Spell
  // +damage buffs will add to the same fields once buffs are implemented.)
  player.plusMinDamage = getAbility(ab, AbilityId.MinDamage);
  player.plusMaxDamage = getAbility(ab, AbilityId.MaxDamage);

  // F-032: combat crit CHANCE (player[0x79B]) = aggregated "Crits" ability (58)
  // from class/race/worn gear — NOT critBase. This is only the INNATE/gear part:
  // Mystic/Ninja classes grant 10, Dark-Elf race grants 1, 60 items (weapons +
  // accessories) carry it; all other classes start at 0 here. Note this is NOT the
  // whole crit chance — the Quick & Deadly bonus (added per-attack in fighter.ts,
  // up to +20 for fast/low-energy swings) lets ANY class crit at higher level /
  // AGI / weapon speed. So a leveled high-AGI Warrior DOES crit (energy/swing < 200).
  player.critChance = getAbility(ab, AbilityId.Crits);

  player.spellAccuracy = s16(named.spellAccuracy); // the same word, kept signed (as before)
  // The raw +0x5f9 word: a non-caster's is 2 * level - 150 (+ the rest), a kai's carries +500. STATUS prints it for
  // casting types 1-4 only.
  player.spellcasting = named.spellcasting;

  // Displayed "Perception" (0x5ed) — pure stat formula, no critBase/level/tracking (F-011).
  player.perception = perception(
    player.stats.int,
    player.stats.wil,
    player.stats.chr,
    getAbility(ab, AbilityId.PerceptionBonus),
  );

  player.stealth = stealth(
    player.stats.agi,
    player.level,
    player.stats.chr,
    player.stats.int,
    hasAbility(ab, AbilityId.Stealthy),
    hasAbility(ab, AbilityId.LightFooted),
    getAbility(ab, AbilityId.StealthBonus),
  );

  player.thievery = thievery(
    player.stats.agi,
    player.stats.int,
    player.stats.chr,
    player.level,
    hasAbility(live, AbilityId.ThieveryAbility),
    getAbility(live, AbilityId.ThieveryValue),
  );

  player.tracking = tracking(
    player.stats.int,
    player.stats.wil,
    player.stats.chr,
    player.level,
    hasAbility(live, AbilityId.TrackingAbility),
    getAbility(live, AbilityId.TrackingValue),
  );

  player.picklocks = picklocks(
    player.stats.agi,
    player.stats.int,
    player.level,
    hasAbility(live, AbilityId.PicklocksAbility),
    getAbility(live, AbilityId.PicklocksAbility),
    getAbility(live, AbilityId.PicklocksValue),
  );

  player.traps = traps(
    player.stats.int, // F-024: traps uses INT, not STR (DLL _CALCULATE 4180)
    player.stats.agi,
    player.stats.chr,
    player.level,
    hasAbility(live, AbilityId.FindTraps),
    getAbility(live, AbilityId.FindTraps),
    getAbility(live, AbilityId.FindTrapsValue),
  );

  // Gated on ability 40 like traps (one DLL block), valued by ability 41.
  player.disarmTraps = disarmTraps(
    player.stats.int,
    player.stats.agi,
    player.stats.chr,
    player.level,
    hasAbility(live, AbilityId.FindTraps),
    getAbility(live, AbilityId.DisarmTraps),
  );

  player.maxSp = named.maxMana;

  player.spRegen = spRegenRate(
    cls.castingType,
    player.level,
    player.stats,
    cls.spellMultiplier,
    getAbility(ab, AbilityId.SpRegenBonus),
  );

  // DLL _CALCULATE_SECONDARY_STATS lines 4314-4333: martial arts display stat.
  // combatRating (0x6FD) is the same formula as critBase — reuse it.
  const martialArtsBase = getAbility(ab, AbilityId.MartialArtsBase);
  const martialArtsBonus = getAbility(ab, AbilityId.MartialArtsBonus);
  const maBase = martialArtsBase + player.critBase + martialArtsBonus +
    Math.floor(player.stats.chr / 10) +
    Math.floor(player.stats.agi / 5) +
    Math.floor(player.level / 5);
  player.martialArts = hasAbility(ab, AbilityId.Jumpkick)
    ? (maBase + player.level) * 2
    : maBase;

  computeEquipmentDefense(player, ab, gameData);

  player.accuracy = getAbility(ab, AbilityId.Accuracy);

  // F-036: dodge RATING (DLL CalcDodge, MMUD-Explorer 2458-2471) =
  //   trunc(level/5) + trunc((CHR-50)/5) + trunc((AGI-50)/3) + plusDodge
  //   + (when encumbrance% < 33) 10 - trunc(encumbrance%/10).
  // plusDodge = the aggregated "Dodge" ability (34) from class/race/gear. The engine
  // previously used ONLY plusDodge, so an ungeared character had dodge 0 and NEVER
  // dodged — but vanilla dodges from level/AGI/CHR alone (oracle: a fresh char dodges).
  const plusDodge = getAbility(ab, AbilityId.DodgeBonus);
  let dodge =
    Math.trunc(player.level / 5) +
    Math.trunc((player.stats.chr - 50) / 5) +
    Math.trunc((player.stats.agi - 50) / 3) +
    plusDodge;
  // F-081: `player.encumbrance` is ALREADY the load PERCENTAGE — `updateEncumbrance`
  // (DLL _UPDATE_WEIGHT_CARRIED + _GET_ENCUMBRANCE_PERCENT) stores `weight*100/maxEnc`
  // there, and every other reader (combatAccuracy, energyPerSwing, quickAndDeadlyBonus,
  // moveDelay, the inventory display) treats it as a percent. This line re-divided it by
  // maxEncumbrance, so encumPct collapsed to ~0 for every character: the bonus was ALWAYS
  // the full +10 and the >=33% cut-off (F-036) could never fire — a heavily loaded player
  // dodged like an empty-handed one. ORACLE (2026-07-24 armored end-to-end capture): a
  // 17%-loaded L1 warrior dodged on exactly 8 of 100 rolls == dodgeChance(dodge 4, acc 45),
  // i.e. bonus 9 = 10 - floor(17/10) — not the 10 (dodge 5 -> chance 10) the old line gave.
  const encumPct = player.encumbrance;
  if (encumPct < 33) dodge += 10 - Math.trunc(encumPct / 10);
  player.dodge = dodge;

  writeDynamicFields(player, ab, negated);

  // F-112: ability 186 ("PerfectStealth", 0xba). `_CMD_SNEAK` (L54149)
  // checks `_USER_HAS_ABILITY(0xba)` and, when true, skips the GENRDN roll and primes
  // SNEAK unconditionally. Presence-only (a capability flag), like the stealth abilities.
  player.perfectStealth = hasAbility(ab, 186);
}

function computeEquipmentDefense(
  player: Player,
  ab: AccumulatedAbilities,
  gameData: GameData,
): void {
  const { acSum, dr } = armourRatingSums(player, ab, gameData);
  // Unclamped: the display clamp lives in `armourRating` (the status sheet); the combat
  // builder reads the same sum through `floor(armorClass/10)` (F-080).
  player.armorClass = acSum;
  player.absorption = dr;
}

/**
 * DLL `_GET_ARMOUR_RATING` before its final clamp.
 * - weapon slot (player+0x617): its AC (item+0x342) counts, NO type gate; its DR does not.
 * - each worn slot (player+0x61f, 20 slots): only TYPE-0 (armour, item+0x2f4) items count:
 *   AC += acValue, DR += absorption (item+0x39b), and its armourType (item+0x396) sets the
 *   natural-armour divisor flag (see `naturalArmorScale`).
 * - natural armour: ability 10 (`_GET_USER_ABILITY_VALUE(10)`), trunc(value/divisor)*10.
 * - ability 2 (AC) adds value*10 to AC; ability 7 (DR) adds its RAW value to DR.
 * Both sums are in TENTHS: the status sheet prints trunc(AC/10) / trunc(DR/10).
 * Truth tables: `scripts/dll-driver/configs/armour_rating_*.json`.
 */
export function armourRatingSums(
  player: Player,
  ab: AccumulatedAbilities,
  gameData: GameData,
): { acSum: number; dr: number } {
  let acSum = 0;
  let dr = 0;
  let hasType3to6 = false;
  let hasType7or8 = false;
  let hasType9 = false;

  if (player.weapon) {
    const w = gameData.items.get(player.weapon.templateId);
    if (w) acSum += w.acValue;
  }

  for (const item of player.equipment) {
    if (item == null) continue;
    const t = gameData.items.get(item.templateId);
    if (!t || t.type !== 0) continue;
    acSum += t.acValue;
    dr += t.absorption;
    if (t.armourType >= 3 && t.armourType <= 6) hasType3to6 = true;
    else if (t.armourType === 7 || t.armourType === 8) hasType7or8 = true;
    else if (t.armourType === 9) hasType9 = true;
  }

  const natArmor = getAbility(ab, AbilityId.NaturalArmor);
  if (natArmor !== 0) {
    acSum += effectiveNaturalArmor(
      natArmor,
      naturalArmorScale(hasType3to6, hasType7or8, hasType9),
    );
  }

  // Ability 2 (AC) in whole points -> tenths; ability 7 (DR) is already in tenths
  // (Half-Ogre's 20 displays as 2 — the F-007 golden). `_GET_USER_ABILITY_VALUE(7,..,2,&ac)`.
  acSum += getAbility(ab, AbilityId.NaturalArmorAc) * 10;
  dr += getAbility(ab, AbilityId.DamageReduction);

  return { acSum, dr };
}

/** DLL `_GET_ARMOUR_RATING` return: AC clamped at 0 (DR is not clamped). Tenths. */
export function armourRating(
  player: Player,
  ab: AccumulatedAbilities,
  gameData: GameData,
): { ac: number; dr: number } {
  const { acSum, dr } = armourRatingSums(player, ab, gameData);
  return { ac: acSum < 0 ? 0 : acSum, dr };
}
