/**
 * A world's names for the game's fixed sets (E design s825, "per-world names"; rows SYS-platform-beta/world-magic-armour-kinds and
 * the world-*-names rows after it). A slot's number is its behaviour, which the engine never changes; the world only says the
 * word. The words ride the `names` game table (factTables.ts), one group per set: a group a world leaves out, or a value it
 * leaves out of a group, keeps the vanilla word. The vanilla world has no `names` groups, so it keeps vanilla's words.
 *
 * Owner s825: a renamed word replaces vanilla's everywhere, both what players see and what they type, and the editor refuses
 * a name that clashes with another in its group or with a command word.
 */
import { mergedNames, NAME_GROUPS, NAME_MAX_LENGTH, SHORT_GROUPS, SHORT_MAX_LENGTH, vanillaNames, type NamedSlot, type NameGroup, type WorldNameTable } from "@lazarus/game-model";
import type { CommandWords } from "../shared/commandTable.js";
import type { WorldKindNames } from "@lazarus/protocol/messages";

export { mergedNames, NAME_GROUPS, SHORT_GROUPS, vanillaNames, type NamedSlot, type NameGroup, type WorldNameTable };

/** A word a player can type: printable ASCII, no space at either end. */
const TYPABLE = /^[\x21-\x7e]([\x20-\x7e]*[\x21-\x7e])?$/;

/** Why `v` cannot be the `names` table (empty = it can). Only the table's own shape: clashes with command words are `nameClashes`. */
export function namesShapeProblems(v: unknown): string[] {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return ["not a set of named groups"];
  const out: string[] = [];
  for (const [group, slots] of Object.entries(v as Record<string, unknown>)) {
    if (!(NAME_GROUPS as readonly string[]).includes(group)) {
      out.push(`${group} is not a group of names the game has`);
      continue;
    }
    if (!Array.isArray(slots)) {
      out.push(`${group} is not a list`);
      continue;
    }
    const known = new Set(vanillaNames(group as NameGroup).map((s) => s.value));
    const values = new Set<number>();
    for (const s of slots as Partial<NamedSlot>[]) {
      if (!s || typeof s !== "object" || !Number.isInteger(s.value) || typeof s.name !== "string") {
        out.push(`a ${group} entry is not a number and a name`);
        continue;
      }
      if (!known.has(s.value!)) out.push(`${group} has no slot ${s.value}`);
      if (values.has(s.value!)) out.push(`${group} slot ${s.value} is named twice`);
      values.add(s.value!);
      if (!TYPABLE.test(s.name!)) out.push(`${group} slot ${s.value}'s name is empty, starts or ends with a space, or has a character a player cannot type`);
      else if (s.name!.length > NAME_MAX_LENGTH) out.push(`${group} slot ${s.value}'s name is longer than ${NAME_MAX_LENGTH} characters`);
      if (s.short !== undefined) {
        if (!SHORT_GROUPS.has(group as NameGroup)) out.push(`${group} slot ${s.value} has a short word, but ${group} has none`);
        else if (typeof s.short !== "string" || !TYPABLE.test(s.short)) out.push(`${group} slot ${s.value}'s short word is empty, starts or ends with a space, or has a character a player cannot type`);
        else if (s.short.length > SHORT_MAX_LENGTH) out.push(`${group} slot ${s.value}'s short word is longer than ${SHORT_MAX_LENGTH} characters`);
      }
    }
    if (out.length === 0) {
      const merged = mergedNames(group as NameGroup, slots as NamedSlot[]);
      const seen = new Map<string, number>();
      for (const s of merged) {
        const k = s.name.toUpperCase();
        const other = seen.get(k);
        if (other !== undefined) out.push(`${group} slots ${other} and ${s.value} would both be called ${s.name}`);
        seen.set(k, s.value);
      }
      const seenShort = new Map<string, number>();
      for (const s of merged) {
        if (s.short === undefined) continue;
        const k = s.short.toUpperCase();
        const other = seenShort.get(k);
        if (other !== undefined) out.push(`${group} slots ${other} and ${s.value} would both be shortened to ${s.short}`);
        seenShort.set(k, s.value);
      }
    }
  }
  return out;
}

/** The names that would clash with a command word (a player could not tell them apart when typing). */
export function nameClashes(table: WorldNameTable, commandWords: ReadonlyArray<CommandWords>): string[] {
  const words = new Set(commandWords.flatMap((c) => c.spellings));
  const out: string[] = [];
  for (const group of NAME_GROUPS) {
    for (const s of table[group] ?? []) {
      if (words.has(s.name.toUpperCase())) out.push(`${group} slot ${s.value}'s name ${s.name} is a command word`);
    }
  }
  return out;
}

/**
 * The running world's word for a group's slot (its `names` table, else vanilla's). Takes the table so a caller with a world
 * other than the running one (a preview, a worker) passes its own; the running world is `currentFactTables()?.names`.
 */
export function worldName(table: WorldNameTable | undefined, group: NameGroup, value: number): string | undefined {
  return mergedNames(group, table?.[group]).find((s) => s.value === value)?.name;
}

/** The running world's short word for a slot of a short group (stats), else undefined. */
export function worldShortName(table: WorldNameTable | undefined, group: NameGroup, value: number): string | undefined {
  return mergedNames(group, table?.[group]).find((s) => s.value === value)?.short;
}

/** Every group's whole set of words for `table` (the creation payload sends these once). */
export function allWorldNames(table: WorldNameTable | undefined): Record<NameGroup, NamedSlot[]> {
  return Object.fromEntries(NAME_GROUPS.map((g) => [g, mergedNames(g, table?.[g])])) as Record<NameGroup, NamedSlot[]>;
}

const kindNamesCache = new WeakMap<WorldNameTable, WorldKindNames>();
let vanillaKindNames: WorldKindNames | undefined;
/**
 * The words the creation payload and `serverOptions` send (protocol WorldKindNames): `allWorldNames`, kept per table so the
 * per-prompt `serverOptions` check builds nothing and compares by identity (a new table = a published world).
 */
export function kindNamesOf(table: WorldNameTable | undefined): WorldKindNames {
  if (!table) return (vanillaKindNames ??= allWorldNames(undefined) as WorldKindNames);
  let k = kindNamesCache.get(table);
  if (!k) kindNamesCache.set(table, (k = allWorldNames(table) as WorldKindNames));
  return k;
}
