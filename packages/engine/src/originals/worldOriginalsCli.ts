/**
 * `npx tsx src/originals/worldOriginalsCli.ts example-tables [dir]`: rewrites the example world's tables.json from its tables in
 * code (exampleTables.ts: the command words follow HANDLER_CODES) into `dir` (default worlds/example), keeping its text.json
 * lines (written back in the canonical form, worldOriginals.ts). worldOriginals.test.ts fails while the file and the code differ.
 */
import { resolve } from "node:path";
import { EXAMPLE_WORLD_DIR } from "./exampleText.js";
import { exampleWorldTables } from "./exampleTables.js";
import { readWorldOriginals, writeWorldOriginals } from "./worldOriginals.js";

const [cmd, dir] = process.argv.slice(2);
if (cmd !== "example-tables") {
  console.error("usage: worldOriginalsCli.ts example-tables [dir]");
  process.exit(2);
}
const out = resolve(dir ?? EXAMPLE_WORLD_DIR);
const w = readWorldOriginals(out);
if (!w) {
  console.error(`no text.json in ${out}`);
  process.exit(1);
}
writeWorldOriginals(out, { ...w, tables: exampleWorldTables() });
console.log(`wrote tables.json (and text.json, canonical) to ${out}`);
