/**
 * SYS-platform-beta/world-kind-names-client: the world's words for the game's fixed sets the client prints (stats, magic kinds,
 * armour kinds, class weapon kinds: SYS-platform-beta/client-weapon-kind-names), from `kindNames` (creationStart, serverOptions, the helpindex reply; engine originals/worldNames.ts
 * `kindNamesOf`). A world that renames a slot sends its word; the rest are vanilla's. Every reader takes the `kindNames` it has,
 * and with none (an older server, signed out) prints vanilla's words.
 */
import type { WorldKindNames } from "@lazarus/protocol/messages";
import type { StatKey } from "./stats.js";

/** Each stat's slot in the world's stats group (statnames RSTAT_ 1-6; game-model STAT_SLOT_KEY). */
const STAT_SLOT: Readonly<Record<StatKey, number>> = { str: 1, agi: 2, hea: 3, int: 4, wil: 5, chr: 6 };

/** Vanilla's stat words (statnames) and the race card's short words (ours, owner s413). */
const VANILLA_STAT: Readonly<Record<StatKey, { name: string; short: string }>> = {
  str: { name: "Strength", short: "Str" }, agi: { name: "Agility", short: "Agi" }, hea: { name: "Health", short: "Hea" },
  int: { name: "Intellect", short: "Int" }, wil: { name: "Willpower", short: "Wil" }, chr: { name: "Charm", short: "Cha" },
};

/** Vanilla's magic kind words (magerytypes), by a class's `castingType`. */
export const VANILLA_MAGIC: Readonly<Record<number, string>> = { 0: "None", 1: "Mage", 2: "Priest", 3: "Druid", 4: "Bard", 5: "Kai" };
/** Vanilla's armour kind words (armourtypes), by a class's or an item's `armourType`. */
export const VANILLA_ARMOUR: Readonly<Record<number, string>> = {
  0: "Natural", 1: "Robes", 2: "Padded", 3: "Leather, soft", 4: "Leather, soft studded", 5: "Leather, rigid",
  6: "Leather, rigid studded", 7: "Chainmail", 8: "Scalemail", 9: "Platemail",
};

/** Vanilla's class weapon kind words (weaponclasses, game-model fieldTables classWeaponType), by a class's `weaponType`. */
export const VANILLA_WEAPONS: Readonly<Record<number, string>> = {
  0: "One-handed blunt", 1: "Two-handed blunt", 2: "One-handed sharp", 3: "Two-handed sharp", 4: "Any one-handed",
  5: "Any two-handed", 6: "Any sharp", 7: "Any blunt", 8: "Every weapon", 9: "Limited",
};

/** A stat's long word ("Strength") in this world. */
export function statName(k: WorldKindNames | undefined, key: StatKey): string {
  return k?.stats?.find((s) => s.value === STAT_SLOT[key])?.name ?? VANILLA_STAT[key].name;
}

/** A stat's short word ("Str") in this world, for narrow cells. */
export function statShort(k: WorldKindNames | undefined, key: StatKey): string {
  return k?.stats?.find((s) => s.value === STAT_SLOT[key])?.short ?? VANILLA_STAT[key].short;
}

/** Every stat's long word, by key. */
export function statNames(k: WorldKindNames | undefined): Record<StatKey, string> {
  return Object.fromEntries((Object.keys(STAT_SLOT) as StatKey[]).map((key) => [key, statName(k, key)])) as Record<StatKey, string>;
}

/** A magic kind's word in this world, or undefined for a kind the game has none for. */
export function magicName(k: WorldKindNames | undefined, value: number): string | undefined {
  return k?.magic.find((s) => s.value === value)?.name ?? VANILLA_MAGIC[value];
}

/** An armour kind's word in this world, or undefined for a kind the game has none for. */
export function armourName(k: WorldKindNames | undefined, value: number): string | undefined {
  return k?.armour.find((s) => s.value === value)?.name ?? VANILLA_ARMOUR[value];
}

/** A class weapon kind's word in this world, or undefined for a kind the game has none for. An older server sends no `weapons`: vanilla's. */
export function weaponName(k: WorldKindNames | undefined, value: number): string | undefined {
  return k?.weapons?.find((s) => s.value === value)?.name ?? VANILLA_WEAPONS[value];
}

/** The world gave this magic kind its own word (a vanilla-worded slot keeps the help pages' own phrasing). */
export function magicRenamed(k: WorldKindNames | undefined, value: number): boolean {
  const w = magicName(k, value);
  return w !== undefined && w !== VANILLA_MAGIC[value];
}

/** The world gave this armour kind its own word. */
export function armourRenamed(k: WorldKindNames | undefined, value: number): boolean {
  const w = armourName(k, value);
  return w !== undefined && w !== VANILLA_ARMOUR[value];
}

/** The world gave this class weapon kind its own word. */
export function weaponRenamed(k: WorldKindNames | undefined, value: number): boolean {
  const w = weaponName(k, value);
  return w !== undefined && w !== VANILLA_WEAPONS[value];
}
