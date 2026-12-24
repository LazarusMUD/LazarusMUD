// Changing the game-data folder for another world's, in a way a killed run can be taken back
// (SYS-platform-beta/world-switch-killed-midway). Shared by deploy/restore.mjs, deploy/world-live.mjs and deploy/install.mjs.
//
// The folder is the engine's read-only mount, so only the host can change it, file by file, and the engine's own list of moves
// (packages/engine/src/admin/switchJournal.ts) cannot hold it. For a world switch the host therefore leaves a note in the
// db folder before the first file moves:
//  - while the note is there the engine runs the world in content.db alone and does not read the folder;
//  - the engine's switch removes it as its last step (the folder was whole before the switch began);
//  - a run that died before the switch leaves it, and the next world switch, restore or installer run puts the files back.
// The note is empty: the engine's container can write the db folder, and nothing it could write there may steer what the host
// moves or deletes. The list of changes is in the data folder itself, which no container mounts.
//
// A restore's own moves (the players, and the world when it is taken back) go through the same list as the engine's switch:
// `switchFiles` below writes it and does the moves, and a start of the game server finishes one that was killed.
import fs from "node:fs";
import path from "node:path";
import { EXAMPLE_MARK, EXAMPLE_MARK_TEXT } from "./install.mjs";

/** The host's empty note in the db folder (switchJournal.ts FOLDER_NOTE). */
export const SWAP_NOTE = "game-data-changing.json";
/** The engine's list of a world switch that is not finished (switchJournal.ts SWITCH_FILE). */
export const SWITCH_FILE = "world-switch.json";

/** The list of changes, in the data folder: one JSON line per change, written before the change. With no note it is of no use. */
export const SWAP_LIST = "game-data-swap.jsonl";

const noteIn = (data) => path.join(data, "db", SWAP_NOTE);
const listIn = (data) => path.join(data, SWAP_LIST);
const line = (data, e) => `${JSON.stringify(e.map((v, i) => (i ? path.relative(data, v) : v)))}\n`;

/** A line of the list, or null: a torn last line, or one that reaches outside the two game data folders. */
function parseLine(data, text) {
  let e;
  try { e = JSON.parse(text); } catch { return null; }
  const inside = (v) => typeof v === "string" && /^(old-)?game-data[\\/]./.test(path.relative(data, path.resolve(data, v)));
  if (!Array.isArray(e) || !["move", "copy", "mkdir", "rmdir"].includes(e[0]) || e.length !== (e[0] === "move" ? 3 : 2) || !e.slice(1).every(inside)) return null;
  return [e[0], ...e.slice(1).map((v) => path.resolve(data, v))];
}
/** The note goes first: a list without one is a finished change's. */
const drop = (data) => { fs.rmSync(noteIn(data), { force: true }); fs.rmSync(listIn(data), { force: true }); };

/**
 * The switch this change was for is made (or begun: the next start finishes it): the list is of no more use. Called by the host
 * as soon as it knows, so a note put back later by something in the container has nothing to undo.
 */
export const finishSwap = (data) => fs.rmSync(listIn(data), { force: true });

/** A world switch the engine began and did not finish: { result }, what it would have answered (null: a restore's). The next start finishes it. */
export function switchLeft(data) {
  try { return JSON.parse(fs.readFileSync(path.join(data, "db", SWITCH_FILE), "utf8")); } catch { return null; }
}

/** On the disk before the next step. Not every system can sync a folder; the order still holds. */
function sync(p) {
  try { const fd = fs.openSync(p, "r"); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); } } catch { /* only the timing on the disk */ }
}
/** A file whole or not at all, and never through a link someone left at its scratch name. */
function writeWhole(file, text, mode = 0o600) {
  fs.rmSync(`${file}.tmp`, { force: true });
  fs.writeFileSync(`${file}.tmp`, text, { mode, flag: "wx" });
  sync(`${file}.tmp`);
  fs.renameSync(`${file}.tmp`, file);
  sync(path.dirname(file));
}
/** A copy that is there whole or not at all. The engine's container can write these folders, so never through a link, at either end. */
export function copyWhole(from, to) {
  if (!fs.lstatSync(from).isFile()) throw new Error(`${path.basename(from)} is not a plain file`);
  fs.rmSync(`${to}.tmp`, { force: true });
  fs.copyFileSync(from, `${to}.tmp`, fs.constants.COPYFILE_EXCL);
  sync(`${to}.tmp`);
  fs.renameSync(`${to}.tmp`, to);
}

/**
 * SYS-platform-beta/restore-killed-midway: move files of the db folder as one change, the game server stopped. `steps`:
 * { op: "move", from, to } or { op: "remove", path } (only the host's empty note), paths inside the db folder. The list is
 * the engine's (switchJournal.ts: same file, same steps), so a run killed before the list is there moved nothing, and one
 * killed after it is finished by the next start. A list already there is replaced in the same instant: that is how a restore
 * turns back. The moves are done from memory, never from the file, which the engine's container can write.
 * Throws when a move fails, with the list left in place; returns, or leaves in `run.done`, how many steps are done.
 */
export function switchFiles(data, steps, run = {}) {
  const db = path.join(data, "db");
  const rel = (p) => path.relative(db, p).split(path.sep).join("/"); // read inside a Linux container
  const list = steps.map((s) => (s.op === "remove" ? { op: s.op, path: rel(s.path) } : { op: s.op, from: rel(s.from), to: rel(s.to) }));
  // 0644: the container's user reads it; it holds file names only
  const save = () => writeWhole(path.join(db, SWITCH_FILE), JSON.stringify({ steps: list, done: run.done, result: null }), 0o644);
  run.done = 0;
  save();
  for (const s of steps) {
    if (s.op === "remove") fs.rmSync(s.path, { force: true });
    else if (fs.existsSync(s.from)) {
      fs.mkdirSync(path.dirname(s.to), { recursive: true });
      try { fs.renameSync(s.from, s.to); } catch (e) {
        if (e.code !== "EXDEV") throw e;
        copyWhole(s.from, s.to); // the backup folder may be on another disk
        fs.rmSync(s.from);
      }
      sync(path.dirname(s.from));
      sync(path.dirname(s.to));
    }
    run.done++;
    save();
  }
  fs.rmSync(path.join(db, SWITCH_FILE), { force: true });
  sync(db);
  return run.done;
}

/**
 * editor-restore-take-world-game-data: put a found world's game data (restore.mjs findWorldGameData's parked or example
 * `move()`) into `gameData`, the live files parked in `aside`. Moves, never deletes; one journal entry per change, written
 * before it, so `unswap` (even after a swap that failed halfway) undoes exactly what was done. The game-data folder itself
 * stays: it is the engine's bind mount. `data`: the data folder to keep the journal and the note in (a world switch);
 * without it the journal is in memory only.
 */
export function gameDataSwap(gameData, aside, move, data = null) {
  const journal = [];
  const log = (...e) => {
    journal.push(e);
    if (!data) return;
    const fd = fs.openSync(listIn(data), "a", 0o600);
    try { fs.writeSync(fd, line(data, e)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  };
  const swap = () => {
    const gameMove = move();
    if (data) {
      drop(data);
      fs.writeFileSync(noteIn(data), "", { mode: 0o600, flag: "wx" }); // never through a link someone left there
    }
    const mv = (from, to) => { log("move", from, to); fs.renameSync(from, to); };
    log("mkdir", aside);
    fs.mkdirSync(aside, { recursive: true });
    for (const n of fs.readdirSync(gameData)) if (n !== ".gitkeep") mv(path.join(gameData, n), path.join(aside, n));
    if (gameMove.kind === "parked") {
      for (const n of fs.readdirSync(gameMove.from)) mv(path.join(gameMove.from, n), path.join(gameData, n));
      log("rmdir", gameMove.from);
      fs.rmdirSync(gameMove.from);
    } else {
      // the JSON files and the mark, as the installer has them
      for (const n of fs.readdirSync(gameMove.from).filter((f) => f.endsWith(".json"))) {
        log("copy", path.join(gameData, n));
        fs.copyFileSync(path.join(gameMove.from, n), path.join(gameData, n));
      }
      log("copy", path.join(gameData, EXAMPLE_MARK));
      fs.writeFileSync(path.join(gameData, EXAMPLE_MARK), EXAMPLE_MARK_TEXT);
    }
  };
  const unswap = () => {
    undo(journal.splice(0), data ? keepLeft(data) : undefined);
    if (data) drop(data);
  };
  /**
   * A restore turning back after its own switch was made, which ended the note and the list: both again, for a run killed
   * before `unswap` is done. The list now; the note by the returned step, so it is there from the instant the turn back is.
   */
  const unswapStep = () => {
    keepLeft(data)(journal);
    const ready = path.join(data, "db", `${SWAP_NOTE}.ready`);
    fs.rmSync(ready, { force: true });
    fs.writeFileSync(ready, "", { mode: 0o600, flag: "wx" });
    return { op: "move", from: ready, to: noteIn(data) };
  };
  return { swap, unswap, unswapStep };
}

/** Write what is still to undo, whole or not at all. */
const keepLeft = (data) => (entries) => writeWhole(listIn(data), entries.map((e) => line(data, e)).join(""));

/** Undo `entries`, last first. The last one may not have been done; `left` is told what is still to undo after each. */
function undo(entries, left = () => {}) {
  for (let n = entries.length - 1; n >= 0; n--) {
    const [op, a, b] = entries[n];
    if (op === "move") { if (fs.existsSync(b) && !fs.existsSync(a)) fs.renameSync(b, a); }
    else if (op === "copy") fs.rmSync(a, { force: true }); // a copy of this release's example world
    else if (op === "mkdir") { if (fs.existsSync(a)) fs.rmdirSync(a); }
    else if (op === "rmdir") fs.mkdirSync(a, { recursive: true });
    left(entries.slice(0, n));
  }
}

/**
 * Put back the game data a dead run left half changed. True when there was something to put back. Nothing when the engine's
 * switch has begun: that one goes forward, with the folder as it is. The caller has checked that no such run is alive.
 */
export function undoLeftSwap(data) {
  const list = listIn(data);
  if (!fs.existsSync(noteIn(data))) fs.rmSync(list, { force: true }); // a finished change's
  if (!fs.existsSync(noteIn(data)) || switchLeft(data)) return false;
  const entries = [];
  for (const text of fs.existsSync(list) ? fs.readFileSync(list, "utf8").split("\n") : []) {
    const e = parseLine(data, text);
    if (!e) break; // a torn last line: its change was never begun
    entries.push(e);
  }
  undo(entries, keepLeft(data));
  drop(data);
  return true;
}
