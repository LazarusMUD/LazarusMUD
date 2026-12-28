/**
 * SYS-platform-beta/editor-world-lifecycle: the worlds one editor host holds (ADR-0035 rule 1, ADR-0033 rule 1).
 *
 * The server's own world is `live`: the content.db the game serves (CONTENT_DB_PATH). Every other world is a folder
 * `worlds/<id>/` beside it, holding its own `content.db` (and, like the live one, its `backups/`). The editor lists them and
 * opens any one; publishing in a world that is not live only makes a new revision there (ADR-0035 rule 5). Making another
 * world live is a console action (rule 2), not this module. Core's (ADR-0042 rule 3, `@lazarus/addon-api` Worlds): who may
 * make or rename a world is the add-on's call (the editor: the Owner, ADR-0038 rule 2), checked before it calls here.
 *
 * A new world starts one of four ways (editor-experience.md §3.1, ADR-0035 rule 1):
 *  - empty: no records; the World checklist leads the builder to a playable world;
 *  - example: a copy of Tallowmere (ADR-0037, `packages/engine/worlds/example`);
 *  - copy: a copy of another world on this host, at its published revision (drafts stay behind);
 *  - import: the host's game data folder (the BYO vanilla import, canonical-extraction.md), never a path a request names;
 *  - records: records, words and tables an importer add-on read (importer-addon-split I1, `@lazarus/addon-api` WorldImport),
 *    checked as an import is; not a start a builder picks, so `Worlds.starts` never lists it.
 */
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { copyEditorDb, editorDbPathFor } from "./worldFiles.js";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { RawContent } from "../data/loader.js";
import type { WorldRefusal } from "@lazarus/addon-api";
import { EXAMPLE_MARK } from "../originals/bootOriginals.js";
import { hasWorldOriginals, readWorldOriginals, storedFromWorld } from "../originals/worldOriginals.js";
import { ImportRefused, importWorld, rawFromImport } from "./importWorld.js";
import { ContentStore, type StoredOriginals } from "./store.js";
import { charactersFor, lineageOf, newLineage, type MakeLiveCharacters } from "./lineage.js";

/** The live world's id. Every other id is a folder name under `worlds/`. */
export const LIVE_WORLD = "live";

/** A world id: lower-case letters, digits and dashes, 1-40 long, not `live`. It is a folder name, so nothing else. */
export const WORLD_ID = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;

/** The longest world name (ours: a tab and a list row show it whole). */
export const WORLD_NAME_MAX = 60;

/** Tallowmere's folder, as the release ships it (deploy/install.mjs keeps it). */
export const EXAMPLE_WORLD_FOLDER = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "worlds", "example");

export interface WorldHome {
  /** The live world's content.db; undefined when this host has none known (then only `worlds/` is listed). */
  liveDb: string | undefined;
  /** The folder that holds `worlds/`: the live world's folder, else the state folder. */
  dir: string;
  /** The host's game data folder (the `import` start). Absent = no import start offered. */
  gameDataDir?: string;
  /** Tallowmere's folder (tests may point it elsewhere). */
  exampleDir?: string;
}

export interface WorldSummary {
  id: string;
  name: string;
  live: boolean;
  revision: number;
  /** Records across every kind (a quick "how big"; 0 = an empty world). */
  records: number;
  /**
   * Not on the live world: what making this world live does to the characters (content/lineage.ts). "keep" when it is the
   * live world's content line (a copy of it), "fresh" otherwise, including when its lineage cannot be shown.
   */
  characters?: MakeLiveCharacters;
}

export type WorldStart =
  | { from: "empty" }
  | { from: "example" }
  | { from: "import" }
  | { from: "copy"; world: string }
  | { from: "records"; content: unknown };

/** A world call refused (`@lazarus/addon-api` WorldRefusal): the add-on turns `refusal` into its own answer. */
export class WorldRefused extends Error implements WorldRefusal {
  readonly refused = "world" as const;
  constructor(
    readonly refusal: WorldRefusal["refusal"],
    message: string,
  ) {
    super(message);
  }
}

const worldsDir = (home: WorldHome): string => join(home.dir, "worlds");

/** The content.db of world `id`, or undefined when the id is not one this host could hold (never a path outside `worlds/`). */
export function worldDb(home: WorldHome, id: string): string | undefined {
  if (id === LIVE_WORLD) return home.liveDb;
  if (!WORLD_ID.test(id)) return undefined;
  return join(worldsDir(home), id, "content.db");
}

/** The name shown for a world that was never named. */
const defaultName = (id: string): string => (id === LIVE_WORLD ? "Live World" : id);

/** The name a never-named live world takes once it is not live: it says when it stopped being live (`Live world until 2026-12-13`). */
export const formerLiveName = (at: Date): string => `Live world until ${at.toISOString().slice(0, 10)}`;

/** A live world's own name; null when it has none, or only the one formerLiveName gave it, which is not true of a live world. */
export const liveWorldName = (name: string | null): string | null =>
  name === null || /^Live world until \d{4}-\d{2}-\d{2}$/.test(name) ? null : name;

function summary(id: string, db: string): WorldSummary | undefined {
  if (!existsSync(db)) return undefined;
  const s = ContentStore.open(db, { readonly: true });
  try {
    const n = s.sqlite.prepare("SELECT COUNT(*) AS n FROM records").get() as { n: number };
    const live = id === LIVE_WORLD;
    const name = live ? liveWorldName(s.worldName()) : s.worldName();
    return { id, name: name ?? defaultName(id), live, revision: s.revision(), records: n.n };
  } finally {
    s.close();
  }
}

/** Every world on this host: the live one first, then the rest by name. A folder without a content.db is not a world. */
export function listWorlds(home: WorldHome): WorldSummary[] {
  const out: WorldSummary[] = [];
  const live = home.liveDb ? summary(LIVE_WORLD, home.liveDb) : undefined;
  if (live) out.push(live);
  const liveLine = live ? lineageOf(home.liveDb!) : null;
  const dir = worldsDir(home);
  const rest: WorldSummary[] = [];
  if (existsSync(dir)) {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory() || !WORLD_ID.test(e.name) || e.name === LIVE_WORLD) continue;
      const db = join(dir, e.name, "content.db");
      const w = summary(e.name, db);
      if (w) rest.push({ ...w, characters: charactersFor(liveLine, lineageOf(db)) });
    }
  }
  rest.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.id.localeCompare(b.id));
  return [...out, ...rest];
}

/** A world name as typed: trimmed, inner runs of space made one, 1..WORLD_NAME_MAX, no control characters. */
export function worldName(name: unknown): string | null {
  if (typeof name !== "string") return null;
  const n = name.trim().replace(/\s+/g, " ");
  if (!n || n.length > WORLD_NAME_MAX || /\p{Cc}/u.test(n)) return null;
  return n;
}

/** The folder id for a new world named `name`: its words in lower case joined by dashes, numbered when taken. */
export function newWorldId(home: WorldHome, name: string): string {
  const base =
    name
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32)
      .replace(/-+$/, "") || "world";
  const taken = (id: string) => id === LIVE_WORLD || existsSync(join(worldsDir(home), id));
  if (!taken(base)) return base;
  for (let n = 2; ; n++) if (!taken(`${base}-${n}`)) return `${base}-${n}`;
}

const EMPTY: RawContent = { races: [], classes: [], monsters: [], items: [], rooms: [], spells: [], config: [] };

/**
 * The words and tables of the `import` start: undefined when the game data folder brings its own (importWorld reads them) or
 * is the example world (its are in code). A folder an older server's import made has none, and core reads no original file
 * (importer-addon-split I4): they are those of the live world, else of another world here, that such an import filled
 * (`originals_source` = "dll"). With none, the world could not start, so it is refused.
 */
function folderWords(home: WorldHome): StoredOriginals | undefined {
  const dir = home.gameDataDir!;
  if (hasWorldOriginals(dir) || existsSync(join(dir, EXAMPLE_MARK))) return undefined;
  for (const { id } of listWorlds(home)) {
    const s = ContentStore.open(worldDb(home, id)!, { readonly: true });
    try {
      const held = s.originalsMeta("originals_source") === "dll" ? s.readOriginals() : null;
      if (held) return held;
    } finally {
      s.close();
    }
  }
  throw new WorldRefused("unavailable", "The game data folder has no game text, so a world made from it could not start. Copy one of your worlds, or bring your files in with an importer add-on.");
}

/**
 * Makes a new world (the caller has checked who may: the editor lets the Owner, ADR-0038 rule 2). Built in a temporary folder and renamed into `worlds/` only when the whole start passed, so a failed start leaves nothing.
 */
export function createWorld(home: WorldHome, o: { name: unknown; start: WorldStart; now: Date }): WorldSummary {
  const name = worldName(o.name);
  if (!name) throw new WorldRefused("invalid", `A world needs a name of 1 to ${WORLD_NAME_MAX} characters.`);
  const lower = name.toLowerCase();
  if (listWorlds(home).some((w) => w.name.toLowerCase() === lower)) throw new WorldRefused("taken", `There is already a world named ${name}.`);
  const start = o.start;
  let source: string | undefined;
  let given: ReturnType<typeof rawFromImport> | undefined;
  if (start.from === "copy") {
    const db = typeof start.world === "string" ? worldDb(home, start.world) : undefined;
    if (!db || !existsSync(db)) throw new WorldRefused("missing", `There is no world ${String(start.world)} to copy.`);
    source = db;
  } else if (start.from === "import") {
    if (!home.gameDataDir || !existsSync(home.gameDataDir)) throw new WorldRefused("unavailable", "This computer has no game data folder to import.");
  } else if (start.from === "records") {
    try {
      given = rawFromImport(start.content);
    } catch (e) {
      if (e instanceof ImportRefused) throw new WorldRefused("invalid", e.message);
      throw e;
    }
  } else if (start.from !== "empty" && start.from !== "example") {
    throw new WorldRefused("invalid", "A new world starts empty, from the example world, from another world, or from the game data.");
  }

  const id = newWorldId(home, name);
  const root = worldsDir(home);
  mkdirSync(root, { recursive: true });
  const temp = join(root, `.new-${id}`);
  rmSync(temp, { recursive: true, force: true });
  mkdirSync(temp, { recursive: true });
  const db = join(temp, "content.db");
  try {
    if (start.from === "copy") {
      const from = ContentStore.open(source!, { readonly: true });
      let sourceName: string | null;
      try {
        sourceName = start.world === LIVE_WORLD ? liveWorldName(from.worldName()) : from.worldName();
        from.backupTo(db);
      } finally {
        from.close();
      }
      // The editor's own file goes with it (editor-addon-move M2); the editor clears its rows naming drafts after this.
      copyEditorDb(source!, editorDbPathFor(db));
      // Drafts belong to the world they were made in: the copy starts at the published revision with none.
      const s = ContentStore.open(db, { existing: true });
      try {
        s.sqlite.exec("DELETE FROM draft_steps; DELETE FROM draft_changes; DELETE FROM drafts;");
        // The copy carries its source's lineage (the backup copied it); a source that never had one gives the copy none,
        // so it cannot show it is the source's line (content/lineage.ts). Its origin is recorded for the Worlds card.
        s.setCopiedFrom({ world: start.world, name: sourceName });
      } finally {
        s.close();
      }
    } else if (start.from === "empty") {
      const s = ContentStore.open(db);
      try {
        s.importRaw(EMPTY, o.now.toISOString());
        s.setLineage(newLineage(o.now));
        // An empty world still speaks: it starts with the example world's words and tables (world-own-text-tables piece 4),
        // which its builders then change in the editor, so it never needs a DLL or the example mark.
        const words = readWorldOriginals(home.exampleDir ?? EXAMPLE_WORLD_FOLDER);
        if (words) s.writeOriginals(storedFromWorld(words));
      } finally {
        s.close();
      }
    } else if (given) {
      // A record the store refuses is the importer's fault, said as the world's refusal; the temp folder goes with it.
      try {
        importWorld(temp, db, { now: o.now, raw: given.raw, originals: given.originals, own: true });
      } catch (e) {
        if (e instanceof ImportRefused) throw new WorldRefused("invalid", e.message);
        throw e;
      }
    } else {
      importWorld(start.from === "example" ? (home.exampleDir ?? EXAMPLE_WORLD_FOLDER) : home.gameDataDir!, db, { now: o.now, originals: start.from === "import" ? folderWords(home) : undefined });
    }
    const s = ContentStore.open(db, { existing: true });
    try {
      s.setWorldName(name);
      s.checkpoint();
    } finally {
      s.close();
    }
    renameSync(temp, join(root, id));
  } catch (e) {
    rmSync(temp, { recursive: true, force: true });
    throw e;
  }
  return summary(id, join(root, id, "content.db"))!;
}

/** Renames a world (the caller has checked who may). The id (its folder) stays. */
export function renameWorld(home: WorldHome, id: string, name: unknown): WorldSummary {
  const n = worldName(name);
  if (!n) throw new WorldRefused("invalid", `A world needs a name of 1 to ${WORLD_NAME_MAX} characters.`);
  const db = worldDb(home, id);
  if (!db || !existsSync(db)) throw new WorldRefused("missing", `There is no world ${id}.`);
  if (listWorlds(home).some((w) => w.id !== id && w.name.toLowerCase() === n.toLowerCase()))
    throw new WorldRefused("taken", `There is already a world named ${n}.`);
  const s = ContentStore.open(db, { existing: true });
  try {
    s.setWorldName(n);
  } finally {
    s.close();
  }
  return summary(id, db)!;
}
