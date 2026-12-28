import { fileURLToPath } from "node:url";
import { readWorldOriginals, type WorldOriginals } from "./worldOriginals.js";
import type { OriginalsText } from "./text.js";

/**
 * The example world's game text (ADR-0040; main's call (ii), mmud/docs/ideas/dll-originals.md "Main's calls (s698)"). The
 * example world ships without WCCMMUD.DLL, so it speaks its own words under the DLL ids its content reaches: each keeps the
 * vanilla line's conversions (same count and order) and its trailing CR, so callers format it unchanged. Any other id gets
 * the neutral fallback line, said whatever the arguments: never a throw, a blank or an id. These are original words, not
 * the original game's. Since world-own-text-tables piece 2 the words live only in the world folder
 * (worlds/example/text.json, worldOriginals.ts); what each id is for is textNotes.ts; the gate is exampleCoverage.test.ts.
 */
export const EXAMPLE_WORLD_DIR = fileURLToPath(new URL("../../worlds/example", import.meta.url));

let loaded: WorldOriginals | undefined;
/** The example world's own text, read from its folder on first use (a vanilla server never reads it). */
function example(): WorldOriginals {
  if (!loaded) {
    const w = readWorldOriginals(EXAMPLE_WORLD_DIR);
    if (!w) throw new Error(`The example world has no text.json in ${EXAMPLE_WORLD_DIR}.`);
    loaded = w;
  }
  return loaded;
}

/** Every id the example world answers in its own words. */
export function exampleWords(): Readonly<Record<string, string>> {
  return Object.fromEntries(example().lines);
}

/** The line for an id the example world has no words for. */
export function exampleFallback(): string {
  return example().fallback;
}

/** The example world's provider (installed by bootOriginals for a `.example-world` folder without its own files, the preview and sandbox workers, and the harness). */
export function exampleWorldText(): OriginalsText {
  const w = example();
  const rows = new Map([...w.lines].map(([id, s]) => [id, Uint8Array.from(Buffer.from(s, "latin1"))]));
  return { bytes: (id) => rows.get(id), fallback: w.fallback };
}
