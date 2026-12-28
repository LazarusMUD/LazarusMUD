/**
 * The running world's game-fact tables (O75 `dll-fact-tables-import`; contract: mmud/docs/ideas/dll-originals.md §a
 * `originals_tables`, §c "IMPORT"). A fact table (per level, per class, per command) is game content: it comes from the
 * world's own content.db or world folder (worldOriginals.ts), written there by whatever imported the world, or from the
 * example world's own tables (exampleTables.ts); nothing here reads an original file (importer-addon-split I4). The engine reads one with `factTable(name)`, which throws until a world's tables are
 * installed (like `dll()` for text). Each table's JSON shape is the stored form (`originals_tables.data`).
 */
import type { CommandWords } from "../shared/commandTable.js";
import { namesShapeProblems, type WorldNameTable } from "./worldNames.js";

/** One ability's class floors: a holder keeps the ability only as one of these classes at or above its level. */
export interface LevelGate {
  abilityId: number;
  floors: ReadonlyArray<{ classId: number; minLevel: number }>;
}

export interface FactTables {
  /** (multiplier, divisor) per level step, levels 3..26: exactly XP_MODIFIER_STEPS pairs. */
  xp_modifiers: ReadonlyArray<readonly [number, number]>;
  /** The abilities a class keeps only from a level on (the load/save pass zeroes the rest). */
  level_gated_abilities: ReadonlyArray<LevelGate>;
  /**
   * The commands a mortally-wounded player may still give, by command code; every other code is refused. `runs: false`
   * keeps a code that is in the table yet refused all the same (its handler is the refusal).
   */
  downed_commands: ReadonlyArray<DownedCommand>;
  /**
   * The command words: every spelling the parser accepts and the command code it yields (shared/commandTable.ts reads
   * them; 1.11p: decoded from `_PARSE_COMMAND`'s code, commandTrie.ts).
   */
  command_words: ReadonlyArray<CommandWords>;
  /**
   * The world's names for the game's fixed sets (worldNames.ts): per group, the slots it renames; a group or slot left out
   * keeps the vanilla word. A DLL gives none (vanilla keeps vanilla's words), and tables stored before it read as none.
   */
  names: WorldNameTable;
}
export interface DownedCommand {
  code: number;
  runs: boolean;
}
export type FactTableName = keyof FactTables;
/** The tables every world must bring. */
export const WORLD_TABLE_NAMES: readonly FactTableName[] = ["xp_modifiers", "level_gated_abilities", "downed_commands", "command_words"];
/** Tables a world may leave out (stored rows and world folders from before them): each one's empty value. */
export const OPTIONAL_TABLES: Readonly<Partial<FactTables>> = { names: {} };
export const FACT_TABLE_NAMES: readonly FactTableName[] = [...WORLD_TABLE_NAMES, "names"];
/** The experience formula steps through this many table pairs (levels 3..26); past them it uses its own tier rates. */
export const XP_MODIFIER_STEPS = 24;

export class FactTablesNotLoaded extends Error {
  constructor(name: string) {
    super(`The game table ${name} is not loaded: no world's tables are installed.`);
  }
}
/** A table that is not in the shape the engine reads. Its message is for the operator. */
export class FactTableRefused extends Error {}

let current: FactTables | null = null;

/** Install (or clear, with null) the running world's fact tables. Each is checked against its shape first. */
export function setFactTables(t: FactTables | null): void {
  if (t) for (const n of FACT_TABLE_NAMES) checkShape(n, t[n]);
  current = t;
}

export function factTablesLoaded(): boolean {
  return current !== null;
}

/** The installed tables (null when none): a worker thread has its own module state, so its starter passes these in workerData. */
export function currentFactTables(): FactTables | null {
  return current;
}

/** The running world's table `name`. Throws FactTablesNotLoaded when none is installed. */
export function factTable<N extends FactTableName>(name: N): FactTables[N] {
  if (!current) throw new FactTablesNotLoaded(name);
  return current[name];
}

// ---- Shapes -----------------------------------------------------------------------------------------------------

const isU16 = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= 0xffff;

/** Throws FactTableRefused when `v` is not a usable table of this name (the store and the editor's table edits check with it). */
export function checkShape(name: FactTableName, v: unknown): void {
  const bad = (why: string): never => { throw new FactTableRefused(`The game table ${name} is not usable: ${why}.`); };
  if (name === "names") {
    const p = namesShapeProblems(v);
    if (p.length) bad(p.join("; "));
    return;
  }
  if (!Array.isArray(v)) bad("not a list");
  const rows = v as unknown[];
  if (name === "xp_modifiers") {
    if (rows.length !== XP_MODIFIER_STEPS) bad(`${rows.length} steps, the formula needs ${XP_MODIFIER_STEPS}`);
    for (const r of rows) {
      if (!Array.isArray(r) || r.length !== 2 || !isU16(r[0]) || !isU16(r[1])) bad("a step is not two whole numbers");
      if ((r as number[])[1] === 0) bad("a step divides by zero");
    }
    return;
  }
  if (name === "downed_commands") {
    const codes = new Set<number>();
    for (const r of rows as Partial<DownedCommand>[]) {
      if (!r || !isU16(r.code) || typeof r.runs !== "boolean") bad("an entry is not a command code and whether it runs");
      if (codes.has(r.code!)) bad(`command ${r.code} is listed twice`);
      codes.add(r.code!);
    }
    return;
  }
  if (name === "command_words") {
    const codes = new Set<number>();
    const words = new Set<string>();
    const word = (w: unknown, what: string): void => {
      if (typeof w !== "string" || !/^[\x21-\x7e]+$/.test(w) || w !== w.toUpperCase()) bad(`${what} is not an uppercase word`);
    };
    for (const r of rows as Partial<CommandWords>[]) {
      if (!r || !isU16(r.code) || !Array.isArray(r.spellings)) bad("an entry is not a command code and its spellings");
      if (codes.has(r.code!)) bad(`command ${r.code} is listed twice`);
      codes.add(r.code!);
      for (const w of r.spellings!) {
        word(w, "a spelling");
        if (words.has(w)) bad(`the word ${w} is two commands`);
        words.add(w);
      }
      for (const p of r.prefixForms ?? []) word(p, "a prefix form");
      for (const a of r.anyAfter ?? []) {
        word(a?.stem, "a stem");
        if (!Number.isInteger(a.count) || a.count < 1 || a.count > 8) bad("a stem's extra characters are not a small count");
      }
      if (r.spellings!.length === 0 && !r.prefixForms?.length && !r.anyAfter?.length) bad(`command ${r.code} has no word`);
    }
    return;
  }
  const seen = new Set<number>();
  for (const g of rows as Partial<LevelGate>[]) {
    if (!g || !isU16(g.abilityId) || !Array.isArray(g.floors) || g.floors.length === 0) bad("an ability without floors");
    if (seen.has(g.abilityId!)) bad(`ability ${g.abilityId} is listed twice`);
    seen.add(g.abilityId!);
    for (const f of g.floors!) if (!f || !isU16(f.classId) || !isU16(f.minLevel)) bad("a floor is not a class and a level");
  }
}

// ---- Stored form (content.db originals_tables) ------------------------------------------------------------------

/** One `originals_tables` row per table: name, JSON. */
export function factTablesToRows(t: FactTables): Map<FactTableName, string> {
  return new Map(FACT_TABLE_NAMES.map((n) => [n, JSON.stringify(t[n])]));
}

/**
 * The engine's table layouts (content.db meta `originals_tables_stamp`, contract §a): stored tables written under another
 * stamp are not used. The value is the one every store written since `import-dll-originals` holds (it was a hash of the
 * import's own layouts while core read them itself), kept as a literal so those worlds boot: a server start has no original
 * file to read the tables from again. A change to a table's shape therefore brings a content.db migration that rewrites the
 * stored rows and this stamp together (content/store.ts), never a new value alone.
 */
export const ORIGINALS_TABLES_STAMP = "af57e2df41342c1c";

/**
 * Tables from `originals_tables` rows; undefined when one every world must bring is missing. A
 * missing optional table (OPTIONAL_TABLES) is its empty value.
 */
export function factTablesFromRows(rows: ReadonlyMap<string, string>): FactTables | undefined {
  if (!WORLD_TABLE_NAMES.every((n) => rows.has(n))) return undefined;
  const t = Object.fromEntries(FACT_TABLE_NAMES.map((n) => [n, rows.has(n) ? JSON.parse(rows.get(n)!) : OPTIONAL_TABLES[n]])) as unknown as FactTables;
  for (const n of FACT_TABLE_NAMES) checkShape(n, t[n]);
  return t;
}
