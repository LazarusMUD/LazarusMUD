import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import type { IncomingMessage, ServerResponse } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { Worker } from "node:worker_threads";
import { bundlePath, FROM_SOURCE, freshBundles } from "./workerBundles.js";
import { endWorker, workerLoaded } from "./endWorker.js";
import { trackWorker } from "./threadStats.js";
import { mapDataKey, readKeyedMapDataCache, writeKeyedMapDataCache, type CacheMiss } from "./mapDataCache.js";
import { storeIdentity, storeRoomCount } from "../content/worldSource.js";
import { MAP_WORKER_HEAP_MB, mapBuildHeap } from "./mapBuildHeap.js";
import { sysopOptions } from "../data/sysopOptions.js";
import type { ContentKind } from "@lazarus/game-model";
import type { LivePatch } from "../content/livePatch.js";
import type { ClientOriginals } from "../originals/clientSet.js";

/**
 * SYS-platform-beta/client-runtime-data: the web page's map and travel files, served by the engine from the sysop's own
 * data folder (`GAME_DATA_DIR`) instead of being baked into the page's build. The page fetches them at start
 * (`web-client src/gameData.ts`), so a release ships one prebuilt page with no game content in it.
 *
 * The files are built once per process by the game-data worker (web-client `src/headless/navDataWorker.ts`, bundled as
 * `dist/nav-data-worker.mjs`), off the game loop: about 13 s on the full data. A request that comes in first waits for
 * the build (up to `waitMs`), then gets the file, gzipped when the browser accepts it, with an ETag. No data folder or no
 * `rooms.json` answers 404 (the page then shows an empty map, as a build without data did); a failed or late build 503,
 * which the page retries. SYS-platform-beta/map-data-cache: the build is saved beside players.db and reused while its key
 * matches (mapDataCache.ts); a failed build is retried (map-data-ready-gate).
 *
 * SYS-platform-beta/editor-json-readers-from-store: when the server runs from a content store (`contentDb`), the worker
 * reads the published world from it, and the cache key is the store's content hash instead of the data folder's files.
 * A live publish that changed a kind the build reads calls `refresh()`: the worker builds the new files in the background
 * while the old ones keep serving, then they are swapped in at once (new ETags, so a page that loads next gets them).
 */
export const GAME_DATA_FILES = ["rooms-layout.json", "nav.json"] as const;
/**
 * SYS-platform-beta/bots-hurting-rooms: built with them for the bots' runner alone (web-client navDataWorker.ts). It says which
 * rooms hurt, which the game doesn't tell a player, so it is never served and never named in the tags.
 */
export const ROOM_HURTS_FILE = "room-hurts.json";
const served = (name: string): boolean => (GAME_DATA_FILES as readonly string[]).includes(name);

/** The built map text the offline runner and its planner parse, or null when the build has no map. */
export async function builtMapText(data: Pick<ClientGameData, "start">): Promise<{ layout: string; nav: string; hurts?: string } | null> {
  const built = await data.start();
  const text = (name: string) => {
    const f = "files" in built ? built.files?.get(name) : undefined;
    return f && Buffer.from(f.body).toString("utf8");
  };
  const [layout, nav, hurts] = [text("rooms-layout.json"), text("nav.json"), text(ROOM_HURTS_FILE)];
  return layout && nav ? { layout, nav, ...(hurts ? { hurts } : {}) } : null;
}
const PATH_PREFIX = "/data/";

/**
 * SYS-platform-beta/vellum-art-plates: the Vellum book's area pictures and their table `plates.json`, requested by the page at
 * `/data/plates/<file>` (web-client `art/plates.ts` AREA_DIR). Their names are game area names, so the build script writes them
 * into the git-ignored `packages/web-client/public/data/plates/` (BYO data, never committed). Vite serves that in dev; a built
 * page is served by this server, which finds the folder, first hit wins, at: `opts.platesDir`, `<GAME_DATA_DIR>/plates`
 * (a deployed data folder), `packages/web-client/public/data/plates` and `packages/web-client/dist/data/plates` (a checkout).
 * Only files that exist there are served, only these two kinds; a missing folder or file is a plain 404 (a data-free install),
 * except the table: with none on disk it is an empty one (`{"areas":{}}`, what the page already reads as no table), so a
 * Lazarus page on an install with no area pictures logs no 404 at every start (P s814 release-sweep-dark-and-404s).
 */
const PLATES_PREFIX = `${PATH_PREFIX}plates/`;
const PLATE_TYPES: Record<string, string> = { ".webp": "image/webp", ".json": "application/json" };
// cap: input name length bound for a plate file (web-client art/plates.ts slugOf writes lower-case letters, digits, hyphens); 120 is far past any area name
const PLATE_NAME = /^[a-z0-9][a-z0-9-]{0,120}\.(webp|json)$/;
const WEB_CLIENT_PUBLIC = fileURLToPath(new URL("../../../web-client/public/data/plates", import.meta.url));
const WEB_CLIENT_DIST = fileURLToPath(new URL("../../../web-client/dist/data/plates", import.meta.url));

interface GameDataFile {
  body: Uint8Array;
  gzip: Uint8Array;
  etag: string;
}
/** Mirrors web-client `navDataWorker.ts` GameDataMessage (the engine's tsc never compiles web-client sources). */
type GameDataMessage =
  | { op: "built"; files: Record<string, GameDataFile> | null }
  | { op: "failed"; error: string }
  | { op: "progress"; step: BuildProgressStep; done: number; total: number };
/** Where a build is (SYS-platform-beta/update-progress-not-clock): the map layout, then the travel catalogue's loops. */
export type BuildProgressStep = "layout" | "catalogue";
type Built = { files: Map<string, GameDataFile> | null; cached?: boolean } | { error: string };
/**
 * The kinds the build reads (web-client `nav/navData.ts` `buildNavData`, which opens each as `<kind>.json`; its test holds the
 * two to each other). A publish that changed none of them leaves the files as they are.
 */
export const NAV_DATA_KINDS: readonly ContentKind[] = [
  "rooms", "shops", "classes", "races", "items", "messages", "spells", "maps", "textblocks", "monsters", "spawnmonsters", "world",
];
/**
 * True when a live patch changed what the build reads, so `refresh()` is worth a build. Restart kinds (maps, world) are not
 * in the running game until the next boot, so they wait for it too (the boot's key differs: the store's hash changed).
 */
export function patchChangesNavData(patch: Pick<LivePatch, "records" | "spawnMonsters">): boolean {
  return patch.spawnMonsters !== undefined || patch.records.some((r) => NAV_DATA_KINDS.includes(r.kind));
}
/** The longest wait between two tries of a failed build. */
// cap: engineering client game data retry ceiling
export const RETRY_MAX_MS = 30 * 60_000;

export { MAP_WORKER_HEAP_MB };

/** The built bundle in `dist/`; an engine run from source rebuilds it at the first start (workerBundles.ts). */
export const DEFAULT_NAV_DATA_WORKER = bundlePath("nav-data-worker.mjs");

/** The set as the worker takes it (web-client navDataWorker.ts `originals`), or nothing. */
function originalsData(set: ClientOriginals | null): { originals?: { hash: string; text: Record<string, string>; commandWords: unknown[] } } {
  return set ? { originals: { hash: set.hash, text: { ...set.text }, commandWords: [...set.commandWords] } } : {};
}

/** LOOPDROPS OFF (`data/sysopOptions.ts` tokens DATA 1, SEEN 2, OFF 3). */
const LOOPDROPS_OFF = 3;

/**
 * SYS-platform-beta/nav-gated-loop-drop-steer (main s764, a security review's find): the client never gets data the
 * server's setting withholds. The catalogue marks each gated loop with its gate key's droppers (`why.family.gateDrops`,
 * automation `nav/gateDrops.ts`), read from the game's drop rows; under LOOPDROPS OFF the served nav.json leaves them out.
 * Every key item's droppers (`keyDrops`, nav-loop-key-drop-steer, owner s769) are left out too.
 * Returns the catalogue without them (each loop and its open side), or null when it has none (the file serves as built).
 */
export function navWithoutGateDrops(nav: unknown): unknown | null {
  const loops = (nav as { loops?: unknown })?.loops;
  if (!Array.isArray(loops)) return null;
  const { keyDrops, ...navRest } = nav as { keyDrops?: unknown };
  let found = keyDrops !== undefined;
  const strip = (loop: unknown): unknown => {
    const fam = (loop as { why?: { family?: Record<string, unknown> } })?.why?.family;
    if (!fam || typeof fam !== "object") return loop;
    const { gateDrops, openSide, ...rest } = fam;
    if (gateDrops !== undefined) found = true;
    const side = openSide === undefined ? undefined : strip(openSide);
    const l = loop as { why: object };
    return { ...l, why: { ...l.why, family: { ...rest, ...(side === undefined ? {} : { openSide: side }) } } };
  };
  const out = loops.map(strip);
  return found ? { ...navRest, loops: out } : null;
}

export interface ClientGameDataOptions {
  dataDir: string;
  /** Where the Vellum area pictures are (default: searched, see PLATES_PREFIX). */
  platesDir?: string;
  /** The LOOPDROPS option now (default: the live `sysopOptions`); OFF serves nav.json without gate-key droppers. */
  loopDrops?: () => number;
  /**
   * The server's content.db when it runs from one (SYS-platform-beta/editor-json-readers-from-store): the build reads the
   * published world there, and the cache key is its content hash. Unset = the JSON in `dataDir`.
   */
  contentDb?: string;
  /** The bundled worker; default `dist/nav-data-worker.mjs` beside the engine's build. */
  workerPath?: string;
  /**
   * SYS-platform-beta/nav-data-server-alignment-words: the client text set this world's players get (originals/worldClientSet.ts).
   * The worker installs it before the build, whose loop lines word an alignment door with its reputation words, and its hash
   * is part of the cache key. Unset or null = no set (the door's line falls back to the stat wording).
   */
  originals?: () => ClientOriginals | null;
  /** How long a request waits for the build before a 503. */
  waitMs?: number;
  /** Each attempt's result; `cached`: the files came from the saved build, not the worker. */
  onBuilt?: (summary: { files: number; bytes: number; cached: boolean } | { error: string }) => void;
  /** SYS-platform-beta/map-data-cache: where the built files are saved (beside players.db); unset = no cache. */
  cachePath?: string;
  /** More of the cache key; null = none. (The published world's hash is added by `contentDb` itself.) */
  keyExtra?: () => string | null;
  /** What the cache did, for the log. */
  onCache?: (e: { kind: "hit" | "saved" } | { kind: "miss"; why: CacheMiss; error?: string } | { kind: "save-failed"; error: string }) => void;
  /**
   * The world's room count now (SYS-platform-beta/map-build-heap-scales-with-world): the worker's heap cap follows it
   * (mapBuildHeap.ts). Unset = counted in `contentDb`; with neither, the cap of an empty world.
   */
  rooms?: () => number;
  /** The worker's old-generation heap cap in MB, whatever the world (tests); default: from `rooms`. */
  heapMb?: number;
  /** The first wait before a failed build is tried again (doubles each time, up to RETRY_MAX_MS). Default 60 s. */
  retryMs?: number;
  /**
   * A build's progress, `done` of `total` over the whole build, at most once a second (SYS-platform-beta/update-progress-not-clock:
   * the ready gate opens anyway only when it stops moving). A cache hit reports none.
   */
  onProgress?: (p: { step: BuildProgressStep; done: number; total: number }) => void;
  /** Each `refresh()` that built or failed (a refresh whose key had not changed reports nothing). */
  onRefreshed?: (summary: { files: number; bytes: number; cached: boolean; ms: number } | { error: string }) => void;
}

export class ClientGameData {
  private built: Built | null = null;
  private pending: Promise<Built> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private retryStopped = false;
  private nextRetryMs: number;
  /** The key the served files were built for (null: no cache, or not built yet). */
  private builtKey: string | null = null;
  private refreshing: Promise<void> | null = null;
  private refreshAgain = false;
  private stopped = false;
  /** The worker now running, and when it can be ended (`stop()`). */
  private running: { worker: Worker; loaded: Promise<void> } | null = null;

  constructor(private readonly opts: ClientGameDataOptions) {
    this.nextRetryMs = opts.retryMs ?? 60_000;
  }

  /**
   * Starts the build if it hasn't started; resolves when it is done (never rejects). With `cachePath`, a saved build whose key
   * matches is used instead of the worker (SYS-platform-beta/map-data-cache), and a fresh build is saved there. A failed
   * build is tried again after `retryMs`, doubling up to RETRY_MAX_MS (SYS-platform-beta/map-data-ready-gate: keep retrying);
   * `onBuilt` is called for each attempt's result.
   */
  start(): Promise<Built> {
    if (this.pending) return this.pending;
    this.pending = this.produce({ progress: true }).then((b) => {
      this.built = b; // a good build is final: only a failed one is tried again (or replaced by a refresh)
      this.opts.onBuilt?.("error" in b ? b : { files: b.files?.size ?? 0, bytes: bytesOf(b), cached: b.cached === true });
      if ("error" in b) this.retryLater();
      return b;
    });
    return this.pending;
  }

  /**
   * SYS-platform-beta/editor-json-readers-from-store: builds the files again from the published world after a publish (the
   * caller checks the publish changed a kind in NAV_DATA_KINDS). Off the game loop: the worker builds while the old files
   * keep serving, and the new ones replace them in one step. A refresh asked while one runs runs once more after it. A
   * failed refresh keeps the old files (logged by the caller); the next publish or boot tries again.
   */
  refresh(): Promise<void> {
    if (this.refreshing) {
      this.refreshAgain = true;
      return this.refreshing;
    }
    this.refreshing = (async () => {
      await this.start(); // the first build (or the cache) first
      do {
        this.refreshAgain = false;
        const t0 = performance.now();
        const key = await this.cacheKey(this.workerPath());
        if (key !== null && key === this.builtKey && this.ready) continue; // the build reads nothing that changed
        const b = await this.produce({ progress: false, key });
        if ("error" in b) {
          this.opts.onRefreshed?.(b);
          continue;
        }
        this.built = b;
        this.pending = Promise.resolve(b); // start() (the offline runner's map text) now gives the new files
        this.opts.onRefreshed?.({ files: b.files?.size ?? 0, bytes: bytesOf(b), cached: b.cached === true, ms: Math.round(performance.now() - t0) });
      } while (this.refreshAgain);
    })().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private workerPath(): string {
    return this.opts.workerPath ?? DEFAULT_NAV_DATA_WORKER;
  }

  /** The files for the current key: the saved build on a hit, else one worker run (saved when it worked). */
  private async produce(o: { progress: boolean; key?: string | null }): Promise<Built> {
    const path = this.workerPath();
    // SYS-platform-beta/bots-worker-bundle-stale: from source, the default bundle is rebuilt first.
    if (!this.opts.workerPath && FROM_SOURCE) await freshBundles();
    const key = o.key !== undefined ? o.key : await this.cacheKey(path);
    if (key !== null) {
      const hit = await readKeyedMapDataCache(this.opts.cachePath!, key);
      if ("files" in hit) {
        this.opts.onCache?.({ kind: "hit" });
        this.builtKey = key;
        return { files: hit.files, cached: true };
      }
      this.opts.onCache?.({ kind: "miss", why: hit.miss });
    }
    const b = await this.build(path, o.progress);
    if (key !== null && "files" in b && b.files) {
      this.builtKey = key;
      try {
        await writeKeyedMapDataCache(this.opts.cachePath!, key, b.files);
        this.opts.onCache?.({ kind: "saved" });
      } catch (err) {
        this.opts.onCache?.({ kind: "save-failed", error: String(err instanceof Error ? err.message : err) });
      }
    }
    return b;
  }

  /** True once a build (or the cache) has given the files. */
  /**
   * SYS-platform-beta/client-map-refetch-after-publish (owner s617: refetch quietly): each served file's ETag by name, {} while
   * none is built. Signed-in pages get them in `serverOptions` and fetch again a file whose tag differs from the copy they hold.
   */
  tags(): Record<string, string> {
    const b = this.built;
    if (!b || "error" in b || !b.files) return {};
    if (this.tagsOf !== b) {
      this.tagsOf = b;
      this.tagsMemo = Object.fromEntries([...b.files].filter(([name]) => served(name)).map(([name, f]) => [name, f.etag]));
    }
    return this.tagsMemo;
  }
  private tagsOf: Built | null = null;
  private tagsMemo: Record<string, string> = {};

  get ready(): boolean {
    return !!this.built && !("error" in this.built);
  }

  /** Stops the retries (tests; a process that is exiting). */
  stopRetrying(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.retryStopped = true;
  }

  /**
   * SYS-platform-beta/stop-during-map-data-build-aborts: ends the build before the process exits; a build cut off here never
   * settles, so nothing starts from its result. The worker posts its first progress once the world is read (automation
   * nav/navData.ts), which is what `endWorker` waits for.
   */
  async stop(): Promise<void> {
    this.stopped = true;
    this.stopRetrying();
    const run = this.running;
    if (run) await endWorker(run.worker, run.loaded);
  }

  private retryLater(): void {
    if (this.retryStopped || this.retryTimer) return;
    const ms = this.nextRetryMs;
    this.nextRetryMs = Math.min(ms * 2, RETRY_MAX_MS);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.pending = null; // the next start() builds again
      void this.start();
    }, ms);
    this.retryTimer.unref();
  }

  /** The cache key, or null for no cache (no `cachePath`, or the folder or bundle can't be read: the build reports it). */
  private async cacheKey(workerPath: string): Promise<string | null> {
    if (!this.opts.cachePath) return null;
    try {
      const extra = this.opts.keyExtra?.() ?? null;
      const set = this.opts.originals?.() ?? null;
      const parts = [...(extra === null ? [] : [extra]), ...(set ? [`originals ${set.hash}`] : [])];
      if (this.opts.contentDb) {
        // The published world, not the folder's bytes: its content hash covers every record the build reads.
        const id = storeIdentity(this.opts.contentDb);
        return await mapDataKey({ dataDir: null, workerPath, extra: [`content.db ${id.hash ?? `revision ${id.revision}`}`, ...parts] });
      }
      return await mapDataKey({ dataDir: this.opts.dataDir, workerPath, extra: parts });
    } catch (err) {
      this.opts.onCache?.({ kind: "miss", why: "unreadable", error: String(err instanceof Error ? err.message : err) });
      return null;
    }
  }

  /** The world's room count for the heap cap: the caller's, else the published world's; 0 (the least cap) when neither says. */
  private roomCount(): number {
    try {
      return this.opts.rooms?.() ?? (this.opts.contentDb ? storeRoomCount(this.opts.contentDb) : 0);
    } catch {
      return 0; // a store that can't be read: the build itself reports it
    }
  }

  /** One run of the worker. */
  private build(path: string, progress = true): Promise<Built> {
    return new Promise<Built>((resolve) => {
      if (this.stopped) return; // never settles, as `stop()` says
      if (!existsSync(path)) return resolve({ error: `${path} not built (pnpm build)` });
      const heapMb = this.opts.heapMb ?? mapBuildHeap(this.roomCount()).capMb;
      const worker = new Worker(path, {
        workerData: { dataDir: this.opts.dataDir, ...(this.opts.contentDb ? { contentDb: this.opts.contentDb } : {}), ...originalsData(this.opts.originals?.() ?? null) },
        name: "clientdata",
        resourceLimits: { maxOldGenerationSizeMb: heapMb },
      });
      trackWorker("clientdata", worker); // vps-engine-cpu-episodes
      const run = { worker, loaded: workerLoaded(worker) };
      this.running = run;
      let done = false;
      const finish = (b: Built) => {
        if (done || this.stopped) return;
        done = true;
        resolve(b);
        void worker.terminate();
      };
      worker.on("message", (msg: GameDataMessage) => {
        if (msg.op === "progress") {
          if (!done && progress) this.opts.onProgress?.({ step: msg.step, done: msg.done, total: msg.total });
          return;
        }
        finish(msg.op === "built"
          ? { files: msg.files ? new Map(Object.entries(msg.files).map(([k, f]) => [k, { body: Buffer.from(f.body), gzip: Buffer.from(f.gzip), etag: f.etag }])) : null }
          : { error: msg.error });
      });
      worker.once("error", (err: Error & { code?: string }) => finish({
        error: err.code === "ERR_WORKER_OUT_OF_MEMORY"
          ? `the map build ran out of its ${heapMb} MB heap (${err.message})`
          : err.message,
      }));
      worker.once("exit", (code) => {
        if (this.running === run) this.running = null;
        finish({ error: `worker exited (${code}) before building` });
      });
    });
  }

  /** True when `url` is one of the served files (the caller hands the request over). */
  static handles(url: string): boolean {
    const p = url.split("?")[0];
    if (p.startsWith(PLATES_PREFIX)) return true; // every plates URL is answered here (a bad one is 404, not a fall-through)
    return p.startsWith(PATH_PREFIX) && served(p.slice(PATH_PREFIX.length));
  }

  /** One plate file: a plain name in the plates folder, found on disk now (never built or cached). */
  private async servePlate(req: IncomingMessage, res: ServerResponse, file: string, extra: Record<string, string>): Promise<void> {
    const notFound = () => {
      res.writeHead(404, { ...extra, "Content-Type": "text/plain", "Cache-Control": "no-store" });
      res.end("Not Found");
    };
    // No '%', '/', '..' or anything but the name pattern: nothing decoded, nothing outside the folder.
    if (!PLATE_NAME.test(file) || file.includes("..")) return notFound();
    const dirs = this.opts.platesDir
      ? [this.opts.platesDir]
      : [join(this.opts.dataDir, "plates"), WEB_CLIENT_PUBLIC, WEB_CLIENT_DIST];
    for (const dir of dirs) {
      const full = resolve(dir, file);
      if (dirname(full) !== resolve(dir)) continue;
      let body: Buffer;
      try { body = await readFile(full); } catch { continue; }
      const ext = file.slice(file.lastIndexOf("."));
      res.writeHead(200, {
        ...extra, "Content-Type": PLATE_TYPES[ext], "Content-Length": body.length, "Cache-Control": "no-cache",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(req.method === "HEAD" ? undefined : body);
      return;
    }
    if (file === "plates.json") {
      const empty = Buffer.from('{"areas":{}}');
      res.writeHead(200, { ...extra, "Content-Type": "application/json", "Content-Length": empty.length, "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff" });
      res.end(req.method === "HEAD" ? undefined : empty);
      return;
    }
    notFound();
  }

  /**
   * Answers a GET/HEAD for one of the files; any other method is 405. `at` (editor-sandbox-play-map-data): the file's path as
   * `/data/<name>` when the request's own URL is elsewhere (a sandbox's `<mount>/play/data/<key>/<name>`), and headers every
   * answer carries (the play area's CSP and CORS).
   */
  async serve(req: IncomingMessage, res: ServerResponse, at?: { path: string; headers?: Record<string, string> }): Promise<void> {
    const extra = at?.headers ?? {};
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { ...extra, Allow: "GET, HEAD", "Content-Type": "text/plain", "Cache-Control": "no-store" });
      res.end("Method Not Allowed");
      return;
    }
    const path = (at?.path ?? req.url ?? "").split("?")[0];
    const name = path.slice(PATH_PREFIX.length);
    if (path.startsWith(PLATES_PREFIX)) return this.servePlate(req, res, name.slice("plates/".length), extra);
    const built = this.built ?? await Promise.race([this.start(), wait(this.opts.waitMs ?? 60_000)]);
    if (!built || "error" in built) {
      res.writeHead(503, { ...extra, "Content-Type": "text/plain", "Cache-Control": "no-store", "Retry-After": "5" });
      res.end("The game's map data is not ready.");
      return;
    }
    const built0 = served(name) ? built.files?.get(name) : undefined;
    const file = built0 && name === "nav.json" && (this.opts.loopDrops?.() ?? sysopOptions.LOOPDROPS) === LOOPDROPS_OFF ? withheld(built0) : built0;
    if (!file) {
      res.writeHead(404, { ...extra, "Content-Type": "text/plain", "Cache-Control": "no-store" });
      res.end("Not Found");
      return;
    }
    // no-cache: the browser keeps its copy but asks each start; the data changes with the folder or a publish.
    const headers: Record<string, string | number> = {
      ...extra, "Content-Type": "application/json", "Cache-Control": "no-cache", ETag: file.etag, Vary: "Accept-Encoding",
      "X-Content-Type-Options": "nosniff",
    };
    if (etagMatches(req.headers["if-none-match"], file.etag)) {
      res.writeHead(304, headers);
      res.end();
      return;
    }
    const gzip = /\bgzip\b/.test(String(req.headers["accept-encoding"] ?? ""));
    const bytes = gzip ? file.gzip : file.body;
    if (gzip) headers["Content-Encoding"] = "gzip";
    headers["Content-Length"] = bytes.length;
    res.writeHead(200, headers);
    res.end(req.method === "HEAD" ? undefined : bytes);
  }
}

/** Each built nav.json's LOOPDROPS OFF copy (`navWithoutGateDrops`), made once; the built file itself when it has none. */
const withheldOf = new WeakMap<GameDataFile, GameDataFile>();
function withheld(file: GameDataFile): GameDataFile {
  let out = withheldOf.get(file);
  if (!out) {
    const nav = navWithoutGateDrops(JSON.parse(Buffer.from(file.body).toString("utf8")));
    if (nav === null) out = file;
    else {
      const body = Buffer.from(JSON.stringify(nav));
      out = { body, gzip: gzipSync(body), etag: `"${createHash("sha256").update(body).digest("base64url").slice(0, 27)}"` };
    }
    withheldOf.set(file, out);
  }
  return out;
}

function bytesOf(b: { files: Map<string, GameDataFile> | null }): number {
  return [...(b.files?.values() ?? [])].reduce((n, f) => n + f.body.length, 0);
}

function wait(ms: number): Promise<null> {
  return delay(ms, null, { ref: false });
}

function etagMatches(header: string | string[] | undefined, etag: string): boolean {
  if (!header) return false;
  const v = Array.isArray(header) ? header.join(",") : header;
  return v.trim() === "*" || v.split(",").some((t) => t.trim().replace(/^W\//, "") === etag);
}
