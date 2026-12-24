/**
 * The groups of the game's fixed sets a world may rename (E design s825, "per-world names"; SYS-platform-beta/world-magic-armour-kinds
 * first, then SYS-platform-beta/world-stat-names, then the class weapon kinds of SYS-platform-beta/world-enum-names). A slot's number is its behaviour; a world says only the word. Each group's vanilla
 * words are an ENUM_TABLES table. The engine (originals/worldNames.ts) checks and reads a world's `names` table by these; the
 * editor's Names page shows them.
 */
import { ENUM_TABLES } from "./fieldTables.js";

/** The groups built so far (more join as their rows are built: currency, worn slots, alignment, the other enums). */
export const NAME_GROUPS = ["magic", "armour", "weapons", "stats"] as const;
export type NameGroup = (typeof NAME_GROUPS)[number];

/**
 * Each group's vanilla words (ENUM_TABLES: magicType magerytypes, itemArmourType armourtypes
 * classWeaponType weaponclasses, spellResistStat statnames) and, where a group is only part of its table, the slots it takes.
 */
export const NAME_GROUP_TABLE: Readonly<Record<NameGroup, string>> = { magic: "magicType", armour: "itemArmourType", weapons: "classWeaponType", stats: "spellResistStat" };

/**
 * The six stats a character has, by their statnames slot (RSTAT_ 1-6, slot 0, magic resistance, is no
 * stat a player trains, so it is not in the group). The key is the one the protocol and the stat editor use.
 */
export const STAT_SLOT_KEY: Readonly<Record<number, "str" | "agi" | "hea" | "int" | "wil" | "chr">> = {
  1: "str", 2: "agi", 3: "hea", 4: "int", 5: "wil", 6: "chr",
};
const GROUP_SLOTS: Readonly<Partial<Record<NameGroup, ReadonlySet<number>>>> = {
  stats: new Set(Object.keys(STAT_SLOT_KEY).map(Number)),
};

/**
 * The groups whose slots also have a short word: the stats, shown in narrow cells (the wizard's race card strip). Vanilla prints
 * no short stat word, so these are ours (the client's race card, owner s413).
 */
export const SHORT_GROUPS: ReadonlySet<NameGroup> = new Set<NameGroup>(["stats"]);
const VANILLA_SHORT: Readonly<Partial<Record<NameGroup, Readonly<Record<number, string>>>>> = {
  stats: { 1: "Str", 2: "Agi", 3: "Hea", 4: "Int", 5: "Wil", 6: "Cha" },
};

/** One renamed slot: its number (the behaviour), the world's word for it and, in a short group, its short word. */
export interface NamedSlot {
  value: number;
  name: string;
  short?: string;
}
/** The `names` game table: per group, the slots the world renames. */
export type WorldNameTable = Partial<Record<NameGroup, ReadonlyArray<NamedSlot>>>;

/** A group's vanilla words, slot by slot (the slots are the group's whole set). A short group's slots carry the short word. */
export function vanillaNames(group: NameGroup): ReadonlyArray<NamedSlot> {
  const only = GROUP_SLOTS[group];
  const short = VANILLA_SHORT[group];
  return ENUM_TABLES[NAME_GROUP_TABLE[group]]!.entries
    .filter((e) => !only || only.has(e.value!))
    .map((e) => (short ? { value: e.value!, name: e.label, short: short[e.value!]! } : { value: e.value!, name: e.label }));
}

/**
 * A group's whole set of words: the world's where it renames a slot, vanilla's for the rest. In a short group a slot the world
 * renames without a short word gets the first SHORT_DEFAULT_LENGTH letters of its name, so the short word never names the old stat.
 */
export function mergedNames(group: NameGroup, renamed: ReadonlyArray<NamedSlot> | undefined): NamedSlot[] {
  const by = new Map((renamed ?? []).map((s) => [s.value, s]));
  return vanillaNames(group).map((v) => {
    const r = by.get(v.value);
    if (!r) return { ...v };
    if (v.short === undefined) return { value: v.value, name: r.name };
    const short = r.short ?? (r.name === v.name ? v.short : r.name.slice(0, SHORT_DEFAULT_LENGTH));
    return { value: v.value, name: r.name, short };
  });
}

/** A name's longest spelling. // cap: screen the wizard's class card and the editor's Names page show it on one line */
export const NAME_MAX_LENGTH = 24;
/** A short word's longest spelling. // cap: screen the wizard's race card strip has six cells this wide */
export const SHORT_MAX_LENGTH = 4;
/** A short word made from a renamed slot's name. // cap: derived from the length of the short words above (Str, Agi, ...) */
export const SHORT_DEFAULT_LENGTH = 3;
