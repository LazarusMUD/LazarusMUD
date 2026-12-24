/**
 * The running world's game text at server start (O58 boot bridge; contract: mmud/docs/ideas/dll-originals.md §a).
 *
 * In order:
 *   0. The game-data folder carries the world's own text and tables (text.json + tables.json, worldOriginals.ts;
 *      SYS-platform-beta/world-own-text-tables): read them; the boot hands them back to be written into content.db. Not when
 *      content.db's words or tables were edited in the editor since they were last written from the files (meta
 *      `originals_edited`, originalsEdits.ts): then the store's are the world's, as an edited store keeps its records over a
 *      changed JSON folder (serverLoad.ts sourceCheck), and the boot says the files were passed over (`folderPassedOver`).
 *      Nor when the world came from no folder (content/ownWorld.ts, an importer add-on's): its words and tables are the store's
 *      alone, whatever the folder holds, and a store without them is refused.
 *   1. content.db holds the world's words and tables (`originals_text`, `originals_tables`, written by whatever imported it:
 *      content/importWorld.ts, an importer add-on): read them.
 *   2. The game-data folder is the example world (the installer's `.example-world` mark): its own words and tables are in
 *      code (originals/exampleText.ts, exampleTables.ts).
 *   3. Else the world has no words: refused with one plain line. Core reads no original game file (importer-addon-split I4):
 *      a world made from one comes from an importer add-on, with everything it says already in its content.db. A store an
 *      older server filled from the original files holds the same rows and boots by 1.
 * Stored tables count only under this build's layouts (meta `originals_tables_stamp` = ORIGINALS_TABLES_STAMP).
 * Nothing here writes: the server calls it before content.db is built, so a refusal leaves the disk as it was. For a world
 * folder it hands back `toStore`: the rows loadServerContent writes into content.db.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { textProvider, type OriginalsText } from "./text.js";
import { exampleWorldText } from "./exampleText.js";
import { FactTableRefused, factTablesFromRows, ORIGINALS_TABLES_STAMP, type FactTables } from "./factTables.js";
import type { StoredOriginals } from "../content/store.js";
import { exampleWorldTables } from "./exampleTables.js";
import { OWN_SOURCE } from "../content/ownWorld.js";
import { ORIGINALS_EDITED } from "./originalsEdits.js";
import { readWorldOriginals, storedFromWorld, WorldOriginalsRefused, type WorldOriginals } from "./worldOriginals.js";

/** The installer's example-world mark in the game-data folder (deploy/install.mjs EXAMPLE_MARK; the shipped folder has it too). */
export const EXAMPLE_MARK = ".example-world";

/** The server cannot start on this world's text: the message is for the operator, as is. */
export class OriginalsRefused extends Error {}

/** content.db's `originals_text` rows, or undefined when there is no store, no table or no row (read-only). */
export function storeText(contentDb: string): Map<string, Uint8Array> | undefined {
  if (!existsSync(contentDb)) return undefined;
  const db = new Database(contentDb, { readonly: true, fileMustExist: true });
  try {
    const has = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'originals_text'").get();
    if (!has) return undefined;
    const rows = db.prepare("SELECT id, bytes FROM originals_text").all() as { id: string; bytes: Buffer }[];
    if (rows.length === 0) return undefined;
    return new Map(rows.map((r) => [r.id, new Uint8Array(r.bytes)]));
  } finally {
    db.close();
  }
}

/** content.db's meta `originals_edited` (the revision an editor publish last changed its words or tables), or undefined. */
export function storeEdited(contentDb: string): string | undefined {
  return storeMeta(contentDb, ORIGINALS_EDITED);
}

function storeMeta(contentDb: string, key: string): string | undefined {
  if (!existsSync(contentDb)) return undefined;
  const db = new Database(contentDb, { readonly: true, fileMustExist: true });
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'meta'").get()) return undefined;
    const r = db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | undefined;
    return r?.value;
  } finally {
    db.close();
  }
}

/** content.db's meta `originals_fallback` (a world with its own text: the line for an id it has no words for), or undefined. */
export function storeFallback(contentDb: string): string | undefined {
  return storeMeta(contentDb, "originals_fallback");
}

/**
 * The provider over content.db's stored text, with the world's own fallback line when it has one (meta `originals_fallback`),
 * or undefined when the store holds no text. The preview and sandbox workers install it (else the example world's).
 */
export function storeProvider(contentDb: string): OriginalsText | undefined {
  const rows = storeText(contentDb);
  if (!rows) return undefined;
  const fallback = storeFallback(contentDb);
  return fallback === undefined ? textProvider(rows) : { ...textProvider(rows), fallback };
}

/**
 * content.db's `originals_tables` rows when every table is there under this build's layouts (meta `originals_tables_stamp`),
 * else undefined (read-only).
 */
export function storeTables(contentDb: string): FactTables | undefined {
  if (!existsSync(contentDb)) return undefined;
  const db = new Database(contentDb, { readonly: true, fileMustExist: true });
  try {
    const has = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'originals_tables'").get();
    if (!has) return undefined;
    const stamp = db.prepare("SELECT value FROM meta WHERE key = 'originals_tables_stamp'").get() as { value: string } | undefined;
    if (stamp?.value !== ORIGINALS_TABLES_STAMP) return undefined;
    const rows = db.prepare("SELECT name, data FROM originals_tables").all() as { name: string; data: string }[];
    return factTablesFromRows(new Map(rows.map((r) => [r.name, r.data])));
  } catch (e) {
    if (e instanceof FactTableRefused) throw new OriginalsRefused(e.message);
    throw e;
  } finally {
    db.close();
  }
}

/** `toStore`: the rows loadServerContent writes into content.db (the import and the backfill), read from the world folder. */
export type BootOriginals =
  | { source: "content.db"; provider: OriginalsText; tables: FactTables; toStore?: undefined; folderPassedOver?: true }
  | { source: "world"; provider: OriginalsText; tables: FactTables; toStore: StoredOriginals }
  | { source: "example-world"; provider: OriginalsText; tables: FactTables; toStore?: undefined };

/** The world folder's own text and tables, a refusal said as the operator's message. */
export function worldFolderOriginals(dir: string): WorldOriginals | undefined {
  try {
    return readWorldOriginals(dir);
  } catch (e) {
    if (e instanceof WorldOriginalsRefused) throw new OriginalsRefused(e.message);
    throw e;
  }
}

/** The configuration text files' lines (`cnf:` ids): the file, and what players see of it. */
const FILE_LINES: ReadonlyArray<{ file: string; ids: readonly string[]; what: string }> = [
  { file: "WCCMMUD.MSG", ids: ["cnf:USREXIT", "cnf:INACHUP"], what: "when they quit or are disconnected for being idle" },
  { file: "WCCTEXT.MSG", ids: ["cnf:GOODTEXT", "cnf:GOODPMPT"], what: "on the lawful page when they make a character" },
];

/**
 * What a world made from the operator's own game files still lacks of the configuration text files (lawful-page-from-operator-text): one
 * plain line per file, for the start log. Empty for a world with its own words (it has a fallback line): our wording is its
 * wording. A notice, never a refusal: the game says our own words there (`ownText`).
 */
export function missingFileLines(text: OriginalsText): string[] {
  if (text.fallback !== undefined) return [];
  return FILE_LINES.filter((f) => f.ids.some((id) => !text.bytes(id))).map((f) =>
    `This world has no text from your ${f.file}. Players see our own wording ${f.what}. To use yours, open the importer add-on in the console and add that file to this world.`);
}

const NO_WORDS = "This world has no game text, or has text made for another version of the game. Make it again with the add-on that imported it, restore a backup of it, or run the installer again with --example-world.";

/** The world's text for this start (see the file comment). Throws OriginalsRefused; writes nothing. */
export function bootOriginals(o: { contentDb: string; importDir: string; /** Not to be read now (admin/switchJournal.ts folderHeld). */ holdFolder?: boolean }): BootOriginals {
  // importer-addon-split I4: an add-on's world is all in content.db; the game-data folder is some other world's.
  if (storeMeta(o.contentDb, "source_fingerprint") === OWN_SOURCE) {
    const provider = storeProvider(o.contentDb);
    const tables = storeTables(o.contentDb);
    if (!provider || !tables) throw new OriginalsRefused("This world's words or tables are missing, or were made for another version of the game. Import it again with the add-on that made it, or restore a backup.");
    return { source: "content.db", provider, tables };
  }
  if (o.holdFolder) {
    const provider = storeProvider(o.contentDb);
    const tables = storeTables(o.contentDb);
    if (!provider || !tables) throw new OriginalsRefused("A world switch stopped partway, and this world's words are only in its game data folder. Run the installer again: it puts the folder's files back.");
    return { source: "content.db", provider, tables };
  }
  // A world folder with its own text and tables (world-own-text-tables) speaks them; the store is backfilled from them.
  const own = worldFolderOriginals(o.importDir);
  if (own && storeEdited(o.contentDb) !== undefined) {
    const stored = storeText(o.contentDb);
    const storedTables = storeTables(o.contentDb);
    if (stored && storedTables) {
      return { source: "content.db", provider: storeProvider(o.contentDb)!, tables: storedTables, folderPassedOver: true };
    }
  }
  if (own) {
    const toStore = storedFromWorld(own);
    return { source: "world", provider: { ...textProvider(toStore.text), fallback: own.fallback }, tables: own.tables, toStore };
  }
  const stored = storeText(o.contentDb);
  const storedTables = storeTables(o.contentDb);
  const example = existsSync(join(o.importDir, EXAMPLE_MARK));
  if (stored && (storedTables || example)) {
    return { source: "content.db", provider: storeProvider(o.contentDb)!, tables: storedTables ?? exampleWorldTables() };
  }
  if (example) return { source: "example-world", provider: exampleWorldText(), tables: storedTables ?? exampleWorldTables() };
  throw new OriginalsRefused(NO_WORDS);
}
