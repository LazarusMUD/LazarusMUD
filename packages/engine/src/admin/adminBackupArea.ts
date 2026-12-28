// runAdmin's backup verbs (adminCommands.ts split by area, SYS-platform-beta/file-splits).
import { existsSync, readFileSync } from "node:fs";
import { afterBackup, BACKUP_FAILURE_KEY, BACKUP_LOCAL_ENCRYPT_KEY, backupHealth, backupKeyPath, backupNow, decryptBackup, DEFAULT_BACKUP_SCHEDULE, listBackups, localEncryptOn, offhostMode, recordBackupResult, rowCounts, saveBackupSchedule, verifyAnyBackup, verifyBackup, type BackupScheduleField, backupKeyState, backupRecipient, identityRecipient, migrateBackupRecipient, parseIdentity, rekeyBackups, setBackupRecipient } from "../platform/backups.js";
import { basename, join, resolve } from "node:path";
import { backupStamp } from "../content/serverLoad.js";
import { backupKeyText, backupScheduleNow, SCHEDULE_WORDS } from "./adminBackupVerbs.js";
import type { AdminCtx } from "./adminShared.js";

/** Backups: now, list, schedule, key, rekey, decrypt, verify. False when the line is not one of this area's (runAdmin tries the next area). */
export async function backupArea(c: AdminCtx): Promise<boolean> {
  const { argv, dbPath, db, io, json, area, verb, rest } = c;
  if (area === "backup" && verb === "now") {
    const dir = rest[0] ?? process.env.BACKUP_DIR;
    if (!dir) throw new Error("No backup folder is set, so backups are off. The ? on the Backups card (Server › Backups) says how to set one.");
    const at = new Date();
    let path: string;
    try {
      path = await backupNow(db, resolve(dir), at, backupScheduleNow(db), backupStamp(process.env, dbPath)); // editor-backup-now-names-world
    } catch (err) {
      recordBackupResult(db, at, err instanceof Error ? err.message : String(err));
      db.adminCommands.recordAdminAction("backup", "", `failed: ${err instanceof Error ? err.message : String(err)}`.slice(0, 300));
      throw err;
    }
    // privacy-story: the encrypted twin the off-host copy takes, as the scheduled backup makes it
    try {
      // backup-local-encrypt-option: with the switch on, the backup here is now its .db.age twin; name that file
      const twins = await afterBackup(resolve(dir), localEncryptOn(db.settings.serverSettings()));
      if (twins.sealed && !existsSync(path)) path = `${path}.age`;
      // backup-partial-file-blocks-offhost: an older backup failed its check and was moved aside; the new one went on
      if (twins.damaged.length) io.error(`Moved ${twins.damaged.join(", ")} to the damaged folder: it failed its check.`);
    } catch (err) {
      recordBackupResult(db, at, `encrypting the off-host copy failed: ${err instanceof Error ? err.message : String(err)}`);
      throw err;
    }
    recordBackupResult(db, at, null);
    db.adminCommands.recordAdminAction("backup", basename(path), "done");
    // backup-safety (audit gap 41): the console names the file, not a path inside the engine's container.
    io.log(json ? JSON.stringify({ file: basename(path), count: listBackups(resolve(dir)).length }) : path);
  } else if (area === "backup" && verb === "status") {
    // backup-safety (audit gaps 40, 41): the Server › Backups card. The CLI runs in the engine's container (same env).
    const dir = process.env.BACKUP_DIR ? resolve(process.env.BACKUP_DIR) : undefined;
    const sched = backupScheduleNow(db);
    const h = backupHealth(dir, sched.intervalMin, sched.keep, new Date(), db.settings.serverSettings()[BACKUP_FAILURE_KEY]);
    // backup-identity-off-engine: where the key is (none / still on this computer / kept by the sysop) and its public half
    if (dir) await migrateBackupRecipient(dir);
    const keyState = dir ? backupKeyState(dir) : "none";
    const key = keyState === "on-host" ? backupKeyPath(dir!) : null;
    // s334: the tiers and the defaults (what a cleared console value goes back to)
    if (json) io.log(JSON.stringify({ ...h, daily: sched.daily, weekly: sched.weekly, defaults: DEFAULT_BACKUP_SCHEDULE, offhostMode: offhostMode(dir), keyFile: key, keyState, publicKey: dir ? backupRecipient(dir) : null, localEncrypt: localEncryptOn(db.settings.serverSettings()) }));
    else if (!h.configured) io.log("automatic backups are off (no BACKUP_DIR)");
    else {
      io.log(`${h.count} kept (of ${h.keep}), every ${h.intervalMin} min; newest ${h.newest ?? "none"}${h.ageMin !== null ? ` (${h.ageMin} min ago)` : ""}${h.stale ? "  LATE" : ""}`);
      if (h.failure) io.log(`last failure ${h.failure.at}: ${h.failure.error}`);
      io.log(`off-host copy: ${h.offhostAt ?? "never"}${h.offhostStale ? "  LATE" : ""}`);
      io.log(`backups here: ${localEncryptOn(db.settings.serverSettings()) ? "encrypted" : "plain"}`);
      io.log(keyState === "kept" ? "backup key: kept by you" : keyState === "on-host" ? "backup key: still on this computer (move it off: backup rekey)" : "backup key: none yet; off-site copies wait for it");
    }
  } else if (area === "backup" && verb === "encrypt" && (rest[0] === "on" || rest[0] === "off")) {
    // backup-local-encrypt-option (owner s322): the engine swaps the backups here for their encrypted twins after its next
    // backup (on), or makes plain ones from then on (off; the encrypted ones already here stay readable with the key).
    const on = rest[0] === "on";
    db.settings.setServerSetting(BACKUP_LOCAL_ENCRYPT_KEY, on ? "1" : null);
    db.adminCommands.recordAdminAction("backup-encrypt", rest[0], "done");
    io.log(json ? JSON.stringify({ localEncrypt: on })
      : on ? "The backups on this computer are encrypted from the next backup on. Keep a copy of the key: without it no backup can be read."
        : "New backups on this computer are plain from the next backup on. The encrypted ones already here stay readable with the key.");
  } else if (area === "backup" && verb === "schedule") {
    // s334 (SYS-platform-beta/backup-schedule-console): `backup schedule interval <min> keep <n> daily <n> weekly <n>`, any
    // subset; `default` puts one back to DEFAULT_BACKUP_SCHEDULE (console-settings: engine.env is no longer read for it). The engine reads it at its next check (each minute) and prunes
    // by it after its next backup.
    const change: Partial<Record<BackupScheduleField, number | null>> = {};
    for (let i = 0; i < rest.length; i += 2) {
      const field = SCHEDULE_WORDS[rest[i]!];
      const raw = rest[i + 1];
      if (!field || raw === undefined || !(raw === "default" || /^\d+$/.test(raw))) {
        throw new Error("backup schedule [interval <minutes>] [keep <count>] [daily <days>] [weekly <weeks>]   (a value of default goes back to every 60 min, keep 48)");
      }
      change[field] = raw === "default" ? null : Number(raw);
    }
    if (Object.keys(change).length) {
      saveBackupSchedule(db, change);
      db.adminCommands.recordAdminAction("backup-schedule", Object.entries(change).map(([k, v]) => `${k}=${v ?? "default"}`).join(" "), "done");
    }
    const sched = backupScheduleNow(db);
    if (json) io.log(JSON.stringify({ ...sched, defaults: DEFAULT_BACKUP_SCHEDULE }));
    else io.log(`every ${sched.intervalMin} min; keep the newest ${sched.keep}, one a day for ${sched.daily} days, one a week for ${sched.weekly} weeks`);
  } else if (area === "backup" && verb === "check") {
    // backup-safety (audit gap 42): verify the newest backup without a host path (the console's Check latest backup).
    const dir = process.env.BACKUP_DIR ? resolve(process.env.BACKUP_DIR) : undefined;
    const newest = dir ? listBackups(dir).at(-1) : undefined;
    if (!dir || !newest) throw new Error(dir ? "There is no backup yet." : "Automatic backups are off: no backup folder is set.");
    const r = await verifyAnyBackup(join(dir, newest), backupKeyText(argv, dir, io));
    const live = rowCounts(dbPath);
    if (json) io.log(JSON.stringify({ file: newest, ...r, live }));
    else if (r.by === "report") io.log(`${newest}: checked when it was made (${r.checkedAt}), ${r.integrity === "ok" ? "unchanged since" : r.integrity}: accounts ${r.accounts}  players ${r.players}  (live: accounts ${live.accounts}  players ${live.players})`);
    else io.log(`${newest}: integrity ${r.integrity}  schema ${r.schemaVersion}  accounts ${r.accounts}  players ${r.players}  (live: accounts ${live.accounts}  players ${live.players})`);
    if (r.integrity !== "ok") io.exit(1);
  } else if (area === "backup" && (verb === "key" || verb === "rekey")) {
    // SYS-platform-beta/backup-identity-off-engine (owner pick A): the sysop keeps the key; this computer keeps its public
    // half. `key` shows it, `key set` saves the first one (made in the console's browser), `key test` checks a key on stdin
    // against it, `rekey` moves every encrypted backup here to a new key and deletes this host's old key file. The secret
    // is never printed, stored or logged.
    const dir = process.env.BACKUP_DIR ? resolve(process.env.BACKUP_DIR) : undefined;
    if (!dir) throw new Error("Automatic backups are off: no backup folder is set.");
    await migrateBackupRecipient(dir);
    const sub = verb === "rekey" ? "rekey" : rest[0] ?? "show";
    if (sub === "show") {
      const state = backupKeyState(dir);
      const pub = backupRecipient(dir);
      io.log(json ? JSON.stringify({ state, publicKey: pub })
        : state === "none" ? "No backup key yet. Make it in the console (Server > Backups); off-site copies wait for it."
          : `public key: ${pub}\n${state === "on-host" ? "The key itself is still on this computer. Move it off: make a new key in the console, or backup rekey." : "You keep the key itself. Keep it in a password manager: without it no encrypted backup can be read."}`);
    } else if (sub === "set" && rest[1]) {
      const state = backupKeyState(dir);
      if (state !== "none") throw new Error("There is a backup key already. To change it, make a new key: the backups made with the old one move to it (backup rekey).");
      await setBackupRecipient(dir, rest[1]);
      db.adminCommands.recordAdminAction("backup-key", "set", "done");
      io.log(json ? JSON.stringify({ state: backupKeyState(dir), publicKey: backupRecipient(dir) }) : "Saved the public half. Off-site copies are made from the next backup on.");
    } else if (sub === "test") {
      const pub = backupRecipient(dir);
      if (!pub) throw new Error("There is no backup key yet.");
      if (io.db) throw new Error("The backup key is read only by the command line in its own process, never by the running game.");
      const matches = (await identityRecipient(io.stdin())) === pub;
      io.log(json ? JSON.stringify({ matches }) : matches ? "This key opens the backups." : "This is not the key these backups were made with.");
      if (!matches) io.exit(1);
    } else if (sub === "rekey" && rest[0]) {
      const old = backupKeyText(argv, dir, io);
      if (!old) throw new Error("backup rekey <age1…> needs the old key: on stdin (--key-stdin), or this host's old key file.");
      const r = await rekeyBackups(dir, old, rest[0]);
      db.adminCommands.recordAdminAction("backup-rekey", `${r.rekeyed} moved`, "done");
      io.log(json ? JSON.stringify({ ...r, state: backupKeyState(dir), publicKey: backupRecipient(dir) })
        : `${r.rekeyed} encrypted backups moved to the new key (${r.skipped} already on it).${r.keyFileRemoved ? " The old key file is deleted." : ""}`
          + (r.damaged.length ? ` ${r.damaged.length} damaged, left as they were (no key opens them): ${r.damaged.join(", ")}.` : ""));
    } else {
      throw new Error("backup key [set <age1…> | test]   |   backup rekey <age1…>   (keys on stdin with --key-stdin)");
    }
  } else if (area === "backup" && verb === "decrypt" && rest[0] && rest[1]) {
    // privacy-story: an encrypted backup back to a plain .db (then restore it as the guide's Restore says); `age -d -i` works too.
    // The key: a key file as the third word, --key-stdin, or this host's old key file.
    const dir = process.env.BACKUP_DIR ? resolve(process.env.BACKUP_DIR) : undefined;
    const key = rest[2] ? parseIdentity(readFileSync(resolve(rest[2]), "utf8")) : backupKeyText(argv, dir, io);
    if (!key) throw new Error("backup decrypt <file.db.age> <out.db> [key file]   (or the key on stdin with --key-stdin)");
    await decryptBackup(resolve(rest[0]), resolve(rest[1]), key);
    const r = verifyBackup(resolve(rest[1]));
    io.log(`${rest[1]}: integrity ${r.integrity}  schema ${r.schemaVersion}  accounts ${r.accounts}  players ${r.players}`);
    if (r.integrity !== "ok") io.exit(1);
  } else if (area === "backup" && verb === "verify" && rest[0]) {
    // An encrypted backup (.db.age) is opened with the backup key (a key file as the second word, --key-stdin, or this
    // host's old key file); with none, it is judged by its check-when-made report.
    const dir = process.env.BACKUP_DIR ? resolve(process.env.BACKUP_DIR) : undefined;
    const key = rest[1] ? parseIdentity(readFileSync(resolve(rest[1]), "utf8")) : backupKeyText(argv, dir, io);
    const r = await verifyAnyBackup(resolve(rest[0]), key);
    io.log(`integrity ${r.integrity}  schema ${r.schemaVersion}  accounts ${r.accounts}  players ${r.players}${r.by === "report" ? `  (checked when it was made, ${r.checkedAt})` : ""}`);
    if (r.integrity !== "ok") io.exit(1);
  } else return false;
  return true;
}
