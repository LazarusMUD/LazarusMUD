import {
  closeSync, copyFileSync, existsSync, fsyncSync, linkSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { ContentStore } from "../content/store.js";
import { liveWorldName } from "../content/worlds.js";

/*
 * SYS-platform-beta/world-switch-killed-midway: a world switch (admin/worldSwitch.ts) moves a dozen files, and no system moves them in one
 * go. So everything slow or able to refuse comes first (the checks, the backup, the fresh players.db beside the live one);
 * then the whole list of moves is written to one file beside players.db, and that rename is the moment of the switch:
 *   - killed before it, nothing has moved: the old game is whole;
 *   - killed after it, the next start (index.ts, before anything reads the folder) or the next switch does the rest of the
 *     list: the new world is whole.
 * As the Reset world step (admin/resetWorld.ts) it is a file finished at the boot. That one runs its whole step again at the
 * boot; here the list itself is kept, because a half-moved folder can no longer answer the questions the list was made from.
 *
 * A restore (deploy/restore.mjs, SYS-platform-beta/restore-killed-midway) writes the same list from the host, with the server stopped
 * (deploy/game-data-swap.mjs switchFiles; `result` null), and one killed midway is finished here the same way.
 *
 * `done` counts the steps finished. Only step `done` can be half known (run, its count not yet written), and every step can
 * run twice: a move whose file is gone was made, since only a later step puts a file in that place again.
 */

export const SWITCH_FILE = "world-switch.json";
/**
 * The host's note that it is changing the game-data folder for a world switch (deploy/world-live.mjs, deploy/install.mjs; the
 * name is deploy/game-data-swap.mjs SWAP_NOTE): while it is there the folder may hold another world's files, or half of them,
 * so the server runs the world in content.db alone. The switch's last step removes it: the folder was whole before it began.
 */
export const FOLDER_NOTE = "game-data-changing.json";

export type SwitchStep =
  | { op: "move"; from: string; to: string }
  /** The old players.db gets a second name; the live name stays until the fresh file's move takes it. */
  | { op: "keep"; from: string; to: string }
  /** Names a world that has no name of its own (content/worlds.ts liveWorldName); null takes a former live world's name away. */
  | { op: "name"; db: string; name: string | null }
  | { op: "remove"; path: string };

interface Journal { steps: SwitchStep[]; done: number; result: unknown }

/** What the start did about a switch that was cut short; `result` is what the switch would have answered. */
export interface FinishedSwitch { steps: number; left: number; result: unknown }

const journalPath = (dbPath: string): string => join(dirname(dbPath), SWITCH_FILE);

/** The game-data folder is not to be read now (FOLDER_NOTE). With no content.db there is no other world to run. */
export const folderHeld = (dbPath: string, contentDb: string): boolean =>
  existsSync(join(dirname(dbPath), FOLDER_NOTE)) && existsSync(contentDb);

/**
 * The switch itself: `steps` in order, finished now or at the next start. Paths are kept relative to players.db's folder, so a
 * copied or moved data folder never reaches into the one it came from. Throws when a step fails: with nothing moved yet the
 * switch is off; else the list stays, and the message says so.
 */
export function runSwitch(dbPath: string, steps: SwitchStep[], result: unknown): void {
  const base = dirname(dbPath);
  const rel = (p: string) => relative(base, p);
  const kept = steps.map((s): SwitchStep =>
    s.op === "name" ? { ...s, db: rel(s.db) } : s.op === "remove" ? { ...s, path: rel(s.path) } : { ...s, from: rel(s.from), to: rel(s.to) });
  const j: Journal = { steps: [...kept, { op: "remove", path: FOLDER_NOTE }], done: 0, result };
  writeJournal(dbPath, j);
  finish(dbPath, j, true);
}

/** Do the rest of a switch that was cut short. Null = none was. Throws when it cannot: the server must not start on a mix. */
export function finishSwitch(dbPath: string): FinishedSwitch | null {
  const path = journalPath(dbPath);
  if (!existsSync(path)) return null;
  let j: Journal;
  try {
    j = JSON.parse(readFileSync(path, "utf8")) as Journal;
    if (!Array.isArray(j.steps) || !Number.isInteger(j.done)) throw new Error("not a list of steps");
  } catch (err) {
    throw new Error(`A world switch or a restore was cut short, and its list of steps (${SWITCH_FILE}) cannot be read: ${message(err)}.`);
  }
  const left = j.steps.length - j.done;
  finish(dbPath, j, false);
  return { steps: j.steps.length, left, result: j.result };
}

function finish(dbPath: string, j: Journal, mayStop: boolean): void {
  const base = dirname(dbPath);
  let moved = !mayStop;
  while (j.done < j.steps.length) {
    const step = j.steps[j.done]!;
    try {
      if (runStep(base, step) && step.op !== "keep") moved = true;
      j.done++;
      writeJournal(dbPath, j);
    } catch (err) {
      if (moved) throw new Error(`The change of files stopped partway: ${message(err)}. It is finished when the game server starts.`);
      for (const s of j.steps) if (s.op === "keep") rmSync(resolve(base, s.to), { force: true }); // no second name for the live file
      rmSync(journalPath(dbPath), { force: true });
      throw err;
    }
  }
  rmSync(journalPath(dbPath), { force: true });
  syncPath(base);
}

/** One step; true when it changed something. */
function runStep(base: string, s: SwitchStep): boolean {
  const at = (p: string) => resolve(base, p);
  if (s.op === "remove") {
    if (!existsSync(at(s.path))) return false;
    rmSync(at(s.path), { recursive: true, force: true });
    return true;
  }
  if (s.op === "name") {
    const store = ContentStore.open(at(s.db), { existing: true });
    try {
      if (!liveWorldName(store.worldName())) {
        if (s.name === null) store.clearWorldName();
        else store.setWorldName(s.name);
      }
      store.checkpoint();
    } finally {
      store.close();
    }
    return true;
  }
  const [from, to] = [at(s.from), at(s.to)];
  if (!existsSync(from)) return false;
  mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
  if (s.op === "keep") {
    rmSync(to, { force: true }); // a killed try's
    try { linkSync(from, to); } catch { copyWhole(from, to); } // a file system without hard links
  } else {
    try {
      renameSync(from, to);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EXDEV") throw err;
      copyWhole(from, to); // the backup folder may be on another disk
      rmSync(from);
    }
    syncPath(dirname(from));
  }
  syncPath(dirname(to));
  return true;
}

/** A copy that is there whole or not at all. */
function copyWhole(from: string, to: string): void {
  const tmp = join(dirname(to), `${basename(to)}.tmp`);
  copyFileSync(from, tmp);
  syncPath(tmp);
  renameSync(tmp, to);
}

/** Written whole or not at all, and on the disk before the step after it. */
function writeJournal(dbPath: string, j: Journal): void {
  const path = journalPath(dbPath);
  writeFileSync(`${path}.tmp`, JSON.stringify(j), { mode: 0o600 });
  syncPath(`${path}.tmp`);
  renameSync(`${path}.tmp`, path);
  syncPath(dirname(path));
}

/** Make a file, or the renames in a folder, last through a power cut. Not every system can sync a folder; the order still holds. */
export function syncPath(path: string): void {
  try {
    const fd = openSync(path, "r");
    try { fsyncSync(fd); } finally { closeSync(fd); }
  } catch { /* only the timing on the disk is left to the system */ }
}

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err)).replace(/\.$/, "");
