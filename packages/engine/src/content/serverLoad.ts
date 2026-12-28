import { ensureLineage } from "./lineage.js";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { buildGameData, readJsonContent, type RawContent } from "../data/loader.js";
import type { GameData } from "../types/templates.js";
import { OWN_SOURCE } from "./ownWorld.js";
import { ImportRefused, importWorld, sourceFingerprint } from "./importWorld.js";
import { PlayerDatabase } from "../data/database.js";
import { savedStateUseIndex, type LiveUseIndex } from "../world/liveUse.js";
import { CONTENT_DB_FILE, CONTENT_MIGRATE_DIR, ContentStore, migrateContentStore, type ContentMigration, type StoredOriginals } from "./store.js";
import { loadContentDeletes } from "./contentDeletes.js";

/*
 * Where a server's world comes from (ADR-0033 rule 6; SYS-platform-beta/editor-p1-publish-history, owner s564).
 *
 * The server reads its published world from `content.db`, which lives beside `players.db` in the server's own (writable)
 * state folder: the two are a pair (saves record the content revision they last ran on, ADR-0033 rule 7), they are backed
 * up and restored together, and the game-data folder stays the read-only import source. On the first boot with no
 * `content.db` the server builds it once from the game-data JSON (owner s564: "auto-import once").
 *
 * Later boots compare the JSON folder with the one the store was imported from (`sourceFingerprint`). A store with no
 * published edits (revision 1) whose source changed (a sysop re-ran the originals import) is rebuilt from it, so re-importing
 * works as it did before the store. A store with published edits is never overwritten: the boot logs that the folder
 * changed, and `pnpm content import --replace` is the deliberate step. `MMUD_CONTENT_SOURCE=json` makes the server read the
 * JSON folder instead (a dev escape hatch).
 *
 * Tools and tests keep calling `loadGameData()`, which reads the JSON: the harness proves the engine against vanilla's own
 * files, and the round-trip test (content/store.test.ts) pins JSON and content.db to the same GameData.
 */

/** The server's content.db: CONTENT_DB_PATH, else beside DB_PATH, else packages/engine/data/content.db (dev). */
export function contentDbPath(env: NodeJS.ProcessEnv, defaultDbPath: string): string {
  if (env.CONTENT_DB_PATH) return resolve(env.CONTENT_DB_PATH);
  return resolve(dirname(env.DB_PATH ? resolve(env.DB_PATH) : defaultDbPath), CONTENT_DB_FILE);
}

/**
 * SYS-platform-beta/install-content-db-path-unsupported (main s690): an installed server (deploy/compose.yaml sets
 * LAZARUSMUD_INSTALL=1) keeps its world beside players.db, because update and restore back up, swap and restore
 * db/content.db there. A CONTENT_DB_PATH naming anywhere else is refused at boot, in words for the sysop; undefined = fine.
 * Dev and local runs (no marker) keep the override.
 */
export function installContentDbRefusal(env: NodeJS.ProcessEnv, defaultDbPath: string): string | undefined {
  if (env.LAZARUSMUD_INSTALL !== "1" || !env.CONTENT_DB_PATH) return undefined;
  const at = contentDbPath(env, defaultDbPath);
  if (at === contentDbPath({ ...env, CONTENT_DB_PATH: undefined }, defaultDbPath)) return undefined;
  return `CONTENT_DB_PATH is set in engine.env (${env.CONTENT_DB_PATH}). An installed game server keeps its world in content.db beside players.db, where updates and restores look for it, so it cannot be moved. Remove the CONTENT_DB_PATH line from engine.env and start the game server again.`;
}

/**
 * SYS-platform-beta/editor-backup-now-names-world: the stamp every server backup carries (the scheduled one, `backup now`
 * from the CLI or the console, a world switch): this engine's BUILD_ID and the live content store. One place, so a manual
 * backup names its world exactly as a scheduled one does.
 */
export function backupStamp(env: NodeJS.ProcessEnv, defaultDbPath: string): { build: string | undefined; contentDb: string } {
  return { build: env.BUILD_ID, contentDb: contentDbPath(env, defaultDbPath) };
}

export interface ServerContent {
  gameData: GameData;
  source: "db" | "json";
  /** The content.db read (source db). */
  path?: string;
  revision?: number;
  hash?: string | null;
  /** Why this boot built content.db from the JSON folder: none yet, or an unedited store whose source changed. */
  imported: false | "missing" | "source-changed";
  /** The JSON folder changed since the import, but the store has published edits, so it was kept (log it). */
  staleSource?: boolean;
  /** The game data folder changed, but the saves hold records it lacks, so the old world was kept (the refusal's words). */
  sourceRefused?: string;
  /** The swap went ahead past saved holds the old world lacked too (importWorld `danglingHolds`): log them. */
  danglingHolds?: string[];
  /** This boot brought an older content.db up to this build's schema (editor-content-schema-migrate-on-boot). */
  migrated?: ContentMigration;
  /** This boot wrote the world's originals into content.db (none there yet, other words, or older table layouts). */
  originalsWritten?: true;
}

/**
 * import-dll-originals: the originals the boot read from the world folder (bootOriginals `toStore`) go into a store that lacks them or
 * holds another identity or older table layouts. Records are untouched (no new revision).
 */
function backfillOriginals(contentDb: string, originals: StoredOriginals): boolean {
  const store = ContentStore.open(contentDb);
  try {
    const same = (k: "originals_data_sha256" | "originals_tables_stamp") => store.originalsMeta(k) === originals.meta[k];
    const held = store.originalsHeld();
    const complete = held.text > 0 && [...originals.tables.keys()].every((n) => held.tables.includes(n));
    if (same("originals_data_sha256") && same("originals_tables_stamp") && complete) return false;
    store.writeOriginals(originals);
    store.checkpoint();
    return true;
  } finally {
    store.close();
  }
}

/**
 * What players.db's saved state holds, read as the saves' next login would (with the old store's deletes), or undefined
 * when there is no players.db yet (SYS-platform-beta/editor-import-replace-saves-check).
 */
export function savedUseFor(playersDb: string, contentDb: string): LiveUseIndex | undefined {
  if (!existsSync(playersDb)) return undefined;
  let old: GameData | undefined;
  if (existsSync(contentDb)) {
    const store = ContentStore.open(contentDb, { readonly: true });
    try {
      old = buildGameData(store.rawContent());
      old.content = { revision: store.revision(), deletes: loadContentDeletes(store) };
    } finally {
      store.close();
    }
  }
  const db = new PlayerDatabase(playersDb);
  try {
    return savedStateUseIndex(db, old);
  } finally {
    db.close();
  }
}

/**
 * The boot's source check on an existing content.db: the JSON folder (`raw`), whether it differs from the one the store was
 * imported from, and whether the store has published edits. Changed and unedited = the boot rebuilds the store from the
 * folder (loadServerContent); the map-data prebuild asks the same question so it builds that world
 * (SYS-platform-beta/map-data-prebuild-source-change). A world that came from no folder (ownWorld.ts) is never changed by one.
 */
export function sourceCheck(contentDb: string, importDir: string): { raw: RawContent; changed: boolean; edited: boolean } {
  const raw = readJsonContent(importDir);
  const store = ContentStore.open(contentDb, { readonly: true });
  try {
    const from = store.importedFrom();
    return { raw, changed: from !== OWN_SOURCE && from !== sourceFingerprint(raw), edited: store.revision() > 1 };
  } finally {
    store.close();
  }
}

export function loadServerContent(o: {
  contentDb: string; importDir: string; env: NodeJS.ProcessEnv; now: Date; savedUse?: () => LiveUseIndex | undefined;
  /** The folder may hold another world's files now (admin/switchJournal.ts folderHeld): an existing content.db runs as it is. */
  holdFolder?: boolean;
  /**
   * SYS-platform-beta/content-boot-publish-before-migrate: the server's boot publishes (content/scheduleBoot.ts), run on an
   * existing content.db once it is at this build's schema and before the source check and the load read it. They open the
   * store writable with `existing`, which refuses an older schema, so they must not run before the migration; a too-new
   * store throws in the migration first (the rollback guard) and they never run on it.
   */
  bootPublish?: () => void;
  /** The originals the boot read from the world folder (bootOriginals `toStore`): the import and the backfill write them. */
  originals?: StoredOriginals;
}): ServerContent {
  if (o.env.MMUD_CONTENT_SOURCE === "json") {
    return { gameData: buildGameData(readJsonContent(o.importDir)), source: "json", imported: false };
  }
  let imported: ServerContent["imported"] = false;
  let staleSource = false;
  let sourceRefused: string | undefined;
  let danglingHolds: string[] | undefined;
  // SYS-platform-beta/editor-content-schema-migrate-on-boot: a release that adds a content.db migration migrates the store
  // here, the server's own start, before every read-only open below (and savedUse's, and the map-data worker's after it).
  // The update's kept copy (deploy/update.mjs step 5) is what Go back returns to; the snapshot is for a hand upgrade.
  const migrated = existsSync(o.contentDb)
    ? migrateContentStore(o.contentDb, { snapshotDir: join(dirname(o.contentDb), CONTENT_MIGRATE_DIR), now: o.now })
    : null;
  if (existsSync(o.contentDb)) o.bootPublish?.();
  if (!existsSync(o.contentDb)) {
    importWorld(o.importDir, o.contentDb, { now: o.now, originals: o.originals });
    imported = "missing";
  } else if (!o.holdFolder) {
    const { raw, changed, edited } = sourceCheck(o.contentDb, o.importDir);
    if (changed && !edited) {
      try {
        ({ danglingHolds } = importWorld(o.importDir, o.contentDb, { now: o.now, raw, savedUse: o.savedUse?.(), originals: o.originals }));
        imported = "source-changed";
      } catch (e) {
        if (!(e instanceof ImportRefused)) throw e;
        sourceRefused = e.message; // the old world is kept, as for an edited store
      }
    } else if (changed) {
      staleSource = true;
    }
  }
  const originalsWritten = o.originals ? backfillOriginals(o.contentDb, o.originals) : false;
  // A store made before lineage was recorded gets one now, so a copy made from here on shows it is this world's line
  // (console-make-world-live, content/lineage.ts).
  ensureLineage(o.contentDb, o.now);
  const store = ContentStore.open(o.contentDb, { readonly: true });
  try {
    const gameData = buildGameData(store.rawContent());
    gameData.content = { revision: store.revision(), deletes: loadContentDeletes(store) };
    return {
      gameData,
      source: "db",
      path: o.contentDb,
      revision: store.revision(),
      hash: store.contentHash(),
      imported,
      ...(staleSource ? { staleSource } : {}),
      ...(sourceRefused ? { sourceRefused } : {}),
      ...(danglingHolds ? { danglingHolds } : {}),
      ...(migrated ? { migrated } : {}),
      ...(originalsWritten ? { originalsWritten: true as const } : {}),
    };
  } finally {
    store.close();
  }
}
