/**
 * The admin CLI's backup-folder verbs and their helpers (split from admin/adminCommands.ts, SYS-platform-beta/file-splits,
 * review R2): `backup list|inspect|stage|keep-settings`, the backup key and the schedule words. runAdmin calls them.
 */

import {
  backupSchedule, DEFAULT_BACKUP_SCHEDULE, rowCounts, type BackupSchedule, type BackupScheduleField,
  backupEntries, inspectBackup, keepLiveHostData, markBeforeRestore, STAGED_RESTORE, stageBackup,
  backupKeyState, identityRecipient, oldKeyIdentity, parseIdentity, setBackupRecipient,
} from "../platform/backups.js";
import { dirname, join, resolve } from "node:path";
import { PlayerDatabase, SCHEMA_VERSION } from "../data/database.js";
import { contentDbPath } from "../content/serverLoad.js";
import type { AdminIo } from "./adminCommands.js";

/** s334 backup-schedule-console: the schedule as the engine reads it (index.ts): the console's saved values over the defaults. */
export const backupScheduleNow = (db: PlayerDatabase): BackupSchedule => backupSchedule(db.settings.serverSettings(), DEFAULT_BACKUP_SCHEDULE);
/**
 * SYS-platform-beta/backup-identity-off-engine: the backup key for a verb. `--key-stdin` reads it on stdin (the console,
 * deploy/restore.mjs: never written to disk); else this host's old key file, if it still has one; else none. Inside the
 * running engine (the console channel's worker: `io.db` set) no key is ever read, not even the old key file: a verb
 * there judges an encrypted backup by its report, and one that needs the key is refused.
 */
export function backupKeyText(argv: string[], dir: string | undefined, io: AdminIo): string | null {
  if (io.db) {
    if (argv.includes("--key-stdin")) throw new Error("The backup key is read only by the command line in its own process, never by the running game.");
    return null;
  }
  return argv.includes("--key-stdin") ? parseIdentity(io.stdin()) : oldKeyIdentity(dir);
}

/** `backup keep-settings --into`: the copy deploy/update.mjs keeps, relative to the DB folder (update-rollback/<from>-<stamp>/). */
export const KEEP_INTO = /^update-rollback\/(?!\.\.?\/)[A-Za-z0-9._-]+\/players\.db$/;
/** `backup schedule` words to fields. */
export const SCHEDULE_WORDS: Record<string, BackupScheduleField> = { interval: "intervalMin", keep: "keep", daily: "daily", weekly: "weekly" };

/**
 * `backup list` (every backup, newest first, with the live counts), `backup inspect <name>` (Details: integrity, counts,
 * schema, build), `backup stage <name> [text]` (deploy/restore.mjs: the file a restore puts in place, closed with the
 * text) and `backup keep-settings` (the live settings into that file). Names only, never a path. True when it handled `argv`.
 */
export async function backupFolderVerb(argv: string[], dbPath: string, io: AdminIo): Promise<boolean> {
  // editor-restore-content-pairing: `--world keep|backup` (stage) and `--content <snapshot>` (mark) take a value
  const valueOf = (flag: string) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] ?? "" : undefined; };
  const valued = new Set(["--world", "--content"].flatMap((f) => { const i = argv.indexOf(f); return i >= 0 ? [i, i + 1] : []; }));
  const [area, verb, name, ...words] = argv.filter((a, i) => !valued.has(i) && a !== "--json" && a !== "--wait" && a !== "--stop" && a !== "--as-restart" && a !== "--key-stdin" && a !== "--save-key");
  if (area !== "backup" || !(verb === "list" || verb === "keep-settings" || ((verb === "inspect" || verb === "stage" || verb === "mark") && name))) return false;
  const json = argv.includes("--json");
  const dir = process.env.BACKUP_DIR ? resolve(process.env.BACKUP_DIR) : undefined;
  if (!dir) throw new Error("Automatic backups are off: no backup folder is set.");
  let live: { accounts: number; players: number } | null = null;
  try { live = rowCounts(dbPath); } catch { live = null; }
  const contentDb = contentDbPath(process.env, dbPath);
  if (verb === "list") {
    const backups = backupEntries(dir, contentDb);
    if (json) io.log(JSON.stringify({ backups, live, schema: SCHEMA_VERSION }));
    else for (const b of backups) io.log(`${b.name}  ${b.size} bytes  ${b.encrypted ? "encrypted" : `schema ${b.schema ?? "?"}`}  ${b.build ?? "version unknown"}${b.label ? `  (${b.label})` : ""}`);
    return true;
  }
  if (verb === "inspect") {
    const r = await inspectBackup(dir, name!, backupKeyText(argv, dir, io));
    if (json) io.log(JSON.stringify({ ...r, live }));
    else if (r.by === "report") io.log(`${r.name}: checked when it was made (${r.checkedAt}), ${r.integrity === "ok" ? "unchanged since" : r.integrity}: integrity ${r.integrity}  schema ${r.schemaVersion}  accounts ${r.accounts}  players ${r.players}  build ${r.build ?? "unknown"}`);
    else io.log(`${r.name}: integrity ${r.integrity}  schema ${r.schemaVersion} (this build ${r.supported})  accounts ${r.accounts}  players ${r.players}  build ${r.build ?? "unknown"}${live ? `  (live: accounts ${live.accounts}  players ${live.players})` : ""}`);
    if (r.integrity !== "ok") io.exit(1);
    return true;
  }
  if (verb === "keep-settings") {
    // SYS-platform-beta/restore-brings-back-settings + restore-host-tables: deploy/restore.mjs (the staged file) and
    // deploy/update.mjs's undo (`--into update-rollback/<dir>/players.db`, the copy the update kept), with the game closed,
    // just before it stops. Only those two targets: never a path of the caller's choosing.
    const i = argv.indexOf("--into");
    const into = i >= 0 ? argv[i + 1] ?? "" : null;
    if (into !== null && !KEEP_INTO.test(into)) throw new Error(`Not a copy an update kept: ${into}`);
    const target = into === null ? join(dir, STAGED_RESTORE) : join(dirname(resolve(dbPath)), into);
    const r = keepLiveHostData(dbPath, target, new Date());
    io.log(json ? JSON.stringify(r) : `${into ?? STAGED_RESTORE}: kept ${r.settings} live settings and ${r.rows} rows in ${r.tables} host tables`);
    return true;
  }
  if (verb === "mark") {
    // SYS-platform-beta/before-restore-build-stamp: deploy/restore.mjs, once the engine is up again
    const wrote = markBeforeRestore(dir, name!, process.env.BUILD_ID, valueOf("--content"));
    io.log(json ? JSON.stringify({ name, marked: wrote, build: process.env.BUILD_ID ?? null }) : wrote ? `${name}: stamped ${process.env.BUILD_ID}` : `${name}: unchanged`);
    return true;
  }
  const key = backupKeyText(argv, dir, io);
  const world = valueOf("--world") ?? "keep";
  if (world !== "keep" && world !== "backup") throw new Error(`--world is keep or backup, not ${world}.`);
  const r = await stageBackup(dir, name!, key, words.join(" "), new Date(), { contentDb, world });
  // SYS-platform-beta/restore-onto-new-host: the installer's "Start from a backup" on a fresh install. The sysop's key opened
  // the backup; this computer has no key yet, so it keeps the key's public half (as the console's Backup key card would), and
  // the moved game goes on making encrypted copies. Never the secret, and never over a key already here.
  if (argv.includes("--save-key") && key && backupKeyState(dir) === "none") await setBackupRecipient(dir, await identityRecipient(key));
  io.log(json ? JSON.stringify(r) : `${r.file}: from ${r.name}, integrity ${r.integrity}  schema ${r.schemaVersion}  accounts ${r.accounts}  players ${r.players}`);
  return true;
}
