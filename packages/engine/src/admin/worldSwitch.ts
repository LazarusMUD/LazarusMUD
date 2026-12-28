import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, linkSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { EDITOR_SIDECARS, editorDbPathFor } from "../content/worldFiles.js";
import { basename, dirname, join } from "node:path";
import Database from "better-sqlite3";
import { PlayerDatabase } from "../data/database.js";
import { LAST_RESET_KEY } from "../data/db/stores/settings.js";
import {
  afterBackup, backupNow, backupSchedule, DEFAULT_BACKUP_SCHEDULE, keepLiveHostData, localEncryptOn, rowCounts, toRollbackJournal,
} from "../platform/backups.js";
import { MAINTENANCE_ON_KEY } from "../platform/maintenance.js";
import { playCountsPathFor } from "../platform/playCounts.js";
import { ContentStore } from "../content/store.js";
import { formerLiveName, LIVE_WORLD, liveWorldName, newWorldId, worldDb, type WorldHome } from "../content/worlds.js";
import { charactersFor, lineageOf, type MakeLiveCharacters } from "../content/lineage.js";
import { missingHolds } from "../content/importWorld.js";
import { loadContentDeletes } from "../content/contentDeletes.js";
import { savedUseFor } from "../content/serverLoad.js";
import type { ContentKind } from "@lazarus/game-model";
import { finishSwitch, runSwitch, syncPath, type SwitchStep } from "./switchJournal.js";

/*
 * SYS-platform-beta/editor-example-world-install-choice (owner s614): switching a server to a different world (the example
 * world, then your own original game files, or back) resets the players. Two worlds share ids (race 1, item 5, room 1:1), so a
 * character made in one would come back in the other as a different race holding different items. The owner's rule: back
 * up, then start everyone fresh in the new world.
 *
 * `admin world switch-reset --yes` runs with the game server stopped (the installer stops it, then runs this in a one-off
 * container with the same folders, as for `backup stage`):
 *   1. a backup of players.db, with a snapshot of the world it ran on (backupNow, as the schedule makes one), so the old
 *      game can be restored later;
 *   2. a fresh players.db that keeps the host's own data, the tables a restore keeps live (settings, bans, bug reports,
 *      the command log: keepLiveHostData), and the player accounts (owner s614, `SYS-platform-beta/editor-world-switch-
 *      keep-accounts`): sign-in name, password, email, bans, sign-ins and shared client settings (keepAccounts). Each player
 *      signs in as before and makes a new character. What belongs to the old world's game goes: characters and their slots
 *      (kept exp, evil, bankbooks), gangs, bots and their accounts, and the offline-play time bank;
 *   3. the old players.db, content.db, editor.db, playcounts.db and the publish backups (`*.pre-publish.db`, the old world's undo points) are moved,
 *      never deleted, into `<db folder>/world-switch/<stamp>/`. With no content.db the next boot builds one from the new
 *      game data (content/serverLoad.ts, "missing").
 * The fresh file is built beside the live one; then every move is one list, done now or finished at the next start
 * (admin/switchJournal.ts), so a run killed at any point ends as the old game whole or the new world whole.
 * admin/resetWorld.ts shares the fresh file and leaves the world alone: one swap, swapPlayersDb.
 */

export interface WorldSwitchResult {
  /** The backup's file name (in the backup folder; `.db.age` when local encryption is on). */
  backup: string;
  /** What the old file held. */
  accounts: number;
  players: number;
  /** Accounts carried into the fresh file (bot accounts are not). */
  keptAccounts: number;
  /** Kept in the fresh file: settings, rows and tables (keepLiveHostData). */
  settings: number;
  rows: number;
  tables: number;
  /** Where the old files went, relative to the db folder. */
  movedTo: string;
  moved: string[];
}

/** The folder name for one switch: `world-switch/20261126T101500Z`. */
export function worldSwitchDir(at: Date): string {
  return join("world-switch", at.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z"));
}

const PUBLISH_BACKUP = /\.pre-publish\.db$/;
const SIDE = ["", "-wal", "-shm"];

const STILL_USED = "The game server is still using players.db. Stop it first, then run this again.";

/**
 * The game server must be stopped. The installer and the console's host job stop it and the console refuses these verbs; as
 * a last check, a checkpoint that another connection's open read holds back comes back busy (an idle connection is not seen).
 * With an empty WAL there is nothing to check in and no reader holds that back, so one page is written first, unchanged.
 */
export function playersStopped(dbPath: string): void {
  const probe = new Database(dbPath, { fileMustExist: true, timeout: 0 });
  try {
    probe.transaction(() => probe.pragma(`user_version = ${Number(probe.pragma("user_version", { simple: true }))}`)).immediate();
    const [r] = probe.pragma("wal_checkpoint(TRUNCATE)") as { busy: number }[];
    if (r?.busy) throw new Error(STILL_USED);
  } catch (err) {
    throw (err as { code?: string }).code?.startsWith("SQLITE_BUSY") ? new Error(STILL_USED) : err; // another connection is writing
  } finally {
    probe.close();
  }
}

/** Step 1 of every switch: a backup of players.db with the old world's snapshot named in it, as the schedule makes one. */
export async function backupFirst(
  o: { dbPath: string; contentDb: string; backupDir: string; now: Date; build: string | undefined }, note: string, verb = "world-switch",
): Promise<{ backup: string; wasClosed: boolean }> {
  const db = new PlayerDatabase(o.dbPath);
  try {
    const settings = db.settings.serverSettings();
    let backup = await backupNow(db, o.backupDir, o.now, backupSchedule(settings, DEFAULT_BACKUP_SCHEDULE), { build: o.build, contentDb: o.contentDb });
    if ((await afterBackup(o.backupDir, localEncryptOn(settings))).sealed && !existsSync(backup)) backup = `${backup}.age`;
    db.adminCommands.recordAdminAction(verb, basename(backup), note);
    return { backup: basename(backup), wasClosed: settings[MAINTENANCE_ON_KEY] === "1" };
  } finally {
    db.close();
  }
}

interface SwitchOpts { dbPath: string; contentDb: string; backupDir: string; now: Date; build: string | undefined }

export async function resetForNewWorld(o: SwitchOpts): Promise<WorldSwitchResult> {
  // a reset that was cut short is this one: finish it, and answer what it would have
  const left = finishSwitch(o.dbPath)?.result as (WorldSwitchResult & { world?: string }) | undefined;
  if (left && left.world === undefined) return left;
  const { steps, result } = await freshCharacters(o);
  const old = moveOldWorld(o, (f) => join(dirname(o.dbPath), result.movedTo, f));
  const r = { ...result, moved: [...result.moved, ...old.moved] };
  runSwitch(o.dbPath, [...steps, ...old.steps], r);
  return r;
}

/** The steps that take `files` where they are to go, and the names of those there now. The others stay in the list: a step whose file is gone does nothing. */
function moves(files: [from: string, to: string][]): { steps: SwitchStep[]; moved: string[] } {
  return { steps: files.map(([from, to]) => ({ op: "move", from, to })), moved: files.filter(([from]) => existsSync(from)).map(([from]) => basename(from)) };
}

/** A world's own files beside its content.db `src`, and where they go for the content.db `dst` (counts never mix worlds). */
const worldFiles = (src: string, dst: string): [string, string][] => [
  ...SIDE.map((s): [string, string] => [src + s, dst + s]),
  // editor-addon-move M2: its editor.db with it; a world with none gets one at its first editor open
  ...EDITOR_SIDECARS.map((s): [string, string] => [editorDbPathFor(src) + s, editorDbPathFor(dst) + s]),
  // SYS-platform-beta/editor-telemetry-map, design §19.2
  ...["", "-journal"].map((s): [string, string] => [playCountsPathFor(src) + s, playCountsPathFor(dst) + s]),
];

/** The old live world's files to `keptAs` (its place under worlds/; none: aside) and its undo points aside. */
function moveOldWorld(o: SwitchOpts, aside: (name: string) => string, keptAs = aside(basename(o.contentDb))): { steps: SwitchStep[]; moved: string[] } {
  const undo = existsSync(o.backupDir) ? readdirSync(o.backupDir).filter((f) => PUBLISH_BACKUP.test(f)) : [];
  return moves([...worldFiles(o.contentDb, keptAs), ...undo.map((f): [string, string] => [join(o.backupDir, f), aside(f)])]);
}

/**
 * A players.db as a first boot makes it, with the human accounts (keepAccounts) and the host's own tables (keepLiveHostData)
 * of `dbPath`, built beside it as one file with no sidecar. `closed`: whether the game was closed before this began. `resetId` names this
 * fresh start (LAST_RESET_KEY): a browser that saw another one drops what it kept for the old characters.
 */
export function freshPlayersFile(dbPath: string, now: Date, closed: boolean, resetId: string): { fresh: string; keptAccounts: number; settings: number; rows: number; tables: number } {
  const fresh = join(dirname(dbPath), "players.world-switch.db");
  for (const s of ["", "-wal", "-shm", "-journal"]) rmSync(fresh + s, { force: true }); // a half-built one from a stopped run
  new PlayerDatabase(fresh).close();
  const keptAccounts = keepAccounts(dbPath, fresh); // first: the host tables then keep their rows for these accounts
  const kept = keepLiveHostData(dbPath, fresh, now);
  // keepLiveHostData closes the target, as a restore needs (restore.mjs opens the game again once it checks out). Nothing
  // does that after a switch, so the game stays open or closed as it was (O33 live pass: it booted closed to every player).
  const f = new Database(fresh, { fileMustExist: true });
  try {
    if (!closed) f.prepare("DELETE FROM server_settings WHERE key = ?").run(MAINTENANCE_ON_KEY);
    f.prepare("INSERT OR REPLACE INTO server_settings (key, value, updated_at) VALUES (?, ?, ?)").run(LAST_RESET_KEY, resetId, now.toISOString());
  } finally {
    f.close();
  }
  toRollbackJournal(fresh);
  return { fresh, keptAccounts, ...kept };
}

export { LAST_RESET_KEY };

/** A new folder under world-switch/ for what this run puts aside: a run stopped in the same second keeps its own. */
export function newAsideDir(folder: string, now: Date): { rel: string; aside: string } {
  let rel = worldSwitchDir(now);
  for (let n = 2; existsSync(join(folder, rel)); n++) rel = `${worldSwitchDir(now)}-${n}`;
  const aside = join(folder, rel);
  mkdirSync(aside, { recursive: true, mode: 0o700 });
  return { rel, aside };
}

/**
 * Put `fresh` (one file, no sidecar) in players.db's place; the old file stays in `aside`. players.db is never missing: the old
 * file gets its second name in `aside` first, then one rename puts the fresh one over the old name. The old WAL is emptied
 * into the file before its sidecars move, so the old file alone is whole, and a leftover WAL is never read into the fresh one.
 */
export function swapPlayersDb(dbPath: string, fresh: string, aside: string): string[] {
  playersStopped(dbPath);
  const name = basename(dbPath);
  try {
    linkSync(dbPath, join(aside, name));
  } catch {
    copyFileSync(dbPath, join(aside, name)); // a file system without hard links
  }
  const moved = [name];
  try {
    for (const s of ["-wal", "-shm"]) {
      if (!existsSync(dbPath + s)) continue;
      renameSync(dbPath + s, join(aside, name + s));
      moved.push(name + s);
    }
    renameSync(fresh, dbPath);
  } catch (err) {
    rmSync(join(aside, name), { force: true }); // the old file is still in place: no second name for the live one
    throw err;
  }
  syncPath(dirname(dbPath));
  return moved;
}

/**
 * The account-level tables a switch carries over: who the player is and how they sign in, nothing their old character
 * earned. Each is keyed by `account_id` (invites by `used_by_account`).
 */
export const WORLD_SWITCH_ACCOUNT_TABLES: readonly { table: string; column: string }[] = [
  { table: "account_settings", column: "account_id" }, // the client settings shared by an account's characters
  { table: "chat_ignores", column: "account_id" }, // who the player ignores
  { table: "session_tokens", column: "account_id" },
  { table: "device_logins", column: "account_id" },
  { table: "email_tokens", column: "account_id" },
  { table: "email_codes", column: "account_id" },
  { table: "player_push", column: "account_id" },
  { table: "invites", column: "used_by_account" },
];
/** Account columns that hold the old game's progress (legacy copies of char_slots' kept record; ADR-0027's time bank). */
const OLD_GAME_ACCOUNT_COLUMNS: Record<string, unknown> = {
  kept_exp_billions: null, kept_exp_remainder: null, kept_evil: null, permanent_settings: null, offline_bank_sec: 0,
};

/**
 * Copy the human accounts (not the server's bot accounts: their bots belong to the old world) and their sign-in tables
 * from `livePath` into the fresh `target`, with the old game's progress columns cleared. Only the columns both files have
 * are copied; AUTOINCREMENT carries on past the live ids, so a new account never reuses an old one's id. One transaction.
 */
export function keepAccounts(livePath: string, target: string): number {
  const live = new Database(livePath, { readonly: true, fileMustExist: true });
  try {
    const db = new Database(target, { fileMustExist: true });
    try {
      const cols = (d: Database.Database, t: string) => (d.prepare("SELECT name FROM pragma_table_info(?)").all(t) as { name: string }[]).map((c) => c.name);
      const copy = (table: string, where: string) => {
        const theirs = new Set(cols(db, table));
        const both = cols(live, table).filter((c) => theirs.has(c));
        if (!both.length) return 0;
        const list = both.map((c) => `"${c}"`).join(", ");
        const put = db.prepare(`INSERT INTO "${table}" (${list}) VALUES (${both.map((c) => `@${c}`).join(", ")})`);
        const rows = live.prepare(`SELECT ${list} FROM "${table}" WHERE ${where}`).all() as Record<string, unknown>[];
        for (const r of rows) put.run(table === "accounts" ? { ...r, ...pick(OLD_GAME_ACCOUNT_COLUMNS, both) } : r);
        return rows.length;
      };
      const human = cols(live, "accounts").includes("is_bot") ? "is_bot = 0" : "1";
      const kept = `IN (SELECT id FROM accounts WHERE ${human})`;
      let n = 0;
      db.transaction(() => {
        n = copy("accounts", human);
        for (const { table, column } of WORLD_SWITCH_ACCOUNT_TABLES) {
          if (!cols(live, table).includes(column)) continue;
          // an invite used by a bot account stays used, unlinked (its account is not carried)
          // an ignored bot account is not carried, so neither is that line of a player's ignore list
          copy(table, table === "invites" ? "1" : `"${column}" ${kept}${table === "chat_ignores" ? ` AND ignored_account_id ${kept}` : ""}`);
          if (table === "invites") db.prepare(`UPDATE invites SET used_by_account = NULL WHERE used_by_account IS NOT NULL AND used_by_account NOT IN (SELECT id FROM accounts)`).run();
        }
        const seq = live.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'accounts'").get() as { seq: number } | undefined;
        if (seq) {
          const changed = db.prepare("UPDATE sqlite_sequence SET seq = MAX(seq, ?) WHERE name = 'accounts'").run(seq.seq).changes;
          if (!changed) db.prepare("INSERT INTO sqlite_sequence (name, seq) VALUES ('accounts', ?)").run(seq.seq);
        }
      })();
      return n;
    } finally {
      db.close();
    }
  } finally {
    live.close();
  }
}

function pick(o: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(o).filter(([k]) => keys.includes(k)));
}

export interface MakeLiveResult {
  /** "keep": players.db carried over as it was; "fresh": the s614 reset (resetForNewWorld). */
  characters: MakeLiveCharacters;
  /** The backup's file name (in the backup folder; `.db.age` when local encryption is on). */
  backup: string;
  accounts: number;
  players: number;
  /** Accounts in the live players.db afterwards (bot accounts too when the characters are kept: their bots are kept). */
  keptAccounts: number;
  /** Characters kept (0 on "fresh"). */
  keptPlayers: number;
  /** "fresh" only: what keepLiveHostData carried into the fresh file. */
  settings?: number;
  rows?: number;
  tables?: number;
  /** Saved holds the new world lacks that the old live world lacked too: already dangling, reported, not refused. */
  danglingHolds?: string[];
  /** Where the old files went, relative to the db folder. */
  movedTo: string;
  moved: string[];
  /** The world made live (its folder under worlds/ is gone: its files are the live ones now). */
  world: string;
  /** The old live world's new id under worlds/ (undefined when there was no live content.db). */
  keptAs: string | undefined;
  /** Its name in the list of worlds (its own, or formerLiveName). */
  keptName: string | undefined;
}

/**
 * What happens to the characters when a world is made live (SYS-platform-beta/console-make-world-live), decided from the data,
 * never chosen (content/lineage.ts):
 *  - "keep" (owner s824): the world is a copy of the live one (one lineage). Players keep their characters: the backup is
 *    still taken first, players.db stays as it is, only the content changes. A save that holds a record the copy lacks is
 *    handled as a publish and an import already handle it, nothing new: a record the copy deleted with a named replacement
 *    (ADR-0034 rule 4, kept in the copy's history) is swapped at that character's next login (player/contentReconcile.ts);
 *    any other record a save holds (a room a character stands in, an item one carries) and the copy lacks refuses the
 *    switch before anything moves, as an import refuses (content/importWorld.ts missingHolds), unless the live world lacks it
 *    too (already dangling: reported, not refused).
 *  - "fresh" (owner s614): any other world, including one whose lineage cannot be shown. Back up, accounts stay, every
 *    character starts fresh (resetForNewWorld).
 */
export const MAKE_LIVE_CHARACTERS = ["keep", "fresh"] as const satisfies readonly MakeLiveCharacters[];

/** What making world `id` live does to the characters (the Worlds card asks before it confirms). */
export function makeLiveCharactersFor(liveDb: string, worldContentDb: string): MakeLiveCharacters {
  return charactersFor(existsSync(liveDb) ? lineageOf(liveDb) : null, lineageOf(worldContentDb));
}

/**
 * SYS-platform-beta/console-make-world-live (ADR-0035 rule 2): make world `id` (`<db folder>/worlds/<id>/`) the live one. A
 * world switch; the characters are kept or start fresh by MAKE_LIVE_CHARACTERS. Then world `id`'s content.db, editor.db and
 * play counts take the live places, and the old live world's go to `worlds/<new id>/` (named for its world name), so it stays
 * a world the editor opens and can be made live again. The old players.db (on "fresh") and the publish backups (the old
 * world's undo points) go to `world-switch/<stamp>/`. `characters`, when given, is what the caller showed the sysop: a world
 * that would do the other refuses. Runs with the game server stopped. Everything that can refuse is checked before anything moves,
 * and the moves are one list (admin/switchJournal.ts): a switch killed at any point is off, or finished at the next start.
 */
export async function makeWorldLive(o: {
  dbPath: string; contentDb: string; world: string; backupDir: string; now: Date; build: string | undefined; characters?: MakeLiveCharacters;
}): Promise<MakeLiveResult> {
  if (o.characters !== undefined && !MAKE_LIVE_CHARACTERS.includes(o.characters)) {
    throw new Error(`Characters are kept or start fresh when a world is made live, not ${String(o.characters)}.`);
  }
  const left = finishSwitch(o.dbPath)?.result as MakeLiveResult | undefined;
  if (left?.world === o.world) return left;
  const folder = dirname(o.contentDb);
  const home: WorldHome = { liveDb: o.contentDb, dir: folder };
  if (o.world === LIVE_WORLD) throw new Error("That world is already the live one.");
  const target = worldDb(home, o.world);
  if (!target || !existsSync(target)) throw new Error(`There is no world ${o.world} on this server.`);
  // The editor may have it open in the console: a held read comes back busy, so nothing moves under it.
  const probe = new Database(target, { fileMustExist: true, timeout: 0 });
  try {
    const [r] = probe.pragma("wal_checkpoint(TRUNCATE)") as { busy: number }[];
    if (r?.busy) throw new Error(`World ${o.world} is in use. Close it in the editor, then try again.`);
  } finally {
    probe.close();
  }
  const characters = makeLiveCharactersFor(o.contentDb, target);
  if (o.characters !== undefined && o.characters !== characters) {
    throw new Error(characters === "keep"
      ? `World ${o.world} is a copy of the live world, so its characters would be kept, not started fresh. Nothing was changed; check the world again.`
      : `World ${o.world} is not a copy of the live world, so every character would start fresh. Nothing was changed; check the world again.`);
  }
  let keepName: string | undefined;
  if (existsSync(o.contentDb)) {
    const s = ContentStore.open(o.contentDb, { readonly: true });
    try { keepName = liveWorldName(s.worldName()) ?? formerLiveName(o.now); } finally { s.close(); }
  }
  const next = ContentStore.open(target, { readonly: true });
  let staleName: boolean; // "Live world until <date>" is not true of a world put back live
  try { staleName = next.worldName() !== null && liveWorldName(next.worldName()) === null; } finally { next.close(); }
  const keptAs = keepName === undefined ? undefined : newWorldId(home, keepName);

  const { steps, result } = characters === "keep" ? await keepCharacters(o, target) : await freshCharacters(o);
  const kept = keptAs === undefined ? undefined : join(folder, "worlds", keptAs, "content.db");
  const old = moveOldWorld(o, (f) => join(dirname(o.dbPath), result.movedTo, f), kept);
  const r: MakeLiveResult = { ...result, moved: [...result.moved, ...old.moved], world: o.world, keptAs, keptName: keepName };
  runSwitch(o.dbPath, [
    ...steps,
    ...old.steps,
    ...moves(worldFiles(target, o.contentDb)).steps,
    ...(staleName ? [{ op: "name", db: o.contentDb, name: null } as const] : []),
    { op: "remove", path: dirname(target) },
    ...(kept === undefined ? [] : [{ op: "name", db: kept, name: keepName! } as const]), // so the editor's list shows it
  ], r);
  return r;
}

/** What happens to the players in a switch: its steps, made ready with nothing moved yet. */
interface SwitchPart<R> { steps: SwitchStep[]; result: R }
type MakeLivePart = Omit<MakeLiveResult, "world" | "keptAs" | "keptName">;

/** "fresh": the owner's s614 switch rule: the backup, a fresh players.db built beside the live one, and the two changing places. */
async function freshCharacters(o: SwitchOpts): Promise<SwitchPart<MakeLivePart & WorldSwitchResult>> {
  if (!existsSync(o.dbPath)) throw new Error("There is no players.db yet, so there are no players to reset.");
  playersStopped(o.dbPath);
  const counts = rowCounts(o.dbPath);
  const { backup, wasClosed } = await backupFirst(o, `reset ${counts.accounts} account(s), ${counts.players} character(s) for a new world`);
  const { fresh, ...kept } = freshPlayersFile(o.dbPath, o.now, wasClosed, randomUUID());
  const { rel, aside } = newAsideDir(dirname(o.dbPath), o.now);
  playersStopped(o.dbPath); // the old WAL goes into the file: the old file alone is whole, and no WAL is left for the fresh one
  const name = basename(o.dbPath);
  const side = moves(["-wal", "-shm"].map((s): [string, string] => [o.dbPath + s, join(aside, name + s)]));
  return {
    steps: [{ op: "keep", from: o.dbPath, to: join(aside, name) }, ...side.steps, { op: "move", from: fresh, to: o.dbPath }],
    result: { characters: "fresh", backup, ...counts, ...kept, keptPlayers: 0, movedTo: rel, moved: [name, ...side.moved] },
  };
}

/**
 * "keep" (owner s824): check the saves against the copy (MAKE_LIVE_CHARACTERS), back up, players.db stays where and as it is:
 * there is no step for the players.
 */
async function keepCharacters(o: SwitchOpts, target: string): Promise<SwitchPart<MakeLivePart>> {
  if (!existsSync(o.dbPath)) throw new Error("There is no players.db yet, so there are no characters to keep.");
  playersStopped(o.dbPath);
  const savedUse = savedUseFor(o.dbPath, o.contentDb);
  const next = ContentStore.open(target, { readonly: true });
  let missing: string[] = [];
  let dangling: string[] = [];
  try {
    const deletes = loadContentDeletes(next);
    const nextHas = (k: ContentKind, id: string) => next.has(k, id) || deletes.deleted(k, id) !== undefined;
    missing = savedUse ? missingHolds(savedUse, nextHas) : [];
    if (missing.length && existsSync(o.contentDb)) {
      const live = ContentStore.open(o.contentDb, { readonly: true });
      try {
        dangling = missingHolds(savedUse!, (k, id) => nextHas(k, id) || live.has(k, id));
      } finally {
        live.close();
      }
      const d = new Set(dangling);
      missing = missing.filter((m) => !d.has(m));
    }
  } finally {
    next.close();
  }
  if (missing.length) {
    throw new Error(
      `The saved game holds ${missing.length} record(s) this world lacks: ${missing.slice(0, 5).join(", ")}` +
        `${missing.length > 5 ? `, and ${missing.length - 5} more` : ""}. Put them back in the world, or delete them there with a replacement, then try again. Nothing was changed.`,
    );
  }
  const counts = rowCounts(o.dbPath);
  const { backup } = await backupFirst(o, `kept ${counts.accounts} account(s), ${counts.players} character(s) for a copy of the live world`);
  const { rel } = newAsideDir(dirname(o.dbPath), o.now);
  return {
    steps: [],
    result: {
      characters: "keep", backup, accounts: counts.accounts, players: counts.players, keptAccounts: counts.accounts, keptPlayers: counts.players,
      ...(dangling.length ? { danglingHolds: dangling } : {}), movedTo: rel, moved: [],
    },
  };
}
