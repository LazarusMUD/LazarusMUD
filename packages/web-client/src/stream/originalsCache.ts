/**
 * SYS-platform-beta/client-matchers-from-server: the world's client text set (`originals`) kept between visits, so a sign-in
 * that already holds it sends its hash and the server leaves the body out. Storage is injected (the tab's localStorage, the
 * headless runner's memory store, a test's stub); a storage that throws or holds junk is treated as empty.
 */
import { originalsHash, setOriginals } from "@lazarus/automation/model/originals";
import type { OriginalsCommandWords } from "@lazarus/protocol/messages";

export const ORIGINALS_CACHE_KEY = "lazarus.originals";

/** The page's localStorage, or null where there is none or reading it throws (a blocked-storage browser: SecurityError). */
export function pageStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

interface Cached { hash: string; strings: Record<string, string>; commandWords: OriginalsCommandWords[] }

const isWords = (v: unknown): v is OriginalsCommandWords[] =>
  Array.isArray(v) && v.every((e) => typeof e?.code === "number" && Array.isArray(e.spellings) && e.spellings.every((s: unknown) => typeof s === "string"));

function read(storage: Storage | null): Cached | null {
  try {
    const raw = storage?.getItem(ORIGINALS_CACHE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<Cached>;
    if (typeof v.hash !== "string" || !v.strings || typeof v.strings !== "object") return null;
    for (const s of Object.values(v.strings)) if (typeof s !== "string") return null;
    const words = v.commandWords ?? [];
    if (!isWords(words)) return null;
    return { hash: v.hash, strings: v.strings, commandWords: words };
  } catch {
    return null;
  }
}

/** Install the cached set when none is installed yet (start-up). */
export function applyCachedOriginals(storage: Storage | null): void {
  if (originalsHash() !== null) return;
  const c = read(storage);
  if (c) setOriginals(c.hash, c.strings, c.commandWords);
}

/**
 * The server's `originals` frame: a body is installed and cached; a hash alone confirms the installed set. A hash alone
 * that names a set this client does not hold (the cache was cleared under it) is reported, so the caller can ask again.
 */
export function receiveOriginals(
  storage: Storage | null,
  hash: string,
  strings: Record<string, string> | undefined,
  commandWords: OriginalsCommandWords[] = [],
): "installed" | "kept" | "missing" {
  if (strings) {
    setOriginals(hash, strings, commandWords);
    try {
      storage?.setItem(ORIGINALS_CACHE_KEY, JSON.stringify({ hash, strings, commandWords }));
    } catch {
      // A full or blocked storage only costs the next sign-in the body.
    }
    return "installed";
  }
  if (originalsHash() === hash) return "kept";
  const c = read(storage);
  if (c?.hash === hash) {
    setOriginals(c.hash, c.strings, c.commandWords);
    return "kept";
  }
  return "missing";
}

/** The hash to send on `auth`/`resume`: the installed set's, else the cached one's; undefined when none. */
export function heldOriginalsHash(storage: Storage | null): string | undefined {
  return originalsHash() ?? read(storage)?.hash ?? undefined;
}
