/**
 * A world's own game text and fact tables as files in its world folder (SYS-platform-beta/world-own-text-tables; design:
 * mmud/docs/ideas/dll-originals.md "World-own text and tables"). A world that carries them needs no WCCMMUD.DLL: the boot
 * (bootOriginals.ts) and the import (content/importWorld.ts) read them ahead of the DLL, and content.db stores them in the
 * same `originals_*` tables a DLL import writes, with meta `originals_source` = "world".
 *
 *   text.json   { "format": 1, "fallback": "<line ending in CR>", "lines": { "<dll id>": "<line>", ... } }
 *   tables.json { "format": 1, "tables": { "<fact table name>": <table>, ... } }   (every name in WORLD_TABLE_NAMES; `names` may be left out)
 *
 * A line keeps the vanilla line's printf conversions and line end, so engine callers format it unchanged (the example world's
 * gate, exampleCoverage.test.ts, checks that for its words). Lines are stored as Latin-1 bytes, as exampleText.ts stores them.
 * A vanilla world folder has neither file, so nothing here changes what a world built from the originals says.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WORLD_TABLE_NAMES, FACT_TABLE_NAMES, FactTableRefused, factTablesFromRows, factTablesToRows, ORIGINALS_TABLES_STAMP, type FactTables } from "./factTables.js";
import { isTextId } from "./text.js";
import type { StoredOriginals } from "../content/store.js";

export const WORLD_TEXT_FILE = "text.json";
export const WORLD_TABLES_FILE = "tables.json";
export const WORLD_ORIGINALS_FORMAT = 1;

/** A world folder's text or tables file cannot be used: the message is for the operator or the builder, as is. */
export class WorldOriginalsRefused extends Error {}

export interface WorldOriginals {
  lines: ReadonlyMap<string, string>;
  fallback: string;
  tables: FactTables;
}

/** True when the folder carries its own text (text.json); tables.json must then be there too. */
export function hasWorldOriginals(dir: string): boolean {
  return existsSync(join(dir, WORLD_TEXT_FILE));
}

function readJson(path: string, name: string): Record<string, unknown> {
  let v: unknown;
  try {
    v = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    throw new WorldOriginalsRefused(`The world's ${name} is not readable JSON: ${(e as Error).message}`);
  }
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new WorldOriginalsRefused(`The world's ${name} is not a JSON object.`);
  const o = v as Record<string, unknown>;
  if (o.format !== WORLD_ORIGINALS_FORMAT) throw new WorldOriginalsRefused(`The world's ${name} has format ${String(o.format)}; this server reads format ${WORLD_ORIGINALS_FORMAT}.`);
  return o;
}

/** Latin-1 only: a character past U+00FF has no byte in the world's text. `of` names where the line came from. */
function checkLine(of: string, where: string, s: unknown): string {
  if (typeof s !== "string") throw new WorldOriginalsRefused(`${of} ${where} is not a string.`);
  if (s.length === 0) throw new WorldOriginalsRefused(`${of} ${where} is empty.`);
  for (const ch of s) if (ch.codePointAt(0)! > 0xff) throw new WorldOriginalsRefused(`${of} ${where} has a character outside Latin-1 (${ch}).`);
  return s;
}

function checkFallback(of: string, s: unknown): string {
  const fallback = checkLine(of, "fallback", s);
  if (!fallback.endsWith("\r")) throw new WorldOriginalsRefused(`${of} fallback line must end in a line end (\\r).`);
  return fallback;
}

function checkLines(of: string, v: unknown): Map<string, string> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new WorldOriginalsRefused(`${of} has no lines object.`);
  const lines = new Map<string, string>();
  for (const [id, s] of Object.entries(v as Record<string, unknown>)) {
    if (!isTextId(id)) throw new WorldOriginalsRefused(`${of} names ${id}, which is not a text id (like 1148:79d).`);
    lines.set(id, checkLine(of, id, s));
  }
  return lines;
}

function checkTables(of: string, v: unknown): FactTables {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new WorldOriginalsRefused(`${of} has no tables object.`);
  const raw = v as Record<string, unknown>;
  const missing = WORLD_TABLE_NAMES.filter((n) => !(n in raw));
  if (missing.length) throw new WorldOriginalsRefused(`${of} lacks ${missing.join(", ")}.`);
  try {
    return factTablesFromRows(new Map(FACT_TABLE_NAMES.filter((n) => n in raw).map((n) => [n, JSON.stringify(raw[n])])))!; // every one is there (checked above)
  } catch (e) {
    if (e instanceof FactTableRefused) throw new WorldOriginalsRefused(`${of}: ${e.message}`);
    throw e;
  }
}

/** The folder's own text and tables, or undefined when it has no text.json. Throws WorldOriginalsRefused. */
export function readWorldOriginals(dir: string): WorldOriginals | undefined {
  if (!hasWorldOriginals(dir)) return undefined;
  const t = readJson(join(dir, WORLD_TEXT_FILE), WORLD_TEXT_FILE);
  const fallback = checkFallback(`The world's ${WORLD_TEXT_FILE}`, t.fallback);
  const lines = checkLines(`The world's ${WORLD_TEXT_FILE}`, t.lines);
  const tablesPath = join(dir, WORLD_TABLES_FILE);
  if (!existsSync(tablesPath)) throw new WorldOriginalsRefused(`The world has a ${WORLD_TEXT_FILE} but no ${WORLD_TABLES_FILE}.`);
  const tb = readJson(tablesPath, WORLD_TABLES_FILE);
  return { lines, fallback, tables: checkTables(`The world's ${WORLD_TABLES_FILE}`, tb.tables) };
}

/** The most characters `importedBy` keeps (`@lazarus/addon-api` WorldImport). */
export const IMPORTED_BY_MAX = 200; // cap: source (addon-api 2.16.0 WorldImport.importedBy contract)

/**
 * The content.db rows for words and tables an importer add-on read (importer-addon-split I1; `@lazarus/addon-api`
 * WorldImport): checked as a world folder's text.json / tables.json are, the fallback optional (a game's own text answers
 * every id it reads). Meta `originals_source` = "import", with who read them. Throws WorldOriginalsRefused.
 */
export function storedFromImport(i: { words: unknown; tables: unknown; importedBy: unknown }): StoredOriginals {
  if (typeof i.importedBy !== "string" || !i.importedBy.trim() || i.importedBy.length > IMPORTED_BY_MAX) {
    throw new WorldOriginalsRefused(`An import names who read it in 1 to ${IMPORTED_BY_MAX} characters.`);
  }
  const w = i.words as { lines?: unknown; fallback?: unknown } | null;
  if (typeof w !== "object" || w === null) throw new WorldOriginalsRefused("The import has no words.");
  const lines = checkLines("The import's words", w.lines);
  if (lines.size === 0) throw new WorldOriginalsRefused("The import has no words.");
  const fallback = w.fallback === undefined ? undefined : checkFallback("The import's words", w.fallback);
  const tables = checkTables("The import's tables", i.tables);
  const f = worldOriginalsFiles({ lines, fallback: fallback ?? "", tables });
  return {
    segments: [],
    text: new Map([...lines].map(([id, s]) => [id, latin1(s)])),
    tables: factTablesToRows(tables),
    meta: {
      originals_format: "1",
      originals_source: "import",
      originals_imported_by: i.importedBy,
      originals_data_sha256: createHash("sha256").update(f.text).update(f.tables).digest("hex"),
      originals_tables_stamp: ORIGINALS_TABLES_STAMP,
      ...(fallback === undefined ? {} : { originals_fallback: fallback }),
    },
  };
}

/** The two files' contents for a world's text and tables (sorted ids, one table per key), as written to a folder. */
export function worldOriginalsFiles(w: WorldOriginals): { text: string; tables: string } {
  const lines = Object.fromEntries([...w.lines].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  const text = JSON.stringify({ format: WORLD_ORIGINALS_FORMAT, fallback: w.fallback, lines }, null, 1) + "\n";
  const tables = JSON.stringify({ format: WORLD_ORIGINALS_FORMAT, tables: Object.fromEntries(FACT_TABLE_NAMES.map((n) => [n, w.tables[n]])) }) + "\n";
  return { text, tables };
}

/** Writes text.json and tables.json into a world folder. */
export function writeWorldOriginals(dir: string, w: WorldOriginals): void {
  const f = worldOriginalsFiles(w);
  writeFileSync(join(dir, WORLD_TEXT_FILE), f.text);
  writeFileSync(join(dir, WORLD_TABLES_FILE), f.tables);
}

const latin1 = (s: string): Uint8Array => Uint8Array.from(Buffer.from(s, "latin1"));

/**
 * The content.db rows for a world's own originals (ContentStore.writeOriginals): no DLL segments, the lines as bytes, the
 * tables, and meta whose `originals_data_sha256` is a hash of the text and tables, so the boot's backfill
 * (content/serverLoad.ts) rewrites the store when the folder's files change.
 */
export function storedFromWorld(w: WorldOriginals): StoredOriginals {
  const f = worldOriginalsFiles(w);
  return {
    segments: [],
    text: new Map([...w.lines].map(([id, s]) => [id, latin1(s)])),
    tables: factTablesToRows(w.tables),
    meta: {
      originals_format: "1",
      originals_source: "world",
      originals_data_sha256: createHash("sha256").update(f.text).update(f.tables).digest("hex"),
      originals_tables_stamp: ORIGINALS_TABLES_STAMP,
      originals_fallback: w.fallback,
    },
  };
}
