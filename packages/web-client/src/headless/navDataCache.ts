import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { navDataFromDir } from "@lazarus/automation/headless/navDataFs";
import { originalsHash } from "@lazarus/automation/model/originals";

/** The built map and travel catalogue as the JSON text the game server and `vite dev` send. */
export interface NavDataJson {
  layout: string;
  nav: string;
  /** The rooms that hurt, for the bots' runner (automation nav/roomHurts.ts): never sent to a page. Absent: no such rooms known. */
  hurts?: string;
}

const here = path.dirname(fileURLToPath(import.meta.url));
const ENTRY = path.join(here, "../../../automation/src/headless/navDataFs.ts");
/** The one cache folder (git-ignored): `vite dev` and every node-side reader (`navCatalogueText`) share it. */
export const NAV_CACHE_DIR = path.join(here, "../../node_modules/.cache/nav-data");
const IMPORT_RE = /(?:from|import)\s*\(?\s*["'](\.[^"']+)["']/g;

/** `entry` plus every relative module it imports, transitively, as sorted absolute paths (`.js` specifiers map to `.ts`). */
export function nodeSourceClosure(entry: string): string[] {
  const seen = new Set<string>();
  const walk = (file: string) => {
    if (seen.has(file) || !fs.existsSync(file)) return;
    seen.add(file);
    for (const m of fs.readFileSync(file, "utf8").matchAll(IMPORT_RE)) {
      const spec = path.resolve(path.dirname(file), m[1]);
      walk(spec.replace(/\.js$/, ".ts"));
    }
  };
  walk(entry);
  return [...seen].sort();
}

/**
 * The cache key: a hash of every input the layout reads. That is the code (every module `navDataFs.ts` reaches), each
 * `*.json` in the data folder (name and bytes), and the data folder's path-independent options (none
 * today; `extra` carries any that appear). `navDataJsonCached` adds the installed client text set (`navOriginalsKey`).
 */
export function navDataKey(dataDir: string, extra = "", entry = ENTRY): string {
  const h = crypto.createHash("sha256");
  const add = (label: string, bytes: Buffer | string) => h.update(`${label}\0${bytes.length}\0`).update(bytes).update("\0");
  add("extra", extra);
  for (const f of nodeSourceClosure(entry)) add(`code:${path.relative(here, f)}`, fs.readFileSync(f));
  const files = (dir: string, re: RegExp) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => re.test(n)).sort() : []);
  for (const n of files(dataDir, /\.json$/)) add(`data:${n}`, fs.readFileSync(path.join(dataDir, n)));
  return h.digest("hex");
}

/**
 * The client text set the build reads, as a key part: the loop lines word an alignment door with the set's reputation words
 * (families.ts doorWords; without a set they fall back to the stat line), so a build in a process holding the set and one without it
 * differ (SYS-platform-beta/test-restructure, nav-cache originals). Each variant is its own cache entry.
 */
export function navOriginalsKey(): string {
  return `originals ${originalsHash() ?? "none"}`;
}

/** The most entries the cache keeps (one per originals variant in use; older code's are pruned by age). */
// cap: engineering nav cache entries kept (one per originals variant, with room for a stale one)
export const NAV_CACHE_KEEP = 4;

/** `navDataFromDir` as JSON text, with no cache. null when the data folder holds no `rooms.json`. */
export function navDataJsonFresh(dataDir: string, log?: (line: string) => void): NavDataJson | null {
  const data = navDataFromDir(dataDir, log);
  return data ? { layout: JSON.stringify(data.layout), nav: JSON.stringify(data.nav), hurts: JSON.stringify(data.hurts) } : null;
}

/**
 * `navDataJsonFresh` behind a cache in `cacheDir` (git-ignored). A hit returns the bytes a fresh build gives; any changed
 * input (see `navDataKey`) is a miss that rebuilds and replaces the entry. An unreadable or half-written entry is a miss.
 * `build` is the fresh build (a test passes a cheap one to check the cache itself).
 */
export function navDataJsonCached(
  dataDir: string,
  cacheDir: string,
  log?: (line: string) => void,
  build: (dataDir: string, log?: (line: string) => void) => NavDataJson | null = navDataJsonFresh,
): NavDataJson | null {
  if (!fs.existsSync(path.join(dataDir, "rooms.json"))) return null;
  const key = navDataKey(dataDir, navOriginalsKey());
  const file = path.join(cacheDir, `${key}.json`);
  try {
    const hit = JSON.parse(fs.readFileSync(file, "utf8")) as NavDataJson;
    if (typeof hit.layout === "string" && typeof hit.nav === "string") return hit;
  } catch { /* miss */ }
  const built = build(dataDir, log);
  if (!built) return null;
  try {
    fs.mkdirSync(cacheDir, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(built));
    fs.renameSync(tmp, file);
    const entries = fs.readdirSync(cacheDir).filter((n) => n.endsWith(".json"))
      .map((n) => ({ n, t: fs.statSync(path.join(cacheDir, n)).mtimeMs })).sort((a, b) => b.t - a.t);
    for (const old of entries.slice(NAV_CACHE_KEEP)) fs.rmSync(path.join(cacheDir, old.n), { force: true });
  } catch { /* a read-only checkout still works, uncached */ }
  return built;
}

/**
 * The travel catalogue (`nav.json` text) for node-side readers (the engine's navLoopWalk and offlineRunner tests, the soak):
 * built from `dataDir` and the layout code as they are now, behind the key-checked cache, so never a stale copy of an old
 * build (SYS-platform-beta/nav-cache-build-fails-loud). null when the data folder holds no `rooms.json`.
 */
export function navCatalogueText(dataDir: string, log?: (line: string) => void): string | null {
  return navDataJsonCached(dataDir, NAV_CACHE_DIR, log)?.nav ?? null;
}

/**
 * The built world as objects, read through the shared cache (the vitest globalSetup fills it once before the workers): what a
 * whole-world test reads instead of building the world itself (~25 s of CPU each, doubled under the full verify's load;
 * SYS-platform-beta/test-restructure step 8). The key covers the layout code, so it is never older than the code under test.
 */
export function navDataCachedWorld(dataDir: string): ReturnType<typeof navDataFromDir> {
  const text = navDataJsonCached(dataDir, NAV_CACHE_DIR);
  return text ? { layout: JSON.parse(text.layout), nav: JSON.parse(text.nav), hurts: text.hurts ? JSON.parse(text.hurts) : { spells: [] } } : null;
}
