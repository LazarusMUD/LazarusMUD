/**
 * SYS-platform-beta/backups — scheduled local SQLite online backups and the check a restore relies on.
 *
 * `backupNow` writes `players-<UTC stamp>.db` into the backup directory with SQLite's online backup (the server keeps
 * serving), then keeps the newest `keep` files. `verifyBackup` opens a backup read-only and reports
 * `PRAGMA integrity_check`, the schema version and the row counts an operator compares before restoring. Restore itself
 * is a file copy with the engine stopped (platform-beta.md, "Backups and restore").
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import * as age from "age-encryption";
import Database from "better-sqlite3";
import { ADMIN_CANCELLED, PlayerDatabase, SCHEMA_VERSION, WORLD_SNAPSHOT_REVISION_KEY } from "../data/database.js";
import { CONTENT_SCHEMA_VERSION } from "../content/store.js";
import { EDITOR_SIDECARS, copyEditorDb, editorTwinName } from "../content/worldFiles.js";
import { MAINTENANCE_CLOSE_AT_KEY, MAINTENANCE_ON_KEY, MAINTENANCE_SINCE_KEY, MAINTENANCE_TEXT_KEY, cleanMaintenanceText } from "./maintenance.js";

// A backup is plain (`.db`) or, with the backups on this computer encrypted (backup-local-encrypt-option), `.db.age`.
const NAME = /^players-\d{8}T\d{6}Z\.db(\.age)?$/;
const PLAIN_NAME = /^players-\d{8}T\d{6}Z\.db$/;

/** `players-20261018T171500Z.db` for `at`. */
export function backupName(at: Date): string {
  return `players-${at.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z")}.db`;
}

/**
 * SYS-platform-beta/reset-world: a backup never takes another's place. The boot that resets the world backs up the old game, and
 * the boot's own backup of the new one may follow in the same second: it gets the next free second.
 */
function freeBackupName(dir: string, at: Date): string {
  for (let ms = at.getTime(); ; ms += 1000) {
    const name = backupName(new Date(ms));
    if (!existsSync(join(dir, name)) && !existsSync(join(dir, `${name}.age`))) return name;
  }
}

// --- s334 SYS-platform-beta/backup-schedule-console: the schedule is set from the console (owner s325) ---------------------
// One timer makes the backups. What stays: the newest `keep`, plus (tiers, off by default) the newest backup of each of the
// last `daily` UTC days and of each of the last `weekly` UTC weeks (weeks start on Monday). engine.env's BACKUP_INTERVAL_MIN
// and BACKUP_KEEP are the starting values until the console saves its own; a cleared value goes back to them.

/** How often backups run and which ones stay. */
export interface BackupSchedule {
  intervalMin: number;
  keep: number;
  daily: number;
  weekly: number;
}
export type BackupScheduleField = keyof BackupSchedule;
/** server_settings keys for the console's saved schedule. */
export const BACKUP_SCHEDULE_KEYS: Record<BackupScheduleField, string> = {
  intervalMin: "backup_interval_min", keep: "backup_keep", daily: "backup_daily_keep", weekly: "backup_weekly_keep",
};
/** The values the console accepts, [low, high] whole numbers. */
export const BACKUP_SCHEDULE_LIMITS: Record<BackupScheduleField, readonly [number, number]> = {
  intervalMin: [5, 1440], keep: [1, 1000], daily: [0, 366], weekly: [0, 520],
};

/**
 * The schedule before the console sets one: one backup an hour, 48 kept, no tiers. SYS-platform-beta/console-settings:
 * the console is the only home; a first boot copies engine.env's old BACKUP_INTERVAL_MIN/BACKUP_KEEP once (envSeed.ts).
 */
export const DEFAULT_BACKUP_SCHEDULE: Readonly<BackupSchedule> = Object.freeze({ intervalMin: 60, keep: 48, daily: 0, weekly: 0 });

/** The schedule in force: the console's saved values over the defaults. A bad saved value is ignored. */
export function backupSchedule(settings: Record<string, string>, defaults: BackupSchedule): BackupSchedule {
  const out = { ...defaults };
  for (const f of Object.keys(BACKUP_SCHEDULE_KEYS) as BackupScheduleField[]) {
    const raw = settings[BACKUP_SCHEDULE_KEYS[f]];
    const [lo, hi] = BACKUP_SCHEDULE_LIMITS[f];
    if (raw !== undefined && /^\d+$/.test(raw) && Number(raw) >= lo && Number(raw) <= hi) out[f] = Number(raw);
  }
  return out;
}

/** The console's field names, as the sysop reads them in an error. */
const FIELD_WORDS: Record<BackupScheduleField, string> = {
  intervalMin: "Backup Interval", keep: "Recent Backups", daily: "Daily Backups", weekly: "Weekly Backups",
};

/** Save part of the schedule (null = back to the default). Throws a plain-words error on a bad value; saves nothing then. */
export function saveBackupSchedule(db: PlayerDatabase, change: Partial<Record<BackupScheduleField, number | null>>): void {
  for (const [f, v] of Object.entries(change) as [BackupScheduleField, number | null | undefined][]) {
    if (!(f in BACKUP_SCHEDULE_KEYS)) throw new Error(`There is no backup setting called ${f}.`);
    if (v === null || v === undefined) continue;
    const [lo, hi] = BACKUP_SCHEDULE_LIMITS[f];
    if (!Number.isInteger(v) || v < lo || v > hi) throw new Error(`${FIELD_WORDS[f]} must be a whole number from ${lo} to ${hi}.`);
  }
  for (const [f, v] of Object.entries(change) as [BackupScheduleField, number | null | undefined][]) {
    if (v !== undefined) db.settings.setServerSetting(BACKUP_SCHEDULE_KEYS[f], v === null ? null : String(v));
  }
}

/** Monday 00:00 UTC of `d`'s week, as a day key. */
function weekKey(d: Date): string {
  const monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7)));
  return monday.toISOString().slice(0, 10);
}

/** Of `names` (backup file names), the ones the schedule keeps. */
export function backupsToKeep(names: readonly string[], s: Pick<BackupSchedule, "keep" | "daily" | "weekly">): Set<string> {
  const newestFirst = names.filter((f) => NAME.test(f)).sort().reverse();
  const kept = new Set(newestFirst.slice(0, s.keep));
  const tier = (count: number, key: (d: Date) => string): void => {
    const seen = new Set<string>();
    for (const f of newestFirst) {
      if (seen.size >= count) break;
      const k = key(backupTime(f));
      if (seen.has(k)) continue;
      seen.add(k);
      kept.add(f); // the newest backup of that day or week
    }
  };
  tier(s.daily, (d) => d.toISOString().slice(0, 10));
  tier(s.weekly, weekKey);
  return kept;
}

/**
 * What a backup copy is stamped with: the engine build that made it and the content store whose world it ran on. Both keys
 * are required, so no caller can leave the stamp out (SYS-platform-beta/editor-backup-now-names-world: the manual
 * `backup now` once passed neither, and its backups named no world). A server builds it with `backupStamp`
 * (content/serverLoad.ts); undefined = no build id / no content store (a JSON world), and nothing is written for it.
 */
export interface BackupStamp { build: string | undefined; contentDb: string | undefined }

/**
 * Back up `db` into `dir` now, then prune by the schedule (a number = keep the newest that many). Returns the new file's path.
 * SYS-platform-beta/console-backup-restore: `stamp.build` (the engine's BUILD_ID) is written into the copy, never the live DB.
 */
export async function backupNow(db: PlayerDatabase, dir: string, at: Date, keep: number | Pick<BackupSchedule, "keep" | "daily" | "weekly">,
  stamp: BackupStamp): Promise<string> {
  const { build, contentDb } = stamp;
  mkdirSync(dir, { recursive: true });
  clearStaleParts(dir);
  const path = join(dir, freeBackupName(dir, at));
  // backup-partial-file-blocks-offhost: written and stamped under a hidden temp name, renamed whole, so a crash partway
  // never leaves a file the Backup list, the twins or backup-offhost.sh --plain take for a backup
  const tmp = join(dir, `.${basename(path)}.part`);
  for (const f of [tmp, `${tmp}-journal`]) rmSync(f, { force: true });
  await db.backupTo(tmp);
  toRollbackJournal(tmp);
  if (build) stampBackupBuild(tmp, build);
  // editor-content-offhost-backup: the world this save ran on, snapshotted when it changed, named in the copy
  const snap = contentDb ? await snapshotContent(contentDb, dir) : null;
  if (snap) stampBackupSetting(tmp, BACKUP_CONTENT_KEY, snap);
  renameSync(tmp, path);
  pruneBackups(dir, keep);
  return path;
}

/** A temp file older than this is a crash's leftover; a younger one may be another backup still writing (the CLI's). */
// cap: engineering stale partial backup age
export const STALE_PART_MS = 3600_000;
const PART_NAME = /^\.(?:players|content)-.*\.part(?:-journal|\.json)?$/;

/** backup-partial-file-blocks-offhost: delete the `.part` files (and their journals/reports) a crash left here and in offhost/. */
function clearStaleParts(dir: string): void {
  const now = Date.now(); // file times are wall-clock times, so the age is too
  for (const d of [dir, join(dir, OFFHOST_DIR)]) {
    if (!existsSync(d)) continue;
    for (const f of readdirSync(d)) {
      if (!PART_NAME.test(f)) continue;
      const p = join(d, f);
      if (now - statSync(p).mtimeMs > STALE_PART_MS) rmSync(p, { force: true });
    }
  }
}

// --- SYS-platform-beta/editor-content-offhost-backup (ADR-0033 rule 7: players.db and content.db are a pair) -------------
// content.db (about 60 MB with its history) changes only at a publish or an import, so it is not copied with every players
// backup. Each backup names the world it ran on (server_settings `backup.content` = the snapshot's file name), and a
// snapshot `content-r<rev>-<hash12>.db` is written beside the backups only when no snapshot of that content exists yet
// (SQLite's online backup, so the game keeps running). The encrypted twins and the off-host copy carry the snapshots like
// the backups. Snapshots are pruned to the ones a kept backup names plus the newest CONTENT_SNAPSHOTS_KEEP. The publish's
// own `*.pre-publish.db` backups (content/drafts.ts) are separate and stay on this computer.

/** server_settings key in a backup copy: the content snapshot (file name) of the world the save ran on. */
export const BACKUP_CONTENT_KEY = "backup.content";
const CONTENT_NAME = /^content-r\d+-[0-9a-f]{12}\.db$/;
const CONTENT_AGE_NAME = /^content-r\d+-[0-9a-f]{12}\.db\.age$/;
// editor-addon-move M2: each snapshot has an editor twin `editor-r<rev>-<hash12>.db` (the world's editor.db, written with
// the snapshot), sealed, carried off-host, staged and pruned with it. A world no M2 build opened in the editor has none:
// its rows are still in the snapshot's content store, and the first open copies them out.
const EDITOR_SNAP_NAME = /^editor-r\d+-[0-9a-f]{12}\.db$/;
const EDITOR_SNAP_AGE_NAME = /^editor-r\d+-[0-9a-f]{12}\.db\.age$/;
/** True for a snapshot's editor twin (plain or encrypted). */
export function isEditorSnapshotName(name: string): boolean {
  return EDITOR_SNAP_NAME.test(name) || EDITOR_SNAP_AGE_NAME.test(name);
}
const snapshotAge = (f: string): boolean => CONTENT_AGE_NAME.test(f) || EDITOR_SNAP_AGE_NAME.test(f);
/** The editor twin staged beside CONTENT_STAGED when the backup's world is taken and its snapshot has one. */
export const EDITOR_STAGED = "editor-staged.db";

/** Snapshots kept beyond the ones a kept backup names (a publish, then a revert: both stay at hand). */
// cap: storage content snapshots kept
export const CONTENT_SNAPSHOTS_KEEP = 3;

/** `content-r12-0123456789ab.db` for revision 12, content hash 0123456789ab... */
export function contentSnapshotName(rev: number, hash: string): string {
  return `content-r${rev}-${hash.slice(0, 12).toLowerCase()}.db`;
}

/** True for a content snapshot's file name (plain or encrypted). */
export function isContentSnapshotName(name: string): boolean {
  return CONTENT_NAME.test(name) || CONTENT_AGE_NAME.test(name);
}

/** The revision and content hash of a content store (read-only); null when it has no hash or cannot be read. */
export function contentIdentity(path: string): { rev: number; hash: string } | null {
  if (!existsSync(path)) return null;
  try {
    const db = new Database(path, { readonly: true, fileMustExist: true });
    try {
      const get = (key: string) => (db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | undefined)?.value ?? null;
      const hash = get("content_hash");
      if (!hash || !/^[0-9a-f]{12,}$/i.test(hash)) return null;
      return { rev: Number(get("revision") ?? 0), hash };
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

/**
 * SYS-platform-beta/editor-restore-take-world-game-data: the game data a content store was imported from (its
 * `importedFrom()` fingerprint, read-only); null when it names none or cannot be read.
 */
export function contentSourceOf(path: string): string | null {
  try {
    const db = new Database(path, { readonly: true, fileMustExist: true });
    try {
      return (db.prepare("SELECT value FROM meta WHERE key = 'source_fingerprint'").get() as { value: string } | undefined)?.value ?? null;
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

/**
 * Snapshot the live content store into `dir` unless a snapshot of the same content is there already (plain or encrypted).
 * Returns the snapshot's plain file name, or null when there is no content store (a JSON-sourced world) or it has no hash.
 */
export async function snapshotContent(contentDb: string, dir: string): Promise<string | null> {
  const id = contentIdentity(contentDb);
  if (!id) return null;
  const name = contentSnapshotName(id.rev, id.hash);
  const path = join(dir, name);
  if (existsSync(path) || existsSync(`${path}.age`)) {
    snapshotEditor(contentDb, dir, name);
    return name;
  }
  const tmp = join(dir, `.${name}.part`);
  rmSync(tmp, { force: true });
  const src = new Database(contentDb, { readonly: true, fileMustExist: true });
  try {
    await src.backup(tmp);
  } finally {
    src.close();
  }
  toRollbackJournal(tmp);
  // a publish between reading the hash and the copy: the copy holds the newer world, so name it by what it holds
  const got = contentIdentity(tmp);
  const finalName = got ? contentSnapshotName(got.rev, got.hash) : name;
  renameSync(tmp, join(dir, finalName));
  snapshotEditor(contentDb, dir, finalName);
  return finalName;
}

export const EDITOR_FILE_DAMAGED = "The world editor's file (editor.db) is damaged, so the backup could not be made.";
/** The snapshot's editor twin, written once (as the snapshot is) when the world has an editor.db and the twin is not here. */
function snapshotEditor(contentDb: string, dir: string, snapshot: string): void {
  const twin = join(dir, editorTwinName(snapshot)!);
  if (existsSync(twin) || existsSync(`${twin}.age`)) return;
  const tmp = join(dir, `.${basename(twin)}.part`);
  try {
    if (copyEditorDb(contentDb, tmp)) renameSync(tmp, twin);
  } catch (err) {
    rmSync(tmp, { force: true });
    // SQLite's own words name no file, and this one is not the players' (SYS-platform-beta/reset-world: it stops a reset too)
    if (/^SQLITE_(NOTADB|CORRUPT)/.test((err as { code?: string }).code ?? "")) throw new Error(EDITOR_FILE_DAMAGED, { cause: err });
    throw err;
  }
}

/** Of the content snapshots in `dir` (plain names), the ones to keep: every one a kept backup names, plus the newest few. */
export function contentSnapshotsToKeep(snapshots: readonly { name: string; mtimeMs: number }[], named: ReadonlySet<string>, keep = CONTENT_SNAPSHOTS_KEEP): Set<string> {
  const kept = new Set([...snapshots].sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, keep).map((s) => s.name));
  for (const s of snapshots) if (named.has(s.name)) kept.add(s.name);
  return kept;
}

/** The content snapshot a plain backup names, or null (an older backup, an encrypted one with no report, unreadable). */
export function backupContentName(path: string): string | null {
  if (path.endsWith(".age")) return readSealedReport(path)?.content ?? null;
  try {
    const db = new Database(path, { readonly: true, fileMustExist: true });
    try {
      return (db.prepare("SELECT value FROM server_settings WHERE key = ?").get(BACKUP_CONTENT_KEY) as { value: string } | undefined)?.value ?? null;
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

// --- SYS-platform-beta/editor-restore-content-pairing (owner s572) ------------------------------------------------------
// A restore puts players.db back. When the backup ran on another world than the live one, the sysop picks: keep the live
// world (the default, and the only way before this row) or take the backup's world (its content snapshot goes back as
// content.db too). Same world: nothing to ask. Decided here only; deploy/restore.mjs and the console show it.

/** A world as a restore shows it: its revision, the first 12 hex of its content hash, and the snapshot name. */
export interface WorldId { rev: number; hash: string; name: string }
/** What a restore of one backup does with the world. `ask` = the sysop picks; `canTake` = the backup's world is here to take. */
export interface RestorePairing { kind: "same" | "other" | "unknown"; ask: boolean; canTake: boolean; backup: WorldId | null; live: WorldId | null }
/** The sysop's pick for an "other" pairing; "keep" is the default. */
export type RestoreWorld = "keep" | "backup";
/** The content store `backup stage --world backup` writes beside the staged players file. */
export const CONTENT_STAGED = "content-staged.db";

/** The revision and short hash in a snapshot's name, or null for any other name. */
export function parseContentSnapshotName(name: string): WorldId | null {
  const m = /^content-r(\d+)-([0-9a-f]{12})\.db$/.exec(name);
  return m ? { rev: Number(m[1]), hash: m[2], name } : null;
}

/**
 * The pairing of a backup that names snapshot `named` (null: names none) with the live world `live` (null: no content
 * store). Same content hash = same world, whatever the revision numbers; any other hash is another world, including the
 * same world at another revision. Unknown asks nothing and keeps the live world, as every restore did before this row.
 */
export function restorePairing(named: string | null, live: { rev: number; hash: string } | null, snapshotHere: boolean): RestorePairing {
  const backup = named ? parseContentSnapshotName(named) : null;
  const liveId = live ? { rev: live.rev, hash: live.hash.slice(0, 12).toLowerCase(), name: contentSnapshotName(live.rev, live.hash) } : null;
  if (!backup || !liveId) return { kind: "unknown", ask: false, canTake: false, backup, live: liveId };
  if (backup.hash === liveId.hash) return { kind: "same", ask: false, canTake: false, backup, live: liveId };
  return { kind: "other", ask: true, canTake: snapshotHere, backup, live: liveId };
}

/** The pairing of backup `name` in `dir` with the live world `live` (null: no content store). */
export function backupPairing(dir: string, name: string, live: { rev: number; hash: string } | null): RestorePairing {
  const named = backupContentName(join(dir, name));
  return restorePairing(named, live, !!named && CONTENT_NAME.test(named) && existsSync(join(dir, named)));
}

/**
 * Copy the backup's world snapshot to CONTENT_STAGED and check it: whole, a content schema this build reads, and the world
 * its name says. Throws (nothing left staged) when it is not.
 */
function stageContent(dir: string, pairing: RestorePairing): string {
  const out = join(dir, CONTENT_STAGED);
  dropContentStaged(dir);
  if (pairing.kind === "same") throw new Error("The backup ran on the same world as the live game: there is no other world to take.");
  if (pairing.kind !== "other" || !pairing.backup) throw new Error("The backup does not say which world it ran on, so only the live world can be kept.");
  if (!pairing.canTake) throw new Error(`The backup's world (revision ${pairing.backup.rev}) is not on this computer, so only the live world can be kept.`);
  try {
    copyFileSync(join(dir, pairing.backup.name), out);
    toRollbackJournal(out);
    const db = new Database(out, { readonly: true, fileMustExist: true });
    let integrity: string, schema: number;
    try {
      integrity = String(db.pragma("integrity_check", { simple: true }));
      schema = db.pragma("user_version", { simple: true }) as number;
    } finally {
      db.close();
    }
    if (integrity !== "ok") throw new Error(`The backup's world file is damaged (integrity check: ${integrity.split("\n")[0]}).`);
    if (schema > CONTENT_SCHEMA_VERSION) throw new Error(`The backup's world was made by a newer version of the game (content schema ${schema}; this one runs ${CONTENT_SCHEMA_VERSION}).`);
    const got = contentIdentity(out);
    if (!got || got.rev !== pairing.backup.rev || got.hash.slice(0, 12).toLowerCase() !== pairing.backup.hash) {
      throw new Error(`The file ${pairing.backup.name} is not the world its name says. Only the live world can be kept.`);
    }
    // the editor twin, when the snapshot has one (none: the restore moves the live editor.db aside and the first open
    // copies the snapshot's own editor rows out)
    const twin = join(dir, editorTwinName(pairing.backup.name)!);
    if (existsSync(twin)) {
      const ed = join(dir, EDITOR_STAGED);
      copyFileSync(twin, ed);
      const e = new Database(ed, { readonly: true, fileMustExist: true });
      let ok: string;
      try {
        ok = String(e.pragma("integrity_check", { simple: true }));
      } finally {
        e.close();
      }
      if (ok !== "ok") throw new Error(`The backup's editor file is damaged (integrity check: ${ok.split("\n")[0]}).`);
    }
    return CONTENT_STAGED;
  } catch (err) {
    dropContentStaged(dir);
    throw err;
  }
}

/** Remove a staged content store and its sidecars (a staged copy, never the live content.db). */
export function dropContentStaged(dir: string): void {
  const out = join(dir, CONTENT_STAGED);
  for (const f of [out, `${out}-journal`, `${out}-wal`, `${out}-shm`]) rmSync(f, { force: true });
  for (const s of EDITOR_SIDECARS) rmSync(join(dir, EDITOR_STAGED) + s, { force: true });
}

/** Delete the content snapshots no kept backup names (beyond the newest few). Returns the plain names removed. */
export function pruneContentSnapshots(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const plainOf = (f: string) => f.replace(/\.age$/, "");
  const files = readdirSync(dir).filter(isContentSnapshotName);
  const byName = new Map<string, number>();
  for (const f of files) byName.set(plainOf(f), Math.max(byName.get(plainOf(f)) ?? 0, statSync(join(dir, f)).mtimeMs));
  const named = new Set<string>();
  for (const b of listBackups(dir)) {
    const c = backupContentName(join(dir, b));
    if (c) named.add(c);
  }
  const kept = contentSnapshotsToKeep([...byName].map(([name, mtimeMs]) => ({ name, mtimeMs })), named);
  const gone: string[] = [];
  for (const f of files) {
    if (kept.has(plainOf(f))) continue;
    rmSync(join(dir, f));
    rmSync(join(dir, `${f}.json`), { force: true });
    gone.push(f);
  }
  // an editor twin goes when its snapshot is not kept (gone, or never here)
  for (const f of readdirSync(dir).filter(isEditorSnapshotName)) {
    if (kept.has(`content${plainOf(f).slice("editor".length)}`)) continue;
    rmSync(join(dir, f));
    rmSync(join(dir, `${f}.json`), { force: true });
    gone.push(f);
  }
  return gone;
}

/** Open a content snapshot read-only and report it for its encrypted twin's check-when-made report. */
export function verifyContentSnapshot(path: string): BackupReport & { revision: number; hash: string | null } {
  const db = new Database(path, { readonly: true, fileMustExist: true });
  try {
    const integrity = (db.pragma("integrity_check", { simple: true }) as string) ?? "?";
    const schemaVersion = db.pragma("user_version", { simple: true }) as number;
    const get = (key: string) => (db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | undefined)?.value ?? null;
    return { integrity, schemaVersion, accounts: 0, players: 0, revision: Number(get("revision") ?? 0), hash: get("content_hash") };
  } finally {
    db.close();
  }
}

/** Delete the backups the schedule does not keep (a number = all but the newest that many). Other files are left alone. */
export function pruneBackups(dir: string, keep: number | Pick<BackupSchedule, "keep" | "daily" | "weekly">): string[] {
  const files = readdirSync(dir).filter((f) => NAME.test(f)).sort();
  const kept = backupsToKeep(files, typeof keep === "number" ? { keep, daily: 0, weekly: 0 } : keep);
  const gone = files.filter((f) => !kept.has(f));
  for (const f of gone) {
    rmSync(join(dir, f));
    rmSync(join(dir, `${f}.json`), { force: true }); // an encrypted one's check-when-made report
    rmSync(join(dir, `${f}-journal`), { force: true }); // backup-partial-file-blocks-offhost: an older build's crash leftover
  }
  pruneContentSnapshots(dir);
  return gone;
}

export interface BackupReport {
  integrity: string;
  schemaVersion: number;
  accounts: number;
  players: number;
}

/** Open `path` read-only and report what a restore would bring back. */
export function verifyBackup(path: string): BackupReport {
  const db = new Database(path, { readonly: true, fileMustExist: true });
  try {
    const integrity = (db.pragma("integrity_check", { simple: true }) as string) ?? "?";
    const schemaVersion = db.pragma("user_version", { simple: true }) as number;
    const count = (table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
    return { integrity, schemaVersion, accounts: count("accounts"), players: count("players") };
  } finally {
    db.close();
  }
}

/** backup-safety (audit gap 41): server_settings key for the last failed backup (`BackupFailure` JSON); a success clears it. */
export const BACKUP_FAILURE_KEY = "backup_last_failure";
/** backup-safety (audit gap 40): the file `deploy/backup-offhost.sh` writes in the backup folder after each copy off the host. */
export const OFFHOST_MARKER = ".offhost-last";

export interface BackupFailure {
  at: string;
  error: string;
}

/** Record a backup's outcome (scheduled or from the console/CLI): a failure is kept until the next success. */
export function recordBackupResult(db: PlayerDatabase, at: Date, error: string | null): void {
  db.settings.setServerSetting(BACKUP_FAILURE_KEY, error === null ? null : JSON.stringify({ at: at.toISOString(), error } satisfies BackupFailure));
}

/** The backups in `dir`, oldest first (names sort by time). Empty when the folder does not exist yet. */
export function listBackups(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => NAME.test(f)).sort();
}

/** The UTC time in a backup's name. */
export function backupTime(name: string): Date {
  const m = /^players-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z(?:\.db(?:\.age)?|-before-restore\.db)$/.exec(name);
  if (!m) throw new Error(`not a backup name: ${name}`);
  return new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`);
}

/** What the Server › Backups card in the console shows (audit gaps 40, 41). */
export interface BackupHealth {
  /** False when no backup folder is set: no automatic backups at all. */
  configured: boolean;
  intervalMin: number;
  keep: number;
  count: number;
  newest: string | null;
  newestAt: string | null;
  oldestAt: string | null;
  /** Minutes since the newest backup; null with none. */
  ageMin: number | null;
  /** No backup, or the newest is older than twice the interval (the card's red line). */
  stale: boolean;
  /** The last failed backup, when no backup has succeeded since. */
  failure: BackupFailure | null;
  /** When the backups were last copied off this computer (`deploy/backup-offhost.sh`); null = never. */
  offhostAt: string | null;
  /** Never copied off, not since the oldest of the newest `keep` backups here (the recent window), or late (below). */
  offhostStale: boolean;
  /** backup-pull-stale-alert (s538): the last copy off is over OFFHOST_LATE_H old. Every installed job (push or pull) runs
   *  daily, so this is one missed run plus slack: a job that silently stopped shows within a day and a half. */
  offhostLate: boolean;
}

/** A daily off-host job plus 12 h of slack (backup-pull-stale-alert, s538). */
export const OFFHOST_LATE_H = 36;

export function backupHealth(dir: string | undefined, intervalMin: number, keep: number, now: Date, failureRaw: string | undefined): BackupHealth {
  const files = dir ? listBackups(dir) : [];
  const newest = files.at(-1) ?? null;
  const newestAt = newest ? backupTime(newest) : null;
  const ageMin = newestAt ? Math.max(0, Math.floor((now.getTime() - newestAt.getTime()) / 60_000)) : null;
  let failure: BackupFailure | null = null;
  try { failure = failureRaw ? (JSON.parse(failureRaw) as BackupFailure) : null; } catch { failure = null; }
  let offhostAt: string | null = null;
  if (dir) {
    try {
      const raw = readFileSync(join(dir, OFFHOST_MARKER), "utf8").trim().split("\n")[0]!.trim();
      if (!Number.isNaN(Date.parse(raw))) offhostAt = new Date(raw).toISOString();
    } catch { offhostAt = null; }
  }
  const oldestAt = files.length ? backupTime(files[0]!) : null;
  const recent = files.slice(-Math.max(1, keep));
  const recentOldest = recent.length ? backupTime(recent[0]!) : null;
  const late = offhostAt !== null && now.getTime() - Date.parse(offhostAt) > OFFHOST_LATE_H * 3_600_000;
  return {
    configured: !!dir,
    intervalMin,
    keep,
    count: files.length,
    newest,
    newestAt: newestAt?.toISOString() ?? null,
    oldestAt: oldestAt?.toISOString() ?? null,
    ageMin,
    stale: ageMin === null || ageMin > 2 * intervalMin,
    failure,
    offhostAt,
    // s334: against the recent backups (the newest `keep`), so a long daily or weekly tier does not hide an old copy
    offhostStale: offhostAt === null || late || (recentOldest !== null && Date.parse(offhostAt) < recentOldest.getTime()),
    offhostLate: late,
  };
}

/** The accounts and players in the DB at `path` (opened read-only), to set beside a backup's counts. */
export function rowCounts(path: string): { accounts: number; players: number } {
  const db = new Database(path, { readonly: true, fileMustExist: true });
  try {
    const count = (table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
    return { accounts: count("accounts"), players: count("players") };
  } finally {
    db.close();
  }
}

// --- SYS-platform-beta/privacy-story: encrypted copies for off the host (owner s322) -----------------------------------------
// The engine keeps `<backup dir>/offhost/players-<stamp>Z.db.age`, an age-encrypted twin of every backup, and
// `deploy/backup-offhost.sh` copies that folder (not the plain one) off the computer. `decryptBackup` (CLI `backup decrypt`)
// or the standard `age -d -i <key>` reads one back.
//
// SYS-platform-beta/backup-identity-off-engine (owner pick A, s541): the sysop keeps the key; this computer keeps only its
// public half, `<backup dir>/../keys/backup-age-recipient.txt`. The console makes the key in the sysop's browser and sends
// only the public half (`setBackupRecipient`). A host from before keeps its key file `backup-age-key.txt` beside it until
// the sysop moves it off (`rekeyBackups`); at boot the engine writes the public half from it (`migrateBackupRecipient`).
// With no public half yet the twins wait: the plain backups go on, nothing is lost. A key reaches this code only as text
// a CLI process read on stdin (or the old key file), never the running engine.

export const OFFHOST_DIR = "offhost";
const AGE_NAME = /^players-\d{8}T\d{6}Z\.db\.age$/;
/** An X25519 age recipient (bech32, 62 characters). */
const RECIPIENT = /^age1[02-9ac-hj-np-z]{58}$/;

/** The old key file (hosts from before backup-identity-off-engine). New hosts never have one. */
export function backupKeyPath(dir: string): string {
  return join(dirname(dir), "keys", "backup-age-key.txt");
}

/** The public half of the sysop's backup key: all the engine needs to encrypt. */
export function backupRecipientPath(dir: string): string {
  return join(dirname(dir), "keys", "backup-age-recipient.txt");
}

/** The secret line of an age key file or a pasted key (`AGE-SECRET-KEY-1…`). Throws a plain-words error when there is none. */
export function parseIdentity(text: string): string {
  // anywhere in the text: a whole key file pasted into a one-line box arrives with its line breaks gone (s548 browser pass)
  const line = /AGE-SECRET-KEY-1[0-9A-Z]+/.exec(text)?.[0];
  if (!line) throw new Error("That is not a backup key. It starts with AGE-SECRET-KEY-.");
  return line;
}

/** The public half of a key (throws the plain-words error when it is not one). */
export async function identityRecipient(identity: string): Promise<string> {
  try {
    return await age.identityToRecipient(parseIdentity(identity));
  } catch {
    throw new Error("That is not a backup key. It starts with AGE-SECRET-KEY-.");
  }
}

/** The public half saved on this computer, or null when there is none yet. */
export function backupRecipient(dir: string): string | null {
  try {
    const line = readFileSync(backupRecipientPath(dir), "utf8").split("\n").map((l) => l.trim()).find((l) => RECIPIENT.test(l));
    return line ?? null;
  } catch {
    return null;
  }
}

/** Save the public half of the sysop's key (from the console, made in the browser). Checked by encrypting with it. */
export async function setBackupRecipient(dir: string, recipient: string): Promise<void> {
  const r = recipient.trim();
  if (!RECIPIENT.test(r)) throw new Error("That is not the public half of a backup key. It starts with age1.");
  const e = new age.Encrypter();
  e.addRecipient(r);
  await e.encrypt(new Uint8Array(1)); // throws on a malformed key
  const path = backupRecipientPath(dir);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.part`;
  writeFileSync(tmp, `# LazarusMUD backup key, public half (saved ${new Date().toISOString()}). The sysop keeps the key itself.\n${r}\n`, { mode: 0o600 });
  renameSync(tmp, path);
}

/** Boot (and before each encrypt): write the public half from the old key file when it is missing. True when it wrote it. */
export async function migrateBackupRecipient(dir: string): Promise<boolean> {
  if (backupRecipient(dir) || !existsSync(backupKeyPath(dir))) return false;
  await setBackupRecipient(dir, await identityRecipient(readFileSync(backupKeyPath(dir), "utf8")));
  return true;
}

/** Where the backup key is: none made yet, still on this computer (an old host), or kept by the sysop. */
export type BackupKeyState = "none" | "on-host" | "kept";

export function backupKeyState(dir: string): BackupKeyState {
  if (existsSync(backupKeyPath(dir))) return "on-host";
  return backupRecipient(dir) ? "kept" : "none";
}

/** The old key file's secret, for a CLI verb with no key on stdin. Null when this host has none. */
export function oldKeyIdentity(dir: string | undefined): string | null {
  if (!dir || !existsSync(backupKeyPath(dir))) return null;
  return parseIdentity(readFileSync(backupKeyPath(dir), "utf8"));
}

// The check-when-made report: before a backup is encrypted the engine checks the plain file and writes what it found beside
// the twin (`<twin>.json`), with the twin's SHA-256. Check, Details and the list read it without the key: "checked when it
// was made, unchanged since". Whether the sysop's key opens it is the Test key button and the restore drill.

export interface SealedReport extends BackupReport {
  build: string | null;
  /** editor-content-offhost-backup: a backup's content snapshot (file name); absent on older reports and on snapshots. */
  content?: string | null;
  checkedAt: string;
  sha256: string;
  recipient: string;
}

function reportPath(agePath: string): string {
  return `${agePath}.json`;
}

function sha256(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

/** The report beside an encrypted backup, or null (an older twin, made before the report). */
export function readSealedReport(agePath: string): SealedReport | null {
  try {
    return JSON.parse(readFileSync(reportPath(agePath), "utf8")) as SealedReport;
  } catch {
    return null;
  }
}

/** Encrypt the plain backup `plain` to `recipient` at `agePath` (atomic), checking it first and writing its report. */
async function sealTo(plain: string, agePath: string, recipient: string, at: Date, checkedFirst?: BackupReport): Promise<SealedReport> {
  const snapshot = CONTENT_NAME.test(basename(plain)) || EDITOR_SNAP_NAME.test(basename(plain));
  const checked = checkedFirst ?? (snapshot ? verifyContentSnapshot(plain) : verifyBackup(plain));
  const e = new age.Encrypter();
  e.addRecipient(recipient);
  const data = await e.encrypt(readFileSync(plain));
  const extra = snapshot ? {} : { content: backupContentName(plain) };
  const report: SealedReport = { ...checked, build: snapshot ? null : plainFacts(plain).build, ...extra, checkedAt: at.toISOString(), sha256: sha256(data), recipient };
  const tmp = join(dirname(agePath), `.${basename(agePath)}.part`);
  writeFileSync(tmp, data, { mode: 0o600 });
  writeFileSync(`${tmp}.json`, `${JSON.stringify(report)}\n`, { mode: 0o600 });
  renameSync(`${tmp}.json`, reportPath(agePath));
  renameSync(tmp, agePath); // the copy job never sees a half-written file
  return report;
}

/** Copy an encrypted backup and its report (atomic; the report first). */
function copySealed(from: string, to: string): void {
  const tmp = join(dirname(to), `.${basename(to)}.part`);
  if (existsSync(reportPath(from))) {
    copyFileSync(reportPath(from), `${tmp}.json`);
    renameSync(`${tmp}.json`, reportPath(to));
  }
  copyFileSync(from, tmp);
  renameSync(tmp, to);
}

/** Delete an encrypted backup and its report. */
function removeSealed(agePath: string): void {
  rmSync(agePath, { force: true });
  rmSync(reportPath(agePath), { force: true });
}

/**
 * Bring `<dir>/offhost/` level with the backups: encrypt each backup that has no `.age` twin yet, delete twins whose backup
 * was pruned. `waiting` counts the twins not made because there is no backup key yet.
 */
export async function syncOffhostCopies(dir: string, now: Date = new Date()): Promise<{ encrypted: number; removed: number; waiting: number; damaged: string[] }> {
  const out = join(dir, OFFHOST_DIR);
  mkdirSync(out, { recursive: true });
  // twin name -> the backup it comes from (a backup already encrypted here is copied as it is)
  // editor-content-offhost-backup: the content snapshots get twins too, so the off-host copy can carry the world
  const snapshots = readdirSync(dir).filter((f) => isContentSnapshotName(f) || isEditorSnapshotName(f)).sort();
  const source = new Map([...listBackups(dir), ...snapshots].map((f) => [f.endsWith(".age") ? f : `${f}.age`, f] as const));
  const have = new Set(readdirSync(out).filter((f) => AGE_NAME.test(f) || snapshotAge(f)));
  let removed = 0;
  for (const f of have) {
    if (!source.has(f)) {
      removeSealed(join(out, f));
      removed++;
    }
  }
  for (const f of readdirSync(out)) if (f.endsWith(".age.json") && !source.has(f.slice(0, -5))) rmSync(join(out, f), { force: true });
  const todo = [...source].filter(([twin]) => !have.has(twin));
  if (todo.length === 0) return { encrypted: 0, removed, waiting: 0, damaged: [] };
  await migrateBackupRecipient(dir);
  const recipient = backupRecipient(dir);
  let encrypted = 0;
  let waiting = 0;
  const damaged: string[] = [];
  for (const [twin, f] of todo) {
    if (f.endsWith(".age")) copySealed(join(dir, f), join(out, twin));
    else if (!recipient) { waiting++; continue; }
    else {
      // backup-partial-file-blocks-offhost: one file that fails its check is moved aside, never stops the newer ones' twins
      let checked: BackupReport;
      try {
        checked = CONTENT_NAME.test(f) || EDITOR_SNAP_NAME.test(f) ? verifyContentSnapshot(join(dir, f)) : verifyBackup(join(dir, f));
      } catch {
        moveDamaged(dir, f);
        damaged.push(f);
        continue;
      }
      await sealTo(join(dir, f), join(out, twin), recipient, now, checked);
    }
    encrypted++;
  }
  return { encrypted, removed, waiting, damaged };
}

/** The folder a backup that fails its check is moved to: off the Backup list and the keep count, kept for the sysop. */
export const DAMAGED_DIR = "damaged";

function moveDamaged(dir: string, name: string): void {
  const to = join(dir, DAMAGED_DIR);
  mkdirSync(to, { recursive: true });
  for (const f of [name, `${name}-journal`, `${name}-wal`, `${name}-shm`]) {
    if (existsSync(join(dir, f))) renameSync(join(dir, f), join(to, f));
  }
}

// --- SYS-platform-beta/backup-local-encrypt-option (owner s322 opt-in) ------------------------------------------------------
// Off by default: the backups here share a disk with the plain live players.db, so encrypting them buys little. On, every
// plain backup here is swapped for its encrypted twin after each backup, and check, verify and restore read `.db.age`.
// The same key then guards the only copies here too: a lost key loses every backup, so the console says so.

/** server_settings key: "1" = keep the backups on this computer encrypted. */
export const BACKUP_LOCAL_ENCRYPT_KEY = "backup_local_encrypt";

export function localEncryptOn(settings: Record<string, string>): boolean {
  return settings[BACKUP_LOCAL_ENCRYPT_KEY] === "1";
}

/**
 * Swap each plain backup here for its encrypted twin (made by `syncOffhostCopies`, which runs first). A plain backup with
 * no twin yet is left alone, never deleted unencrypted. Returns how many were swapped.
 */
export function sealLocalBackups(dir: string): number {
  let n = 0;
  for (const f of listBackups(dir).filter((x) => PLAIN_NAME.test(x))) {
    const twin = join(dir, OFFHOST_DIR, `${f}.age`);
    if (!existsSync(twin)) continue;
    copySealed(twin, join(dir, `${f}.age`));
    rmSync(join(dir, f));
    n++;
  }
  return n;
}

/** After each backup: the off-host twins, then (switch on) the backups here swapped for them. */
export async function afterBackup(dir: string, localEncrypt: boolean): Promise<{ encrypted: number; removed: number; waiting: number; damaged: string[]; sealed: number }> {
  const twins = await syncOffhostCopies(dir);
  return { ...twins, sealed: localEncrypt ? sealLocalBackups(dir) : 0 };
}

/** How a check of an encrypted backup was made: opened with the key, or read from its check-when-made report. */
export type CheckedBy = "opened" | "report";

/**
 * `verifyBackup` for a plain or an encrypted backup. An encrypted one is opened with `identity` from a private temporary
 * copy; with no key it is judged by its report: whole when made, and its SHA-256 unchanged since.
 */
export async function verifyAnyBackup(path: string, identity: string | null): Promise<BackupReport & { by?: CheckedBy; checkedAt?: string }> {
  if (!path.endsWith(".age")) return verifyBackup(path);
  if (!identity) {
    const r = readSealedReport(path);
    if (!r) throw new Error("This backup was made before backups were checked when made. Open it with the backup key to check it.");
    const unchanged = sha256(readFileSync(path)) === r.sha256;
    return { integrity: unchanged ? r.integrity : "changed since it was checked (the file is damaged)", schemaVersion: r.schemaVersion,
      accounts: r.accounts, players: r.players, by: "report", checkedAt: r.checkedAt };
  }
  const tmp = mkdtempSync(join(tmpdir(), "lazarusmud-verify-"));
  try {
    const plain = join(tmp, "backup.db");
    await decryptBackup(path, plain, identity);
    return { ...verifyBackup(plain), by: "opened" };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** Decrypt an encrypted backup (`.db.age`) to `outPath` with the key `identity` (the key's text). */
export async function decryptBackup(agePath: string, outPath: string, identity: string): Promise<void> {
  const d = new age.Decrypter();
  d.addIdentity(parseIdentity(identity));
  let data: Uint8Array;
  try {
    data = await d.decrypt(readFileSync(agePath));
  } catch {
    throw new Error("This is not the key this backup was made with.");
  }
  writeFileSync(outPath, data, { flag: "wx" });
}

/**
 * Move every encrypted backup here (and in `offhost/`) to a new key: each is opened with `oldIdentity`, checked, encrypted to
 * `newRecipient` with a fresh report, then the old key file (if this host has one) is deleted. First every backup to move
 * is opened with the old key, before anything changes: a key that does not open one stops the move with nothing changed.
 * A damaged backup (its file changed since its report) cannot be moved: it is left as it is and named in `damaged`.
 * The new public half is saved once that check passes, so a backup taken during the move already uses it, and a file whose
 * report names it is skipped: a run that stopped part way is run again.
 */
export async function rekeyBackups(dir: string, oldIdentity: string, newRecipient: string, now: Date = new Date()): Promise<{ rekeyed: number; skipped: number; damaged: string[]; keyFileRemoved: boolean }> {
  const old = parseIdentity(oldIdentity);
  const r = newRecipient.trim();
  if (!RECIPIENT.test(r)) throw new Error("That is not the public half of a backup key. It starts with age1.");
  const todo: string[] = [];
  const damaged: string[] = [];
  let skipped = 0;
  for (const folder of [dir, join(dir, OFFHOST_DIR)]) {
    if (!existsSync(folder)) continue;
    for (const f of readdirSync(folder).filter((x) => AGE_NAME.test(x) || snapshotAge(x))) {
      const path = join(folder, f);
      const report = readSealedReport(path);
      if (report?.recipient === r) { skipped++; continue; }
      if (report && sha256(readFileSync(path)) !== report.sha256) { damaged.push(f); continue; }
      todo.push(path);
    }
  }
  // the check: every backup to move opens with the old key (and is whole), before anything is changed. Each is opened
  // and dropped (memory stays one backup), then opened again for the move.
  const open = async (path: string): Promise<Uint8Array> => {
    const d = new age.Decrypter();
    d.addIdentity(old);
    return d.decrypt(readFileSync(path));
  };
  for (const path of todo) {
    try {
      await open(path);
    } catch {
      throw new Error(readSealedReport(path) ? `${basename(path)} does not open with the old key. Nothing was changed.`
        : `${basename(path)} does not open with the old key, or it is damaged. Nothing was changed.`);
    }
  }
  await setBackupRecipient(dir, r);
  let rekeyed = 0;
  for (const path of todo) {
    const tmp = mkdtempSync(join(tmpdir(), "lazarusmud-rekey-"));
    try {
      const plain = join(tmp, basename(path).replace(/\.age$/, "")); // the name tells sealTo a snapshot from a backup
      writeFileSync(plain, await open(path), { flag: "wx" });
      const prior = readSealedReport(path);
      await sealTo(plain, path, r, prior ? new Date(prior.checkedAt) : now);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
    rekeyed++;
  }
  const keyFileRemoved = existsSync(backupKeyPath(dir));
  if (keyFileRemoved) rmSync(backupKeyPath(dir));
  return { rekeyed, skipped, damaged, keyFileRemoved };
}

/** What the off-host copy job last did: `deploy/backup-offhost.sh` writes the time, then `encrypted` or `plain`. */
export function offhostMode(dir: string | undefined): "encrypted" | "plain" | "none" {
  if (!dir) return "none";
  try {
    const lines = readFileSync(join(dir, OFFHOST_MARKER), "utf8").trim().split("\n");
    return lines[1]?.trim() === "plain" ? "plain" : "encrypted";
  } catch {
    return "none";
  }
}

// --- SYS-platform-beta/console-backup-restore: the console's Backup list and Restore (deploy/restore.mjs) -------------------
// The list shows every backup with its time, size, the engine build that made it and its schema. The build is written into
// each new copy (server_settings `backup.build`) right after the online backup, before any encryption; older backups have
// none ("version unknown"). The restore keeps the live file first as `players-<stamp>Z-before-restore.db`: the prune never
// matches that name, so it stays until the sysop deletes it. `stageBackup` makes the file the restore puts in place.

/** server_settings key in a backup copy: the BUILD_ID of the engine that made it. Never set in the live DB. */
export const BACKUP_BUILD_KEY = "backup.build";
/** The live file kept by a restore, in the backup folder. Not a NAME match, so never pruned. */
const BEFORE_RESTORE_NAME = /^players-\d{8}T\d{6}Z-before-restore\.db$/;
/** The file a restore stages in the backup folder before it swaps it in (deploy/restore.mjs moves it to players.db). */
export const STAGED_RESTORE = "restore-staged.db";

/** `players-20261113T205600Z-before-restore.db` for `at`. */
export function beforeRestoreName(at: Date): string {
  return backupName(at).replace(/\.db$/, "-before-restore.db");
}

/** A name the Backup list shows and a restore accepts: a plain file name, no folder. */
export function isRestorableName(name: string): boolean {
  return NAME.test(name) || BEFORE_RESTORE_NAME.test(name);
}

/**
 * SYS-platform-beta/players-db-wal-mode: set a copy of players.db back to the rollback journal and close it, so it is one
 * file with no sidecar. SQLite's backup copies page 1, which records WAL mode: left so, every read-only open of the copy
 * (verifyBackup, rowCounts, the Backups list) would need a writable folder for a -shm, and a copy could grow a -wal. Opening a
 * WAL file folds in any -wal beside it first; on close nothing is left beside it.
 */
export function toRollbackJournal(path: string): void {
  const db = new Database(path, { fileMustExist: true });
  try {
    db.pragma("journal_mode = DELETE");
  } finally {
    db.close();
  }
}

/** Write the engine build into a backup copy. */
export function stampBackupBuild(path: string, build: string): void {
  stampBackupSetting(path, BACKUP_BUILD_KEY, build);
}

/** Write one server_settings value into a backup copy (never the live DB). */
function stampBackupSetting(path: string, key: string, value: string): void {
  const db = new Database(path, { fileMustExist: true });
  try {
    db.prepare("INSERT INTO server_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
      .run(key, value, new Date().toISOString());
  } finally {
    db.close();
  }
}

/**
 * SYS-platform-beta/before-restore-build-stamp: stamp the live file a restore kept (`players-<stamp>Z-before-restore.db`)
 * with `build`, the running engine's BUILD_ID. deploy/restore.mjs calls it (`backup mark <name>`) once the engine is up
 * again: the same image that wrote the file, so its build. The live DB carries no stamp, so the raw copy has none; a
 * stamp it already has is kept. Only a before-restore name; true when it wrote the stamp.
 */
export function markBeforeRestore(dir: string, name: string, build: string | undefined, content?: string): boolean {
  if (!BEFORE_RESTORE_NAME.test(name)) throw new Error(`${name} is not a copy kept by a restore.`);
  const path = checkedName(dir, name);
  // players-db-wal-mode: the raw copy is WAL-flagged, maybe with a -wal beside it; make it one file before anything reads it
  toRollbackJournal(path);
  let wrote = false;
  // editor-restore-content-pairing: the world the kept players ran on (the snapshot `backup stage` made), so restoring it
  // later pairs it as any backup is. Only a snapshot name, and never over one already there.
  if (content && CONTENT_NAME.test(content) && !backupContentName(path)) {
    stampBackupSetting(path, BACKUP_CONTENT_KEY, content);
    wrote = true;
  }
  if (!build || plainFacts(path).build) return wrote;
  stampBackupBuild(path, build);
  return true;
}

/** The schema version, the stamped build and the characters of a plain backup (read-only); nulls when it cannot be read. */
function plainFacts(path: string): { schema: number | null; build: string | null; players: number | null } {
  try {
    const db = new Database(path, { readonly: true, fileMustExist: true });
    try {
      const schema = db.pragma("user_version", { simple: true }) as number;
      let build: string | null = null;
      try { build = (db.prepare("SELECT value FROM server_settings WHERE key = ?").get(BACKUP_BUILD_KEY) as { value: string } | undefined)?.value ?? null; } catch { build = null; }
      let players: number | null = null;
      try { players = (db.prepare("SELECT COUNT(*) AS n FROM players").get() as { n: number }).n; } catch { players = null; }
      return { schema, build, players };
    } finally {
      db.close();
    }
  } catch {
    return { schema: null, build: null, players: null };
  }
}

export interface BackupEntry {
  name: string;
  /** The time in its name (UTC, ISO). */
  at: string;
  size: number;
  encrypted: boolean;
  /** The engine build that made it; null = not recorded (an older backup, or an encrypted one with no report). */
  build: string | null;
  /** Its schema version; for an encrypted one, from its check-when-made report (null without one). */
  schema: number | null;
  /** The characters in it, read as `schema` is: it tells apart two backups a world switch leaves a minute apart. */
  players: number | null;
  /** "before restore" for the live file a restore kept; null for a backup. */
  label: string | null;
  /** editor-restore-content-pairing: the world it ran on against the live one (absent when the list has no content store path). */
  world?: RestorePairing;
}

/** Every backup and kept before-restore file in `dir`, newest first. */
export function backupEntries(dir: string, contentDb?: string): BackupEntry[] {
  if (!existsSync(dir)) return [];
  const names = readdirSync(dir).filter(isRestorableName);
  const live = contentDb ? contentIdentity(contentDb) : null;
  return names.map((name) => {
    const path = join(dir, name);
    const encrypted = name.endsWith(".age");
    const sealed = encrypted ? readSealedReport(path) : null;
    const facts = encrypted ? { schema: sealed?.schemaVersion ?? null, build: sealed?.build ?? null, players: sealed?.players ?? null } : plainFacts(path);
    return { name, at: backupTime(name).toISOString(), size: statSync(path).size, encrypted, ...facts, label: BEFORE_RESTORE_NAME.test(name) ? "before restore" : null,
      ...(contentDb ? { world: backupPairing(dir, name, live) } : {}) };
  }).sort((a, b) => (a.at === b.at ? (a.label ? 1 : -1) : a.at < b.at ? 1 : -1));
}

function checkedName(dir: string, name: string): string {
  if (!isRestorableName(name)) throw new Error(`There is no backup called ${name}.`);
  const path = join(dir, name);
  if (!existsSync(path)) throw new Error(`There is no backup called ${name}.`);
  return path;
}

/** What `backup stage` says about the world (editor-restore-content-pairing). */
export interface StagedWorld {
  world: RestorePairing;
  /** CONTENT_STAGED when the backup's world was staged (pick "backup"), else null. */
  contentFile: string | null;
  /** The live world's snapshot name, for `backup mark --content`; null when the live server has no content store. */
  liveSnapshot: string | null;
  /**
   * The game data the staged world was imported from (`contentSourceOf`), null when none was staged or it names none:
   * deploy/restore.mjs puts that game data back with the world (editor-restore-take-world-game-data).
   */
  contentSource: string | null;
}

export interface BackupInspect extends BackupReport {
  name: string;
  build: string | null;
  /** The schema this build runs: a backup above it cannot be restored. */
  supported: number;
}

/**
 * Details for one backup: integrity, counts, schema and build. An encrypted one is opened with `identity` from a private
 * temporary copy, or, with no key, read from its check-when-made report (`by: "report"`).
 */
export async function inspectBackup(dir: string, name: string, identity: string | null): Promise<BackupInspect & { by?: CheckedBy; checkedAt?: string }> {
  const path = checkedName(dir, name);
  if (name.endsWith(".age") && !identity) {
    const r = await verifyAnyBackup(path, null);
    return { name, ...r, build: readSealedReport(path)?.build ?? null, supported: SCHEMA_VERSION };
  }
  const tmp = mkdtempSync(join(tmpdir(), "lazarusmud-inspect-"));
  try {
    let plain = path;
    if (name.endsWith(".age")) {
      plain = join(tmp, "backup.db");
      await decryptBackup(path, plain, identity!);
    }
    return { name, ...verifyBackup(plain), build: plainFacts(plain).build, supported: SCHEMA_VERSION, ...(name.endsWith(".age") ? { by: "opened" as const } : {}) };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/**
 * Make `<dir>/restore-staged.db` from backup `name` (decrypted when it is `.db.age`) and get it ready to be put in place:
 * it must be whole and no newer than this build, then it is opened as the engine opens it (migrated to this build's
 * schema), closed with `text` (Close the game, so it boots closed), its queued sysop commands are cancelled (they were
 * for the game as it was), and its build stamp is removed (the live DB carries none). Throws a plain-words error and
 * leaves no staged file when the backup cannot be restored.
 */
export async function stageBackup(dir: string, name: string, identity: string | null, text: string, now: Date,
  opts: { contentDb?: string; world?: RestoreWorld } = {}): Promise<BackupInspect & StagedWorld & { file: string }> {
  const path = checkedName(dir, name);
  // editor-restore-content-pairing: the world first (the backup's file names it, before any decrypt), then the take, if
  // picked, is staged; a refusal there leaves nothing staged. The live world is snapshotted so the before-restore copy can
  // name it (no copy when one of the same content is here).
  const live = opts.contentDb ? contentIdentity(opts.contentDb) : null;
  const world = backupPairing(dir, name, live);
  const contentFile = opts.world === "backup" ? stageContent(dir, world) : (dropContentStaged(dir), null);
  const out = join(dir, STAGED_RESTORE);
  const clean = cleanMaintenanceText(text) ?? "";
  const drop = () => { for (const f of [out, `${out}-journal`, `${out}-wal`, `${out}-shm`]) rmSync(f, { force: true }); };
  drop();
  try {
    if (name.endsWith(".age")) {
      if (!identity) throw new Error(`The backup ${name} is encrypted. Enter the backup key to restore it.`);
      await decryptBackup(path, out, identity);
    }
    else copyFileSync(path, out);
    toRollbackJournal(out);
    const report = verifyBackup(out);
    if (report.integrity !== "ok") throw new Error(`The backup ${name} is damaged (integrity check: ${report.integrity.split("\n")[0]}). Pick another one.`);
    if (report.schemaVersion > SCHEMA_VERSION) {
      throw new Error(`The backup ${name} was made by a newer version of the game (schema ${report.schemaVersion}; this one runs ${SCHEMA_VERSION}). Update first, or pick another one.`);
    }
    const build = plainFacts(out).build;
    const db = new PlayerDatabase(out);
    try {
      db.settings.setServerSetting(MAINTENANCE_ON_KEY, "1");
      db.settings.setServerSetting(MAINTENANCE_SINCE_KEY, now.toISOString());
      db.settings.setServerSetting(MAINTENANCE_CLOSE_AT_KEY, null);
      db.settings.setServerSetting(MAINTENANCE_TEXT_KEY, clean || null);
      db.settings.setServerSetting(BACKUP_BUILD_KEY, null);
      for (const c of db.adminCommands.pendingAdminCommands()) db.adminCommands.cancelAdminCommand(c.id);
    } finally {
      db.close();
    }
    toRollbackJournal(out); // PlayerDatabase set WAL on it: restore moves one file, with no sidecar
    const counts = rowCounts(out);
    const liveSnapshot = opts.contentDb && live ? await snapshotContent(opts.contentDb, dir) : null;
    return { name, file: STAGED_RESTORE, integrity: report.integrity, schemaVersion: report.schemaVersion, ...counts, build, supported: SCHEMA_VERSION,
      world, contentFile, liveSnapshot, contentSource: contentFile ? contentSourceOf(join(dir, contentFile)) : null };
  } catch (err) {
    drop();
    dropContentStaged(dir);
    throw err;
  }
}

// SYS-platform-beta/restore-brings-back-settings (owner s541) + restore-host-tables (owner s552): a console restore, and an
// update's undo, put back the game, not the server. The rule, per players.db table (a test checks every table is in exactly
// one list):
// - the host's own tables stay as the live server has them (RESTORE_LIVE_TABLES): the sysop's settings and branding, the
//   sysop's records (command log, bug reports, player requests, IP bans, chat mutes, sign-in history, timed events and their presets),
//   the mail queues, and the security deny-lists (revoked sessions, spent device tokens);
// - the game's tables come from the backup (RESTORE_BACKUP_TABLES): accounts and everything that hangs off them, characters,
//   the world, invites, sign-in credentials;
// - in `server_settings` every key is a setting and stays live, except the game-state keys below, which follow the backup.
// A live row about an account the backup does not have is dropped, or keeps the record without the account (`gone`). The
// backup key is not in the DB (db/keys/), so nothing here touches it; `backup_local_encrypt` stays live, matching that key.
// A new key is a setting unless it is added here; a new table fails the test until it is put in one list.
/** The `server_settings` keys a restore takes from the backup: the game's state, not a sysop's choice. */
export const RESTORE_GAME_STATE_KEYS: readonly string[] = [
  "restart.parties", // net/restartParties.ts RESTART_PARTIES_KEY: the parties to rebuild after a restart
  "restart.sessionStarts", // net/restartSessions.ts RESTART_SESSIONS_KEY: the play sessions a restart carries over
  "world.resetMonsters", // world/activeMonsters.ts RESET_MONSTERS_KEY: a monster reset queued for the world's next boot
  "world.lastReset", // admin/worldSwitch.ts LAST_RESET_KEY: which fresh start the saved characters belong to
  WORLD_SNAPSHOT_REVISION_KEY, // editor-older-save-deleted-records: the content revision the saved world was written at (editor-restore-content-pairing)
];

/** A host table a restore keeps live; `account` names its account column and what happens when the backup lacks that account. */
export interface LiveTable { table: string; account?: { column: string; gone: "drop" | "unlink" } }
export const RESTORE_LIVE_TABLES: readonly LiveTable[] = [
  { table: "server_settings" }, // less RESTORE_GAME_STATE_KEYS
  { table: "brand_assets" },
  { table: "event_presets" },
  { table: "live_events" },
  { table: "event_series" }, // console-events-recurring: kept live with its runs in live_events
  { table: "admin_commands" }, // the sysop's command log; anything still queued is cancelled (it was for the game as it was)
  { table: "bug_reports", account: { column: "account_id", gone: "unlink" } },
  { table: "erased_issues" },
  { table: "player_requests", account: { column: "account_id", gone: "unlink" } },
  { table: "ip_bans" },
  { table: "account_mutes", account: { column: "account_id", gone: "drop" } }, // a restore never lifts the sysop's mute
  { table: "login_history", account: { column: "account_id", gone: "drop" } },
  { table: "mail_outbox", account: { column: "account_id", gone: "drop" } },
  { table: "notice_jobs" },
  { table: "notice_sends", account: { column: "account_id", gone: "drop" } },
  { table: "session_revocations", account: { column: "account_id", gone: "drop" } },
  { table: "device_login_spent" },
];
/** The tables a restore takes from the backup: the game. */
export const RESTORE_BACKUP_TABLES: readonly string[] = [
  "accounts", "account_settings", "chat_ignores", "bank_accounts", "user_bankbooks", "char_slots", "players", "character_settings",
  "player_visited", "player_deaths", "player_push", "bots", "gangs", "gang_shops", "gang_shop_slots", "invites",
  "session_tokens", "device_logins", "email_codes", "email_tokens",
  "monster_templates", "active_monsters", "shop_stock", "shop_stock_lines", "item_counts", "room_state",
  "save_batch_applied", // the save writer's mark for the file it was written into
];

/**
 * Copy the live server's host tables (RESTORE_LIVE_TABLES) into `target`, replacing that file's own; its game tables and
 * game-state keys stay. deploy/restore.mjs runs it on the staged file once the game is closed, just before it stops;
 * deploy/update.mjs's undo runs it on the copy the update kept (an older schema: only the tables and columns both files have
 * are copied). The target stays closed. Reads the live file only. One transaction: nothing is half-written.
 */
export function keepLiveHostData(livePath: string, target: string, now: Date): { settings: number; rows: number; tables: number } {
  if (!existsSync(target)) throw new Error("There is no checked backup to put the settings in. Start the restore again.");
  const live = new Database(livePath, { readonly: true, fileMustExist: true });
  try {
    const db = new Database(target, { fileMustExist: true });
    try {
      db.pragma("foreign_keys = OFF"); // live rows may name accounts the backup lacks; fixed below, then checked
      const cols = (d: Database.Database, t: string) => (d.prepare("SELECT name FROM pragma_table_info(?)").all(t) as { name: string }[]).map((c) => c.name);
      const game = new Set(RESTORE_GAME_STATE_KEYS);
      const marks = RESTORE_GAME_STATE_KEYS.map(() => "?").join(", ");
      const hasSeq = (d: Database.Database) => !!d.prepare("SELECT 1 FROM sqlite_master WHERE name = 'sqlite_sequence'").get();
      let settings = 0, rows = 0, tables = 0;
      db.transaction(() => {
        for (const { table, account } of RESTORE_LIVE_TABLES) {
          const theirs = new Set(cols(db, table));
          const both = cols(live, table).filter((c) => theirs.has(c));
          if (!both.length) continue; // a table the target's schema does not have yet
          tables++;
          const list = both.map((c) => `"${c}"`).join(", ");
          let read = live.prepare(`SELECT ${list} FROM "${table}"`).all() as Record<string, unknown>[];
          if (table === "server_settings") {
            read = read.filter((r) => !game.has(String(r.key)));
            db.prepare(`DELETE FROM server_settings WHERE key NOT IN (${marks})`).run(...RESTORE_GAME_STATE_KEYS);
            settings = read.length;
          } else db.prepare(`DELETE FROM "${table}"`).run();
          const put = db.prepare(`INSERT INTO "${table}" (${list}) VALUES (${both.map((c) => `@${c}`).join(", ")})`);
          for (const r of read) put.run(r);
          rows += read.length;
          if (account && theirs.has(account.column)) {
            const gone = `"${account.column}" IS NOT NULL AND "${account.column}" NOT IN (SELECT id FROM accounts)`;
            rows -= account.gone === "drop" ? db.prepare(`DELETE FROM "${table}" WHERE ${gone}`).run().changes : 0;
            if (account.gone === "unlink") db.prepare(`UPDATE "${table}" SET "${account.column}" = NULL WHERE ${gone}`).run();
          }
          // AUTOINCREMENT never hands out an id the live server already used
          if (hasSeq(live) && hasSeq(db)) {
            const seq = live.prepare("SELECT seq FROM sqlite_sequence WHERE name = ?").get(table) as { seq: number } | undefined;
            if (seq) {
              const mine = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = ?").get(table) as { seq: number } | undefined;
              if (!mine) db.prepare("INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)").run(table, seq.seq);
              else if (mine.seq < seq.seq) db.prepare("UPDATE sqlite_sequence SET seq = ? WHERE name = ?").run(seq.seq, table);
            }
          }
        }
        if (cols(db, "admin_commands").includes("done_at")) {
          db.prepare("UPDATE admin_commands SET done_at = ?, result = ? WHERE done_at IS NULL").run(now.toISOString(), ADMIN_CANCELLED);
        }
        // Still closed: the live game is closed by now, but the target must boot closed whatever it read.
        db.prepare("INSERT INTO server_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
          .run(MAINTENANCE_ON_KEY, "1", now.toISOString());
        db.prepare("DELETE FROM server_settings WHERE key = ?").run(MAINTENANCE_CLOSE_AT_KEY);
        let bad = 0;
        for (const { table } of RESTORE_LIVE_TABLES) if (cols(db, table).length) bad += (db.prepare(`SELECT COUNT(*) AS n FROM pragma_foreign_key_check(?)`).get(table) as { n: number }).n;
        if (bad) throw new Error(`The kept records do not fit the backup (${bad} broken links). Nothing was changed.`);
      })();
      return { settings, rows, tables };
    } finally {
      db.close();
    }
  } finally {
    live.close();
  }
}
