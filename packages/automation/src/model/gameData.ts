/**
 * The map and travel files the game server builds from the sysop's own data folder (SYS-platform-beta/client-runtime-data,
 * engine `platform/clientGameData.ts`), fetched once at start: `/data/rooms-layout.json` and `/data/nav.json`. The page
 * itself holds no game content. In `vite dev` the dev server answers the same paths (vite.config.ts).
 *
 * A 404 means the server has no game data: the fallback at once (an empty map, as before). A server still building the
 * files (503), restarting behind the proxy (502/504) or unreachable is retried, the waits growing to the last one and then
 * held there, until it answers (`SYS-platform-beta/travel-search-latency`): giving up after the schedule left the page with
 * an empty map and a Travel list that said "Nothing matches" for the rest of the session, though the data came soon after.
 */

export const GAME_DATA_RETRY_MS = [2_000, 4_000, 8_000, 15_000, 30_000];

/**
 * SYS-platform-beta/play-page-opaque-origin-fetches: a page with no server map files to ask (the editor sandbox's play page:
 * nothing under its play address serves them, and from its opaque origin a fetch elsewhere is a CORS refusal that the retry
 * loop would repeat for good) takes every fallback at once.
 */
let noServerData = false;
export function noGameData(): void {
  noServerData = true;
}

/**
 * SYS-platform-beta/editor-sandbox-play-map-fetch: the editor sandbox's play page reads its map files from its own folder
 * (`<mount>/play/data/<key>/`, the play meta's `data`, resolved against the page by the caller: this package has no page),
 * built from the draft; every other page reads `/data/`. Set once at load, before the first fetch.
 */
let dataBase: string | null = null;
export function gameDataAt(base: string): void {
  dataBase = base.endsWith("/") ? base : `${base}/`;
}
const DATA_DIR = "/data/";
/** Where a `/data/...` path is fetched from: the play folder when one is set, else the path as it is. */
export function gameDataUrl(path: string): string {
  return dataBase && path.startsWith(DATA_DIR) ? dataBase + path.slice(DATA_DIR.length) : path;
}

export async function fetchGameData<T>(
  path: string,
  fallback: T,
  opts: { retryMs?: readonly number[]; sleep?: (ms: number) => Promise<void> } = {},
): Promise<T> {
  const retry = opts.retryMs ?? GAME_DATA_RETRY_MS;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  if (noServerData) return fallback;
  for (let attempt = 0; ; attempt++) {
    let transient: boolean;
    try {
      const resp = await fetch(gameDataUrl(path));
      if (resp.ok) {
        const body = (await resp.json()) as T;
        held.set(path, tagOf(resp.headers?.get("ETag") ?? null));
        checkTags();
        return body;
      }
      transient = resp.status === 502 || resp.status === 503 || resp.status === 504;
    } catch {
      transient = true; // offline, or the connection dropped mid-body
    }
    if (!transient || retry.length === 0) return fallback;
    await sleep(retry[Math.min(attempt, retry.length - 1)]);
  }
}

/**
 * `fetchGameData` shared by every reader of one file within a data version (SYS-platform-beta/nav-search-first-key-residual:
 * nav.json was fetched 3x per load, by the Travel catalogue, the area names and the buff tables). The readers share the
 * parsed body: treat it as read-only. A new `gameDataVersion` fetches again.
 */
export function loadGameData<T>(path: string, fallback: T): Promise<T> {
  const had = shared.get(path);
  // Each reader keeps its own fallback: the shared fetch answers null without the data.
  let body = had && had.version === version ? had.body : null;
  if (!body) shared.set(path, { version, body: (body = fetchGameData<unknown>(path, null)) });
  return body.then((b) => (b === null ? fallback : (b as T)));
}
const shared = new Map<string, { version: number; body: Promise<unknown> }>();

/**
 * SYS-platform-beta/client-map-refetch-after-publish (owner s617: refetch quietly, no notice). A live publish rebuilds the
 * map files; the engine sends their ETags in `serverOptions.dataTags` (`noteDataTags`). A file whose tag differs from the
 * copy this page fetched bumps `gameDataVersion`, and each reader (map graph, Travel catalogue, area names, buff tables)
 * loads it again. A copy fetched without an ETag (the dev server, a fallback) is never judged stale.
 */
const held = new Map<string, string | null>();
let serverTags: Record<string, string> = {};
let version = 0;
const listeners = new Set<() => void>();

const tagOf = (t: string | null): string | null => (t === null ? null : t.trim().replace(/^W\//, "").replace(/^"|"$/g, ""));

function checkTags(): void {
  let stale = false;
  for (const [path, tag] of held) {
    const now = serverTags[path.replace(/^\/data\//, "")];
    if (tag !== null && typeof now === "string" && tagOf(now) !== tag) {
      held.delete(path);
      stale = true;
    }
  }
  if (!stale) return;
  version++;
  for (const l of listeners) l();
}

/** The engine's `serverOptions.dataTags` (file name -> ETag); anything else is ignored (an older engine sends none). */
export function noteDataTags(tags: unknown): void {
  if (typeof tags !== "object" || tags === null) return;
  serverTags = Object.fromEntries(Object.entries(tags).filter((e): e is [string, string] => typeof e[1] === "string"));
  checkTags();
}

/** Bumped each time a held map file went stale; readers key their cached load on it. */
export const gameDataVersion = (): number => version;

export function onGameDataChange(l: () => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

/** Tests: forget the held tags and the version. */
export function resetGameDataTags(): void {
  dataBase = null;
  noServerData = false;
  held.clear();
  shared.clear();
  serverTags = {};
  version = 0;
  listeners.clear();
}
