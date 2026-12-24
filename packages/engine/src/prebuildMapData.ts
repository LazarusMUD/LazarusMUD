/**
 * SYS-platform-beta/update-prebuild-map-data: builds the web page's map and travel data into the keyed cache beside players.db,
 * then exits. The updater runs it in a one-off container of the NEW release's image while the old one still serves
 * (`deploy/update.mjs` "Prepare the new version"), so the switch boots from the cache in seconds. Same key, same folder as
 * the engine's own start (`index.ts` ClientGameData): a key that matches is a hit and returns at once; a stale or missing one
 * is built. It reads no players and opens no socket; game data is only read. SYS-platform-beta/editor-json-readers-from-store:
 * like the engine, it reads the published world from content.db beside players.db when there is one (read-only), or the
 * world the boot will rebuild it to when that store is unedited and the folder changed (map-data-prebuild-source-change).
 *
 * Output: the LAST stdout line is the result, `{"ok":true,"cached":bool,"files":n,"bytes":n,"ms":n}` or `{"ok":false,"error":"..."}`.
 * Before it, while a build runs, `{"progress":n}` lines (n = whole percent of the build, 0-99, each once;
 * SYS-platform-beta/prepare-progress-percent: the updater's Preparing (n%)). Exit 0 only when the cache holds this release's data.
 */
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { storedWorldClientSet } from "./originals/worldClientSet.js";
import { ClientGameData } from "./platform/clientGameData.js";
import { contentDbPath, sourceCheck } from "./content/serverLoad.js";
import { ImportRefused, importWorld } from "./content/importWorld.js";
import { worldSource } from "./content/worldSource.js";
import { CONTENT_DB_FILE, migratedContentCopy } from "./content/store.js";
import { MAP_DATA_CACHE_FILE } from "./platform/mapDataCache.js";

export interface PrebuildResult {
  ok: boolean;
  cached?: boolean;
  files?: number;
  bytes?: number;
  ms?: number;
  error?: string;
}

/** A JSON folder the boot's source check could not read (a file missing or not JSON). */
function isUnreadableFolder(e: unknown): boolean {
  return e instanceof SyntaxError || (e as NodeJS.ErrnoException | null)?.code === "ENOENT";
}

/**
 * The content.db the next boot will read (content/serverLoad.ts loadServerContent), or null when it reads the JSON folder.
 * The live content.db is never written: the old engine still serves it. Built in `scratch()` when the boot would change it:
 *  - SYS-platform-beta/editor-content-schema-migrate-on-boot: a store behind this release is read from a migrated copy (the
 *    cache key is the world's hash, not its path, so the switch's boot hits it);
 *  - SYS-platform-beta/map-data-prebuild-source-change: an unedited store whose JSON folder changed, or no store at all, is
 *    (re)built from the folder, as the boot does. The boot's saves check (savedUse) is not run here: it would open players.db
 *    with this release's migrations while the old engine serves it. When it refuses, or the folder's records are refused or
 *    can't be read, this keeps what the boot then keeps (the old store), so only that refused boot builds its map data.
 */
function bootWorld(o: { dataDir: string; liveDb: string; env: NodeJS.ProcessEnv; scratch: () => string }): string | null {
  const world = worldSource({ dataDir: o.dataDir, contentDb: o.liveDb, env: o.env });
  if (world.kind === "json" && o.env.MMUD_CONTENT_SOURCE === "json") return null;
  const current = world.kind === "store" ? migratedContentCopy(world.contentDb, o.scratch()) ?? world.contentDb : null;
  try {
    const check = current ? sourceCheck(current, o.dataDir) : null;
    if (check && (!check.changed || check.edited)) return current;
    const rebuilt = join(o.scratch(), "reimport", CONTENT_DB_FILE);
    mkdirSync(dirname(rebuilt), { recursive: true });
    importWorld(o.dataDir, rebuilt, { now: new Date(0), ...(check ? { raw: check.raw } : {}) });
    return rebuilt;
  } catch (e) {
    if (!(e instanceof ImportRefused) && !isUnreadableFolder(e)) throw e;
    return current;
  }
}

/** The whole percent a progress report shows (as the console's Building the map data (n%)): never 100 before the result. */
export function progressPercent(p: { done: number; total: number }): number | null {
  return p.total > 0 ? Math.max(0, Math.min(99, Math.floor((100 * p.done) / p.total))) : null;
}

/** One build into the cache at `dbPath`'s folder; never retries (the caller decides what a failure means). */
export async function prebuildMapData(o: {
  dataDir: string;
  dbPath: string;
  /** The server's content.db; default `contentDbPath` (CONTENT_DB_PATH, else beside dbPath). Used only when it exists. */
  contentDb?: string;
  env?: NodeJS.ProcessEnv;
  workerPath?: string;
  now?: () => number;
  /** The build's progress (ClientGameData `onProgress`: `done` of `total` over the whole build); none for a cache hit. */
  onProgress?: (p: { done: number; total: number }) => void;
}): Promise<PrebuildResult> {
  const now = o.now ?? (() => performance.now());
  const t0 = now();
  let saveError: string | null = null;
  let summary: { files: number; bytes: number; cached: boolean } | { error: string } | null = null;
  const env = o.env ?? process.env;
  const liveDb = o.contentDb ?? contentDbPath({ ...env, DB_PATH: o.dbPath }, o.dbPath);
  let scratch: string | null = null;
  let contentDb: string | null = null;
  try {
    contentDb = bootWorld({ dataDir: o.dataDir, liveDb, env, scratch: () => (scratch ??= mkdtempSync(join(tmpdir(), "prebuild-content-"))) });
    // nav-data-server-alignment-words: the set the next boot will send, read once, so the loop lines word alignment doors.
    const set = storedWorldClientSet({ contentDb, boot: { liveDb, importDir: o.dataDir } });
    const data = new ClientGameData({
      dataDir: o.dataDir,
      ...(contentDb ? { contentDb } : {}),
      originals: () => set,
      cachePath: resolve(dirname(o.dbPath), MAP_DATA_CACHE_FILE),
      ...(o.workerPath ? { workerPath: o.workerPath } : {}),
      onCache: (e) => { if (e.kind === "save-failed") saveError = e.error; },
      onBuilt: (s) => { summary = s; },
      ...(o.onProgress ? { onProgress: (p: { done: number; total: number }) => o.onProgress!({ done: p.done, total: p.total }) } : {}),
    });
    data.stopRetrying();
    await data.start();
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e), ms: Math.round(now() - t0) };
  } finally {
    if (scratch) rmSync(scratch, { recursive: true, force: true });
  }
  const ms = Math.round(now() - t0);
  const s = summary as { files: number; bytes: number; cached: boolean } | { error: string } | null;
  if (!s) return { ok: false, error: "the build gave no result", ms };
  if ("error" in s) return { ok: false, error: s.error, ms };
  if (saveError) return { ok: false, error: `built, but the cache could not be saved: ${saveError}`, ms };
  return { ok: true, cached: s.cached, files: s.files, bytes: s.bytes, ms };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  // The engine's own defaults (index.ts, data/loader.ts), so a key computed here is the one the next start computes.
  const { dataDir } = await import("./data/loader.js");
  const dbPath = process.env.DB_PATH ? resolve(process.env.DB_PATH) : resolve(dirname(fileURLToPath(import.meta.url)), "../data/players.db");
  let shown = -1;
  const onProgress = (p: { done: number; total: number }) => {
    const n = progressPercent(p);
    if (n === null || n <= shown) return;
    shown = n;
    process.stdout.write(`${JSON.stringify({ progress: n })}\n`);
  };
  const r = await prebuildMapData({ dataDir, dbPath, onProgress });
  process.stdout.write(`${JSON.stringify(r)}\n`);
  process.exit(r.ok ? 0 : 1);
}
