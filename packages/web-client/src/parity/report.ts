/**
 * SYS-platform-beta/client-parity-matrix: rewrites `docs/parity-matrix-report.md` from the last browser run's cells with the
 * current exception list and alias table, so either changed after a run needs no new run. From packages/web-client:
 * `npx tsx src/parity/report.ts`.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { compareCells, prepareCells, renderReport } from "./parityMatrix.js";
import { OPEN_WITH_OWNER, PARITY_EXCEPTIONS } from "./exceptions.js";
import { readCells } from "./run.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const head = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root }).toString().trim();
// names folded again and OPENS applied, so a change to either needs no new run
const cells = prepareCells(readCells());
const diffs = compareCells(cells);
fs.writeFileSync(path.join(root, "docs/parity-matrix-report.md"), renderReport(cells, diffs, PARITY_EXCEPTIONS, { head, date: new Date().toISOString().slice(0, 10) }));
// the report lists an open question as a failure still; the gate passes on it
console.log(`open with the owner: ${OPEN_WITH_OWNER.map((e) => e.name).join(", ") || "none"}`);
console.log(`cells ${cells.length}, differences ${diffs.length}`);
