/**
 * SYS-platform-beta/client-matchers-from-server (ADR-0040 rule 4; mmud/docs/ideas/dll-originals.md §d): the game text the
 * client reads lines by, as the server sent it at sign-in (`originals`), never carried in the bundle. Roles and ids are
 * @lazarus/protocol/originalsClient; this module holds the running world's text for them and builds matchers from it.
 *
 * Before the set arrives, or for an id the world did not send, a matcher matches nothing (disabled, logged once): never a guess.
 */
import { ORIGINALS_CLIENT, type OriginalsClientRole } from "@lazarus/protocol/originalsClient";
import type { OriginalsCommandWords } from "@lazarus/protocol/messages";

let strings: Readonly<Record<string, string>> = {};
let commandWords: readonly OriginalsCommandWords[] = [];
let hash: string | null = null;
let version = 0;
const warned = new Set<string>();

/**
 * Install the world's set (the `originals` message, or a cached copy with the same hash): its text and its command words
 * (O75 G3b; none from a server that sends none, so every typed verb reads as unknown).
 */
export function setOriginals(nextHash: string, next: Readonly<Record<string, string>>, words: readonly OriginalsCommandWords[] = []): void {
  hash = nextHash;
  strings = { ...next };
  commandWords = words;
  version++;
  warned.clear();
}

/** The installed set's hash (sent back at sign-in so the server can skip the body), or null before any. */
export function originalsHash(): string | null {
  return hash;
}

/** The installed strings (for a cache). */
export function originalsStrings(): Readonly<Record<string, string>> {
  return strings;
}

/** The installed command words (the world's `command_words` table), empty before any set. */
export function originalsCommandWords(): readonly OriginalsCommandWords[] {
  return commandWords;
}

/** Bumped by every `setOriginals`: derived matchers rebuild when it moves. */
export function originalsVersion(): number {
  return version;
}

const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;

/**
 * An id's text as a terminal line reads it: colour codes out, and the first non-empty line (a DLL string can carry its
 * own CR and a following piece, e.g. the quit meditation and its first beat). Undefined (logged once) when not sent.
 */
export function originalLine(id: string): string | undefined {
  const raw = strings[id];
  if (raw === undefined) {
    if (!warned.has(id)) {
      warned.add(id);
      if (hash !== null) console.warn(`originals: no text for ${id}; its matcher is off`);
    }
    return undefined;
  }
  return raw.replace(ANSI, "").split(/[\r\n]+/).find((l) => l.length > 0);
}

/** A role's line (a single-id role), or undefined. */
export function roleLine(role: OriginalsClientRole): string | undefined {
  const id = ORIGINALS_CLIENT[role];
  return typeof id === "string" ? originalLine(id) : undefined;
}

/**
 * A role's whole text as paragraphs for a page: colour codes out, the line ends a terminal needed inside a paragraph become
 * spaces, and an answer hint in brackets at the very end is dropped (the page has buttons). Undefined when it was not sent: the page has its own words.
 */
export function roleParagraphs(role: OriginalsClientRole): string[] | undefined {
  const id = ORIGINALS_CLIENT[role];
  const raw = typeof id === "string" ? strings[id] : undefined;
  if (raw === undefined) return undefined;
  const out = raw.replace(ANSI, "").replace(/\r\n?/g, "\n").replace(/\s*\[[^\]\n]*\]\s*$/, "")
    .split(/\n[ \t]*\n/).map((p) => p.replace(/\s+/g, " ").trim()).filter((p) => p !== "");
  return out.length ? out : undefined;
}

/** A group role's lines (the ones sent). */
export function roleLines(role: OriginalsClientRole): ReadonlySet<string> {
  const ids = ORIGINALS_CLIENT[role];
  const out = new Set<string>();
  for (const id of typeof ids === "string" ? [ids] : ids) {
    const l = originalLine(id);
    if (l !== undefined) out.add(l);
  }
  return out;
}

/** An ordered group role's lines, aligned to its ids: undefined where an id was not sent (the caller decides what a gap means). */
export function roleList(role: OriginalsClientRole): (string | undefined)[] {
  const ids = ORIGINALS_CLIENT[role];
  return (typeof ids === "string" ? [ids] : ids).map((id) => originalLine(id));
}

/**
 * The longest ending every line of a group role shares (trimmed lines), or undefined when fewer than two were sent or they
 * share none: a family of game lines that differ only in their lead (e.g. a monster's dodge, `dodgedYou`).
 */
export function roleEnding(role: OriginalsClientRole): string | undefined {
  const lines = roleList(role).filter((l): l is string => l !== undefined).map((l) => l.trim());
  if (lines.length < 2) return undefined;
  let n = 0;
  while (lines.every((l) => n < l.length && l[l.length - 1 - n] === lines[0][lines[0].length - 1 - n])) n++;
  return n > 0 ? lines[0].slice(lines[0].length - n) : undefined;
}

/** A value derived from the installed set, rebuilt only when the set changes. */
export function fromOriginals<T>(build: () => T): () => T {
  let at = -1;
  let value: T;
  return () => {
    if (at !== version) {
      value = build();
      at = version;
    }
    return value;
  };
}

/**
 * A printf format as a RegExp source (no anchors): text escaped, `%s` -> `(.*?)`, `%d %u %ld %lu` -> `(-?\d+)`,
 * `%-N.Ns` -> `(.{N})`, `%c` -> `(.)`, `%%` -> `%`; a number with a width takes its padding (`%5d` -> ` *(-?\d+)`, `%-5d` -> `(-?\d+) *`).
 */
export function formatToRegExp(text: string): string {
  let out = "";
  let last = 0;
  for (const m of text.matchAll(/%(-?)(\d*)(?:\.(\d+))?(l?)([sducx%])/g)) {
    out += escape(text.slice(last, m.index));
    last = m.index! + m[0].length;
    const [, left, width, prec, , conv] = m;
    if (conv === "%") out += "%";
    else if ((conv === "d" || conv === "u") && width) out += left ? "(-?\\d+) *" : " *(-?\\d+)"; // padded to its width
    else if (conv === "s") out += prec ? `(.{${prec}})` : width ? `(.{${width},}?)` : "(.*?)";
    else if (conv === "c") out += "(.)";
    else if (conv === "x") out += "([0-9a-f]+)";
    else out += "(-?\\d+)";
  }
  return out + escape(text.slice(last));
}

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}
