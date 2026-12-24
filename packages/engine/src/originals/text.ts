/**
 * Engine text read by reference (ADR-0040 rule 3; mmud/docs/ideas/dll-originals.md §b). The engine names a string by
 * its DLL id ("", the address of its first byte) and reads it from the running world's originals: the
 * operator's DLL for a vanilla world, the world's own words otherwise. One world per process, so the provider is set
 * once by the loader (`setOriginals`) and replaced whenever the game data is.
 */
import { CP437_HIGH } from "../util/cp437.js";

/**
 * A DLL string id: "<selector>:<offset>", lowercase hex, no padding; or `cnf:<ENTRY>`, an entry of the operator's
 * configuration text files (WCCMMUD.MSG, WCCTEXT.MSG), its line ends stored as `\n`.
 */
export type DllId = `${string}:${string}`;

/** The configuration entries' ids. A world may lack them (an import made before they were read): read them with `ownText`. */
export const CNF_ID = /^cnf:[A-Z][A-Z0-9]{0,7}$/;
/** Any id a world's words may carry. */
export const isTextId = (id: string): boolean => /^1[0-9a-f]{3}:[0-9a-f]{1,4}$/.test(id) || CNF_ID.test(id);

export interface OriginalsText {
  /** The string's raw bytes (no NUL), or undefined when the world has no such id. */
  bytes(id: string): Uint8Array | undefined;
  /**
   * A world without the DLL (the example world): the line for an id it has no words for, said as is whatever the format's
   * arguments (no printf). Ends in CR. Absent for a vanilla world: a missing id there is a MissingOriginalText bug.
   */
  readonly fallback?: string;
}

export class OriginalsNotLoaded extends Error {
  constructor() {
    super("The game text is not loaded: the world's originals (its words and tables) are missing.");
  }
}

export class MissingOriginalText extends Error {
  constructor(readonly id: string) {
    super(`The game text ${id} is not in this world's originals.`);
  }
}

let current: OriginalsText | null = null;
const cache = new Map<string, string>();
/** Ids answered with the provider's fallback: dllf leaves their line unformatted. */
const fellBack = new Set<string>();

/** Install (or clear, with null) the running world's originals. */
export function setOriginals(p: OriginalsText | null): void {
  current = p;
  cache.clear();
  fellBack.clear();
}

/** The installed originals (a test that lays a few lines over them puts this back after). */
export function currentOriginals(): OriginalsText | null {
  return current;
}

/** True when a world's originals are installed (the harness boot keeps them rather than reinstalling). */
export function originalsLoaded(): boolean {
  return current !== null;
}

/** A provider over an id -> bytes map (the content.db `originals_text` rows, or a DLL split in tests). */
export function textProvider(rows: ReadonlyMap<string, Uint8Array>): OriginalsText {
  return { bytes: (id) => rows.get(id) };
}

/** Bytes as the engine's strings hold them: controls and ASCII as is, 0x80-0xFF as their CP437 glyphs. */
function decode(b: Uint8Array): string {
  let s = "";
  for (const c of b) s += c < 0x80 ? String.fromCharCode(c) : CP437_HIGH[c - 0x80];
  return s;
}

/** One stored string's bytes as the engine's strings hold them (`decode`), for a reader outside the running text set. */
export const originalString = (b: Uint8Array): string => decode(b);

/** The exact string, trailing CR and embedded escapes included. */
export function dll(id: DllId): string {
  const hit = cache.get(id);
  if (hit !== undefined) return hit;
  if (!current) throw new OriginalsNotLoaded();
  const b = current.bytes(id);
  if (!b) {
    if (current.fallback === undefined) throw new MissingOriginalText(id);
    fellBack.add(id);
    cache.set(id, current.fallback);
    return current.fallback;
  }
  const s = decode(b);
  cache.set(id, s);
  return s;
}

/**
 * The world's own string for `id`, or undefined when this world has none: absent, or answered only by the provider's neutral
 * fallback line (the example world's), which is no line of the game a reader could recognise (client-matchers-example-world).
 */
export function ownText(id: DllId): string | undefined {
  try {
    const s = dll(id);
    return fellBack.has(id) ? undefined : s;
  } catch (e) {
    if (e instanceof MissingOriginalText) return undefined;
    throw e;
  }
}

/** C printf over the string (`formatC`). */
export function dllf(id: DllId, ...args: (string | number)[]): string {
  const s = dll(id);
  return fellBack.has(id) ? s : formatC(s, args);
}

/** `dllf` without the string's own trailing CR, for output whose line end the session adds. */
export function dllLine(id: DllId, ...args: (string | number)[]): string {
  const s = dllf(id, ...args);
  if (!s.endsWith("\r")) throw new Error(`The game text ${id} does not end in CR.`);
  return s.slice(0, -1);
}

const CONV = /%([-0]*)(\d*)(?:\.(\d+))?(l?)([sducx%])|%/g;

/**
 * The printf subset the DLL's format strings use: `%s %d %u %ld %lu %c %x %%`, flags `-` and `0`, width, precision on
 * `%s`. Numbers print as given (no 16-bit wrap: that is the caller's game logic). Argument count must match exactly.
 */
export function formatC(fmt: string, args: readonly (string | number)[]): string {
  let n = 0;
  let convs = 0;
  const out = fmt.replace(CONV, (m, flags: string, width: string, prec: string | undefined, _l: string, conv: string | undefined) => {
    if (conv === undefined) throw new Error(`Unknown printf conversion at "${fmt.slice(fmt.indexOf(m), fmt.indexOf(m) + 4)}".`);
    if (conv === "%") return "%";
    convs++;
    const a = args[n++];
    let body: string;
    if (conv === "s") {
      body = String(a ?? "");
      if (prec !== undefined) body = body.slice(0, Number(prec));
    } else if (conv === "c") {
      body = typeof a === "number" ? String.fromCharCode(a) : String(a ?? "").slice(0, 1);
    } else if (conv === "x") {
      body = Math.trunc(Number(a)).toString(16);
    } else {
      body = String(Math.trunc(Number(a)));
    }
    const w = width ? Number(width) : 0;
    if (body.length >= w) return body;
    if (flags.includes("-")) return body.padEnd(w, " ");
    if (flags.includes("0") && conv !== "s" && conv !== "c") {
      const neg = body.startsWith("-");
      return (neg ? "-" : "") + body.slice(neg ? 1 : 0).padStart(w - (neg ? 1 : 0), "0");
    }
    return body.padStart(w, " ");
  });
  if (convs !== args.length) {
    throw new Error(`Format has ${convs} conversion${convs === 1 ? "" : "s"}, ${args.length} argument${args.length === 1 ? "" : "s"}.`);
  }
  return out;
}

/** The printf conversions of a line, in order (`%%` is not one): the shape callers format against. */
export function conversions(s: string): string[] {
  return [...s.matchAll(/%[-0]*\d*(?:\.\d+)?l?([sducx%])/g)].map((m) => m[1]!).filter((c) => c !== "%");
}
