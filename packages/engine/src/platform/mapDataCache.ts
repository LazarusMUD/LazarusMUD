/**
 * SYS-platform-beta/map-data-cache (owner s594): the web page's built map and travel files (`rooms-layout.json`, `nav.json`,
 * built by the game-data worker in about 13 s locally, about 40 s on the VPS) are saved beside players.db, so a reboot serves
 * them at once instead of building them again.
 *
 * One file, `map-data.cache`, written to a temp name and renamed into place (a crash mid-write leaves the old file or none,
 * never half of one). Its key is a hash of what the build reads and of the code that builds it:
 *   - every top-level `*.json` in the data folder (the files `buildNavData` reads by name, and any added later),
 *   - the game-data worker bundle (`nav-data-worker.mjs`), so a release that changes the nav code rebuilds,
 *   - `extra` parts from the caller (ClientGameDataOptions.keyExtra).
 * SYS-platform-beta/editor-json-readers-from-store: when the server runs from content.db, the build reads the published world,
 * so the key takes the store's content hash (an `extra` part, ClientGameData) in place of the data folder's files
 * (`dataDir: null`): every file the build reads is a kind the store carries, world.json too.
 * On load the key is checked and the payload's SHA-256 too; any mismatch, a short or garbled file, or a read error is a miss
 * and the build runs. Derived data: never in a backup (backups copy players.db and content.db through SQLite alone), and
 * deleting the file is always safe (the next start rebuilds it).
 *
 * Keyed files (SYS-platform-beta/update-prebuild-map-data, owner pick s600): the file actually used is
 * `map-data.<key16>.cache` beside the configured `map-data.cache`, and the newest KEEP_KEYED are kept. An update can then
 * build the NEW release's file while the old engine still runs, and the old engine's own save (its key) cannot overwrite
 * it. A plain `map-data.cache` (v0.1.28) is still read when its key matches, and never written or removed (a rollback to
 * v0.1.28 finds it).
 *
 * Host plumbing, no game effect (ADR-0021).
 */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

export const MAP_DATA_CACHE_FILE = "map-data.cache";
const MAGIC = "MMUDMAPDATA1\n";
/** Bumped when the file layout or what the key covers changes: an older file is then a miss. */
const KEY_VERSION = "map-data-key-1";

export interface CachedFile {
  body: Uint8Array;
  gzip: Uint8Array;
  etag: string;
}

interface Header {
  key: string;
  /** SHA-256 of every byte after the header line. */
  sha256: string;
  files: { name: string; etag: string; body: [number, number]; gzip: [number, number] }[];
}

/** Why a load did not give the files (the caller logs it). */
export type CacheMiss = "absent" | "stale" | "corrupt" | "unreadable";

async function hashFile(file: string): Promise<string> {
  const h = createHash("sha256");
  for await (const chunk of createReadStream(file)) h.update(chunk as Buffer);
  return h.digest("hex");
}

/**
 * The cache key: the data folder's top-level JSON (names and contents, in name order; none for `dataDir: null`), the worker
 * bundle, and `extra`. Rejects when the folder or the bundle can't be read (the caller then builds without the cache).
 */
export async function mapDataKey(o: { dataDir: string | null; workerPath: string; extra?: readonly string[] }): Promise<string> {
  const h = createHash("sha256");
  h.update(`${KEY_VERSION}\0`);
  const names = o.dataDir === null ? [] : (await readdir(o.dataDir, { withFileTypes: true }))
    .filter((d) => d.isFile() && d.name.endsWith(".json"))
    .map((d) => d.name)
    .sort();
  for (const name of names) h.update(`data\0${name}\0${await hashFile(path.join(o.dataDir!, name))}\0`);
  h.update(`worker\0${await hashFile(o.workerPath)}\0`);
  for (const part of o.extra ?? []) h.update(`extra\0${part}\0`);
  return h.digest("hex");
}

/** Reads the cache at `file`; the files when its key is `key` and its bytes check out, else why not. Never rejects. */
export async function readMapDataCache(file: string, key: string): Promise<{ files: Map<string, CachedFile> } | { miss: CacheMiss }> {
  let buf: Buffer;
  try {
    buf = await readFile(file);
  } catch (err) {
    return { miss: (err as NodeJS.ErrnoException).code === "ENOENT" ? "absent" : "unreadable" };
  }
  try {
    if (buf.subarray(0, MAGIC.length).toString("latin1") !== MAGIC) return { miss: "corrupt" };
    const nl = buf.indexOf(0x0a, MAGIC.length);
    if (nl < 0) return { miss: "corrupt" };
    const header = JSON.parse(buf.subarray(MAGIC.length, nl).toString("utf8")) as Header;
    if (header.key !== key) return { miss: "stale" };
    const payload = buf.subarray(nl + 1);
    if (createHash("sha256").update(payload).digest("hex") !== header.sha256) return { miss: "corrupt" };
    const files = new Map<string, CachedFile>();
    const slice = ([off, len]: [number, number]): Buffer => {
      if (!(off >= 0 && len >= 0 && off + len <= payload.length)) throw new Error("range");
      return Buffer.from(payload.subarray(off, off + len)); // a copy: the whole read buffer is not kept alive by one file
    };
    for (const f of header.files) files.set(f.name, { body: slice(f.body), gzip: slice(f.gzip), etag: f.etag });
    return { files };
  } catch {
    return { miss: "corrupt" };
  }
}

/** Writes the cache: to `<file>.<pid>.tmp`, then renamed over `file`. Rejects on a write error (the temp file is removed). */
export async function writeMapDataCache(file: string, key: string, files: ReadonlyMap<string, CachedFile>): Promise<void> {
  const parts: Uint8Array[] = [];
  const entries: Header["files"] = [];
  let off = 0;
  const put = (b: Uint8Array): [number, number] => {
    parts.push(b);
    off += b.length;
    return [off - b.length, b.length];
  };
  for (const [name, f] of files) entries.push({ name, etag: f.etag, body: put(f.body), gzip: put(f.gzip) });
  const payload = Buffer.concat(parts);
  const header: Header = { key, sha256: createHash("sha256").update(payload).digest("hex"), files: entries };
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    await writeFile(tmp, Buffer.concat([Buffer.from(MAGIC, "latin1"), Buffer.from(`${JSON.stringify(header)}\n`, "utf8"), payload]));
    await rename(tmp, file);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
}

/** Keyed cache files kept beside each other: the running release's and one more (the staged next, or the one before). */
export const KEEP_KEYED = 2;

/** `<dir>/map-data.cache` + key → `<dir>/map-data.<first 16 hex of key>.cache`. */
export function keyedCachePath(base: string, key: string): string {
  const ext = path.extname(base);
  return path.join(path.dirname(base), `${path.basename(base, ext)}.${key.slice(0, 16)}${ext}`);
}

/** The keyed file for `key`, else a plain `base` with that key (written by v0.1.28). Never rejects. */
export async function readKeyedMapDataCache(base: string, key: string): Promise<{ files: Map<string, CachedFile> } | { miss: CacheMiss }> {
  const keyed = await readMapDataCache(keyedCachePath(base, key), key);
  if ("files" in keyed || keyed.miss !== "absent") return keyed;
  const plain = await readMapDataCache(base, key);
  return "files" in plain ? plain : keyed;
}

/** Writes the keyed file for `key`, then removes older keyed files past KEEP_KEYED (newest by mtime kept). */
export async function writeKeyedMapDataCache(base: string, key: string, files: ReadonlyMap<string, CachedFile>): Promise<void> {
  const mine = keyedCachePath(base, key);
  await writeMapDataCache(mine, key, files);
  const dir = path.dirname(base);
  const ext = path.extname(base);
  const stem = `${path.basename(base, ext)}.`;
  const isKeyed = (name: string): boolean => {
    if (!name.startsWith(stem) || !name.endsWith(ext)) return false;
    const mid = name.slice(stem.length, name.length - ext.length);
    return mid.length === 16 && /^[0-9a-f]+$/.test(mid);
  };
  const found: { file: string; at: number }[] = [];
  for (const name of await readdir(dir)) {
    if (!isKeyed(name)) continue;
    const file = path.join(dir, name);
    try {
      found.push({ file, at: file === mine ? Infinity : (await stat(file)).mtimeMs });
    } catch {
      // gone meanwhile
    }
  }
  found.sort((a, b) => b.at - a.at);
  for (const old of found.slice(KEEP_KEYED)) await rm(old.file, { force: true });
}
