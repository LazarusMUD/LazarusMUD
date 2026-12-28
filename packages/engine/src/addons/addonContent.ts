import Database from "better-sqlite3";
import { chmodSync, closeSync, existsSync, mkdirSync, openSync } from "node:fs";
import path from "node:path";
import type { AddonContent, AddonDb, AddonManifest, WorldStorage } from "@lazarus/addon-api";
import { contentService, packsOver, worldHandlesOver, worldsOver, type ContentServiceOptions } from "../content/service.js";
import { compareReads } from "../content/compare.js";
import type { WorldHome } from "../content/worlds.js";

/*
 * addon-api 1.16.0 (editor-addon-move M3 part 2, mmud/docs/ideas/editor-addon.md §8): what the console host hands an add-on
 * of the world (`AddonContext.content`) and of its own files (`AddonContext.openDb`). Core builds one content service for
 * every add-on in the console (one engine worker, started on the first ask) over the same world home the server plays.
 */

export interface AddonContentOptions {
  /** The worlds: the live content.db and its folder (content/worlds.ts). */
  home: WorldHome;
  /** The game server through the operator CLI (absent = the live world's gate answers `no-engine`). */
  engine?: ContentServiceOptions["engine"];
  /** No game server runs any of these worlds (content/service.ts). */
  noGame?: ContentServiceOptions["noGame"];
  now: () => Date;
  writeWaitMs: number;
  printed?: ContentServiceOptions["printed"];
  /** editor-sandbox-play S2: the console's play area (its sandboxes and tickets). */
  play?: ContentServiceOptions["play"];
}

/** addon-api 1.19.0 `AddonContent.packs`: packs with no world open (`of`, `read`). */
const WORLD_FREE_PACKS = (() => {
  const p = packsOver(undefined);
  return { of: p.of, read: p.read } as AddonContent["packs"];
})();

/** The content service an add-on gets: worlds, handles (with its world storage when it asks), the gate, the worker. */
export function addonContent(o: AddonContentOptions): AddonContent {
  const worlds = worldsOver(o.home);
  const service = contentService({
    dbOf: (w) => worlds.dbOf(w),
    ...(o.engine ? { engine: o.engine } : {}),
    ...(o.noGame ? { noGame: o.noGame } : {}),
    now: o.now,
    writeWaitMs: o.writeWaitMs,
    ...(o.printed ? { printed: o.printed } : {}),
    ...(o.play ? { play: o.play } : {}),
  });
  const plain = worldHandlesOver((w) => worlds.dbOf(w), { writeWaitMs: o.writeWaitMs });
  return {
    worlds,
    publishGate: service.publishGate,
    engineWorker: service.engineWorker,
    sandboxes: service.sandboxes,
    playCounts: service.playCounts,
    handles: (storage?: WorldStorage) => (storage ? worldHandlesOver((w) => worlds.dbOf(w), { writeWaitMs: o.writeWaitMs, storage }) : plain),
    packs: WORLD_FREE_PACKS,
    compare: compareReads as unknown as AddonContent["compare"],
  };
}

/** A file name `openDb` takes: plain (no folder), lower-case letters, digits, dots, dashes or underscores, ending `.db`. */
const DB_FILE = /^[a-z0-9][a-z0-9._-]{0,60}\.db$/;

/** Why `openDb(file)` is refused for this add-on, or undefined. */
export function openDbProblem(manifest: Pick<AddonManifest, "name" | "storage">, file: string): string | undefined {
  if (!DB_FILE.test(file) || file.includes("..")) return `${file} is not a plain .db file name`;
  if (!(manifest.storage ?? []).includes(file)) return `${manifest.name}'s addon.json storage does not list ${file}`;
  return undefined;
}

/** `AddonContext.openDb`: an SQLite file in the add-on's data folder, made if missing. */
export function openAddonDb(dataDir: string, manifest: Pick<AddonManifest, "name" | "storage">, file: string): AddonDb {
  const p = openDbProblem(manifest, file);
  if (p) throw new Error(p);
  mkdirSync(dataDir, { recursive: true });
  // An add-on's storage is private to the host's user (0600, made so before SQLite opens it): the editor's builders.db holds
  // sign-in sessions and API keys (the console's bridge did this for it until editor-addon-move part 5b-ii).
  const f = path.join(dataDir, file);
  if (!existsSync(f)) closeSync(openSync(f, "a", 0o600));
  chmodSync(f, 0o600);
  const db = new Database(f);
  return {
    prepare: (q) => db.prepare(q),
    exec: (q) => db.exec(q),
    pragma: (q, opt) => db.pragma(q, opt),
    get inTransaction() {
      return db.inTransaction;
    },
    transaction: (fn) => db.transaction(fn)(),
    close: () => db.close(),
  };
}
