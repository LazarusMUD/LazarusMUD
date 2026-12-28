/**
 * A world's text and fact tables as change-set records (SYS-platform-beta/world-own-text-tables piece 3; design:
 * mmud/docs/ideas/dll-originals.md "World-own text and tables"). The editor stages them like any record, under two kinds that
 * are not content kinds: `words` (id = a text id, record `{ line }`) and `tables` (id = a fact table's name, record
 * `{ data }`). The store (content/store.ts) keeps them in its `originals_text` / `originals_tables` rows, so a publish
 * writes the rows the boot reads, and stamps meta `originals_edited` so the world folder's files no longer override them
 * (bootOriginals.ts). One check, every route: the stage, the publish and the editor's list all use `originalProblems`.
 */
import { conversions, formatC, isTextId } from "./text.js";
import { TEXT_CENSUS_ROWS } from "./textCensus.js";
import { checkShape, currentFactTables, FACT_TABLE_NAMES, FactTableRefused, type FactTableName } from "./factTables.js";
import type { CommandWords } from "../shared/commandTable.js";
import { nameClashes, type WorldNameTable } from "./worldNames.js";

export const ORIGINALS_KINDS = ["words", "tables"] as const;
export type OriginalsKind = (typeof ORIGINALS_KINDS)[number];
export const isOriginalsKind = (k: string): k is OriginalsKind => (ORIGINALS_KINDS as readonly string[]).includes(k);

/** The meta key a publish of words or tables stamps (its revision); an import or backfill (writeOriginals) clears it. */
export const ORIGINALS_EDITED = "originals_edited";

/** What the engine's callers need of an id's line (textCensus.ts), or undefined for an id the engine never reads. */
export interface Census { area: string; cr: boolean; argc: number[] }
export function censusOf(id: string): Census | undefined {
  const r = TEXT_CENSUS_ROWS[id];
  if (!r) return undefined;
  const [area, cr, ...argc] = r as [string, number, ...number[]];
  return { area, cr: cr === 1, argc };
}
/** Every id the engine reads, sorted. */
export const censusIds = (): string[] => Object.keys(TEXT_CENSUS_ROWS).sort();

const FILL_WIDTH_MAX = 80; // cap: screen  one terminal line; a wider fill-in would not fit on it
const sample = (c: string): string | number => (c === "s" || c === "c" ? "x" : 1);
const LATIN1 = /^[\x00-\xff]*$/;

/**
 * Why `line` cannot be the words for `id`, in the builder's terms (empty = it can): the engine reads the id; the line is
 * Latin-1 and not blank; it has as many fill-ins as every caller passes and the same kinds in the same order as `current`
 * (the line it replaces: callers pass those types); it keeps the line end a whole-line read strips; it formats.
 */
export function wordProblems(id: string, line: unknown, current?: string): string[] {
  if (!isTextId(id)) return [`${id} is not a text id (like 1148:79d).`];
  const c = censusOf(id);
  if (!c) return [`The game never shows ${id}.`];
  if (typeof line !== "string") return ["The line must be text."];
  const out: string[] = [];
  if (line.replace(/\x1b\[[0-9;]*m/g, "").trim() === "") out.push("The line is blank.");
  if (!LATIN1.test(line)) out.push("The line has a character the game cannot show (outside Latin-1).");
  const conv = conversions(line);
  for (const n of c.argc) if (conv.length !== n) out.push(`The game fills in ${n} value${n === 1 ? "" : "s"} here; the line has ${conv.length}.`);
  if (current !== undefined) {
    const want = conversions(current);
    if (want.length === conv.length && want.join("") !== conv.join("")) out.push(`The fill-ins must stay %${want.join(" %")} in that order.`);
  }
  if (c.cr && !line.endsWith("\r")) out.push("The line must end with its line end (\\r): the game reads it as a whole line.");
  // A builder's width or precision pads the line when the game shows it: past one terminal line it is never wanted, and a
  // huge one would make the check itself (and every later showing) build a huge string, so it is refused before formatting.
  const wide = [...line.matchAll(/%[-0]*(\d*)(?:\.(\d+))?l?[sducx]/g)].some((m) => Number(m[1] || 0) > FILL_WIDTH_MAX || Number(m[2] || 0) > FILL_WIDTH_MAX);
  if (wide) {
    out.push(`A fill-in's width can be at most ${FILL_WIDTH_MAX}.`);
    return out;
  }
  try {
    formatC(line, conv.map(sample));
  } catch (e) {
    out.push((e as Error).message);
  }
  return out;
}

/**
 * Why `data` cannot be the fact table `name` (empty = it can). `names` is also checked against the command words (owner s825:
 * a world's name never clashes with one): `commandWords`, else the running world's.
 */
export function tableProblems(name: string, data: unknown, commandWords?: ReadonlyArray<CommandWords>): string[] {
  if (!(FACT_TABLE_NAMES as readonly string[]).includes(name)) return [`${name} is not one of the game's tables.`];
  try {
    checkShape(name as FactTableName, data);
    if (name === "names") {
      const words = commandWords ?? currentFactTables()?.command_words ?? [];
      return nameClashes(data as WorldNameTable, words).map((p) => `The game table names is not usable: ${p}.`);
    }
    return [];
  } catch (e) {
    if (e instanceof FactTableRefused) return [e.message];
    throw e;
  }
}

/** The check for a staged or published words/tables record (`commandWords`: the world's, for the names check; tableProblems). */
export function originalProblems(kind: OriginalsKind, id: string, record: Record<string, unknown>, current?: string, commandWords?: ReadonlyArray<CommandWords>): string[] {
  const keys = Object.keys(record);
  const field = kind === "words" ? "line" : "data";
  if (keys.length !== 1 || keys[0] !== field) return [`A ${kind} record holds only "${field}".`];
  return kind === "words" ? wordProblems(id, record.line, current) : tableProblems(id, record.data, commandWords);
}

/** One text id's row as the editor shows it (`@lazarus/addon-api` WordRow). */
export interface WordRow { id: string; area: string; note: string | null; line: string | null; fills: number[]; lineEnd: boolean; problems: string[] }

/**
 * Every id the engine reads, with the world's line from `lineOf` (null = none) and the check against the census. A missing
 * line is not a problem: the world's fallback line (or the DLL's line) stands in.
 */
export function wordRows(lineOf: (id: string) => string | null, notes: Readonly<Record<string, string>>): WordRow[] {
  return censusIds().map((id) => {
    const c = censusOf(id)!;
    const line = lineOf(id);
    return { id, area: c.area, note: notes[id] ?? null, line, fills: c.argc, lineEnd: c.cr, problems: line === null ? [] : wordProblems(id, line) };
  });
}
