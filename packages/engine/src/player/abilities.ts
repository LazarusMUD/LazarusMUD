import type { AbilityEntry } from "../types/common.js";

// Per-id combine ops of the DLL re-apply dispatcher `_UPDATE_DYNAMIC_WITH_ABILITY`
// (seg12), execution-confirmed by the dll-driver truth tables
// (effect_apply_{family,ops,signed,signed_seeded}.json). Every id not listed is ADD.
export const ACCURACY_ABILITY_ID = 22;

// MAX-ONLY: abilities 22, 105, 106 share handler seg12:0x10FE AND one slot (0x6f7), kept as a signed
// max(slot, value). `_UPDATE_DYNAMIC_STATS` starts that slot at 0x8300 (-32000) and turns a
// -32000 left at the end into 0, so a lone NEGATIVE source does lower accuracy (curse: -6)
// only with no source at all is it 0 (F-208). All three accumulate into id 22, the id the consumers read.
const MAX_ONLY_IDS = new Set([ACCURACY_ABILITY_ID, 105, 106]);
const BEST_START = -32000;

// AVERAGE (F-129): id 87 Speed stores the raw value into an empty (0) slot, otherwise
// slot = trunc((slot + value) / 2) — order-dependent across sources.
export const SPEED_ABILITY_ID = 87;

// OR-FLAG (F-130): id 57 SeeHidden sets bit 0x2000 regardless of the value.
export const SEE_HIDDEN_ABILITY_ID = 57;
const SEE_HIDDEN_FLAG = 0x2000;

// BEST VALUE, each id in a slot of its own: Confusion (71) and Confuse Message (101) feed no dynamic value,
// only `get_user_ability_value`, which keeps the highest single one. Two confusing effects neither add their
// chances nor their message numbers (SYS-platform-beta/confusion-blank-refusal-line; user-ability-value.csv).
const BEST_VALUE_IDS = new Set([71, 101]);

export type AccumulatedAbilities = ReadonlyMap<number, number>;

/** The slot an id accumulates into (22/105/106 share the accuracy slot). */
export function abilitySlotId(id: number): number {
  return MAX_ONLY_IDS.has(id) ? ACCURACY_ABILITY_ID : id;
}

/** One application of the DLL per-id combine op: the slot's new value. */
export function combineAbility(id: number, slot: number, value: number): number {
  if (MAX_ONLY_IDS.has(id) || BEST_VALUE_IDS.has(id)) return Math.max(slot, value);
  if (id === SPEED_ABILITY_ID) return slot === 0 ? value : Math.trunc((slot + value) / 2);
  if (id === SEE_HIDDEN_ABILITY_ID) return slot | SEE_HIDDEN_FLAG;
  return slot + value;
}

export function accumulateAbilities(
  ...sources: ReadonlyArray<readonly AbilityEntry[]>
): Map<number, number> {
  const result = new Map<number, number>();
  for (const entries of sources) {
    for (const { id, value } of entries) {
      const key = abilitySlotId(id);
      const start = key === ACCURACY_ABILITY_ID || BEST_VALUE_IDS.has(id) ? BEST_START : 0;
      result.set(key, combineAbility(id, result.get(key) ?? start, value));
    }
  }
  if (result.get(ACCURACY_ABILITY_ID) === BEST_START) result.set(ACCURACY_ABILITY_ID, 0);
  return result;
}

/** Ability 124 : a spell slot (124, X) cancels ability X (F-265). */
export const NEGATE_ABILITY_ID = 124;

/**
 * The ids the active spells negate: every (124, X) slot, X != 0 (ABL_NONE cancels nothing). Only spells negate: a 124 on
 * a race, class or item is ignored by both readers below (update_dynamic_stats, get_user_ability_value).
 */
export function spellNegations(spellAbilities: Iterable<readonly AbilityEntry[]>): Set<number> {
  const out = new Set<number>();
  for (const entries of spellAbilities) {
    for (const { id, value } of entries) if (id === NEGATE_ABILITY_ID && value !== 0) out.add(value);
  }
  return out;
}

/**
 * `get_user_ability_value`: a negation found among the spells makes the total 0, whatever source gave it.
 * `user_has_ability` never looks at negations, so the id stays present with value 0.
 */
/**
 * An ability map whose `get` is the value getter and whose `has` is `user_has_ability`: presence is by the
 * exact id (22, 105 and 106 share one value slot but not presence), from every source but a spell failing the (sic)
 * slot-i test (F-266).
 */
export class PresenceAbilities extends Map<number, number> {
  private readonly present: Set<number>;
  constructor(values: Map<number, number>, present: Iterable<number>) {
    super(values);
    this.present = new Set(present);
  }
  override has(id: number): boolean {
    return this.present.has(id);
  }
  // A later write is a source of its own (a rig mapping a record word onto an id): it is present.
  override set(id: number, value: number): this {
    super.set(id, value);
    this.present?.add(id); // undefined while super() copies the values in
    return this;
  }
  override delete(id: number): boolean {
    this.present.delete(id);
    return super.delete(id);
  }
  /** Some source carries the id, slot test or not: what the value walk sees. */
  hasSource(id: number): boolean {
    return super.has(id);
  }
}

/**
 * The status flags `update_dynamic_with_ability` sets from any source (: confusion 71, mute 76
 * paralyze 75, blind 107, see hidden 57, slowness 68, quickness 67, hold 74, flee 60). They come from the value walk,
 * so the `user_has_ability` slot test (F-266) does not apply: read them with this, not `hasAbility`.
 */
export function hasAbilitySource(abilities: AccumulatedAbilities, id: number): boolean {
  return abilities instanceof PresenceAbilities ? abilities.hasSource(id) : abilities.has(id);
}

export function negateValues(ab: Map<number, number>, negated: ReadonlySet<number>): Map<number, number> {
  for (const id of negated) if (ab.has(abilitySlotId(id))) ab.set(abilitySlotId(id), 0);
  return ab;
}

/**
 * `negate_dynamic_with_ability`: the bonus fields of `update_dynamic_stats` an id names go back to 0
 * (the three attack-value ids share one field). Ids with no case are left alone; the flag cases are
 * `updateDynamicFlags`' (commands/castUserTargetHooks.ts).
 */
const DYNAMIC_NEGATE_FIELDS = new Set([22, 105, 106, 2, 4, 58, 7, 99, 87, 10, 104, 123, 145, 14]);
export function negateDynamic(ab: Map<number, number>, negated: ReadonlySet<number>): Map<number, number> {
  for (const id of negated) if (DYNAMIC_NEGATE_FIELDS.has(id) && ab.has(abilitySlotId(id))) ab.set(abilitySlotId(id), 0);
  return ab;
}

export function getAbility(
  abilities: AccumulatedAbilities,
  id: number,
): number {
  return abilities.get(id) ?? 0;
}

export function hasAbility(
  abilities: AccumulatedAbilities,
  id: number,
): boolean {
  // Presence-based, not value>0: the DLL grants capability abilities (e.g. a
  // race's stealth=102 or picklocks=37) with value 0 as a flag, where the value
  // is a separate bonus magnitude. Treating value-0 as "absent" wrongly zeroed
  // racial stealth/picklocks (golden fixtures F-005/F-006).
  return abilities.has(id);
}
