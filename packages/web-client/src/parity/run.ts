/**
 * SYS-platform-beta/client-parity-matrix: the last browser run's cells, one file each in `test-results-parity/` (the walk's
 * workers write them side by side). Node only.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { INTERFACES, SIZES, type Cell, type Size } from "./parityMatrix.js";
import { SCREENS } from "./screens.js";

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../test-results-parity/cells");

export const cellFile = (c: Pick<Cell, "screen" | "state" | "iface" | "size">): string => path.join(DIR, `${c.screen}.${c.state}.${c.iface}.${c.size}.json`);

/** Every cell the matrix has, a screen an interface does not draw as `absent`; throws naming the ones the walk did not record. */
export function readCells(): Cell[] {
  const missing: string[] = [];
  const cells = SCREENS.flatMap((s) => s.states.flatMap((state) => INTERFACES.flatMap((iface) => (Object.keys(SIZES) as Size[]).flatMap((size): Cell[] => {
    const id = { screen: s.id, state, iface, size };
    if (s.only && s.only !== iface) return [{ ...id, absent: true, controls: [], facts: [] }];
    const file = cellFile(id);
    if (fs.existsSync(file)) return [JSON.parse(fs.readFileSync(file, "utf8")) as Cell];
    missing.push(Object.values(id).join(" "));
    return [];
  }))));
  if (missing.length) throw new Error(`Not walked (run the parity project): ${missing.join(", ")}`);
  return cells;
}
