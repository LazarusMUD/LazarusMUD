#!/usr/bin/env node
// SYS-platform-beta/console-backup-restore: put a backup back in place, from the console's Backup list or by hand.
//
//   node deploy/restore.mjs list [--json]                     the backups (the engine's `backup list`)
//   node deploy/restore.mjs apply <backup name> [--minutes N] [--world keep|backup] close the game, keep the live file, swap the backup in
//       an encrypted backup (.db.age) also needs the backup key: --key-stdin (by hand: `node deploy/restore.mjs apply
//       <name> --key-stdin < backup-age-key.txt`) or --key-from <socket> (the console hands it over once, see below)
//   node deploy/restore.mjs status [--json]                   the last restore's steps
//   Common: --env FILE (the install's watchdog.env; default $LAZARUSMUD_DATA/watchdog.env, else ~/lazarusmud-data/watchdog.env)
//
// the guide's Restore (deploy/guide/index.html#restore) as steps, with the shared pieces of deploy/update.mjs (Close the game's countdown, the watchdog's flag file,
// the state file the console shows):
//  1. Check the backup: the running engine's CLI makes db/backups/restore-staged.db from it (`backup stage`: decrypted when
//     it is .db.age, integrity ok, schema no newer than this build, migrated, Close the game switched ON in it, its queued
//     sysop commands cancelled). Nothing else changes, and a refusal leaves no staged file.
//  2. Warn the players and close the game (update's countdown, text "Restoring a backup."). Cancelled = nothing changed.
//  3. Stop the game: first the live server settings go into the staged file (`backup keep-settings`, owner s541: a restore
//     puts back the game, not the settings; the rule is at platform/backups.ts RESTORE_GAME_STATE_KEYS), then the
//     watchdog's flag file, so it does not restart it. A failed keep stops here, nothing swapped, open again if it was.
//  4. Keep a copy of the current players: players.db -> db/backups/players-<stamp>Z-before-restore.db (the Backup list
//     shows it, labelled; the prune never deletes it).
//  5. Put the backup in place: players.db (and any players.db-*) moved to db/restore-replaced/<stamp>/, the staged file
//     renamed to players.db. The moves are one list (game-data-swap.mjs switchFiles, SYS-platform-beta/restore-killed-midway):
//     a restore killed here has moved nothing, or the next start of the game server finishes it. Going back is a list too.
//  6. Start and check: `compose start engine` (the same container), engine_started since the start, it answers, Close
//     the game reads on, and the counts match the staged file's.
// The restored game boots CLOSED: the switch lives in the DB and step 1 switched it on in the very file step 5 puts in
// place, before any engine opens it (step 6 checks it, and switches it on if it ever reads off). The sysop checks the
// game and opens it from the console. A failed start goes back: the restored file to db/restore-failed/<stamp>/, the
// file step 5 moved aside back to players.db (closed at step 2, so it boots closed), started, opened again only if the game was
// open before and it answers. Never while an update runs, and never two at once.
//
// SYS-platform-beta/editor-restore-content-pairing (owner s572): a backup names the world it ran on. When that is another
// world than the live one, the sysop picks (`--world keep|backup`, keep by default; the console's Restore dialog asks):
// keep = players.db only, as before; backup = step 1 also stages the backup's world snapshot (`backup stage --world
// backup`), and step 5 moves the live content.db (with its -wal) aside with players.db and puts that one in its place. A
// rollback puts the live world back too. The same world, or a backup that names none, asks nothing and keeps the live world.
// The before-restore copy names the live world (`backup mark --content`), so restoring it later asks the question back.
//
// SYS-platform-beta/editor-restore-take-world-game-data (O34): the game data folder is the world's import source, and the
// installer's world mark (.example-world) lives in it. A taken world goes back with its own game data, so the next boot
// finds the folder it was imported from (no re-import over it, no warning) and the installer sees the world that runs.
// Step 1 asks the engine (`content fingerprint`, a one-off container with the folders mounted read-only) which folder the
// staged world was imported from (`contentSource`): the live game-data (nothing moves), a folder a world switch parked in
// old-game-data/ (newest first), or the example world of this release (copied in, with the mark). None: the take is
// refused there, nothing changed; never a take on the wrong game data (a boot would re-import that world over the
// restored one whenever the saves fit both). Step 5 parks the live game data in old-game-data/<stamp>-restore/ and puts
// the found files in (moves, never deletes); a rollback undoes each move.
//
// SYS-platform-beta/backup-identity-off-engine (owner pick A): the sysop keeps the backup key. It reaches this job only in
// memory: on stdin, or from a one-time local socket the console opens in a private folder for this job (the job may run as
// a systemd unit, whose stdin is not the console's). It goes on to `backup stage --key-stdin` and nowhere else: never in
// the state file, the log or an argument.
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { copyWhole, finishSwap, gameDataSwap, SWAP_NOTE, switchFiles, undoLeftSwap } from "./game-data-swap.mjs";
import { EXAMPLE_WORLD, getEnvLine } from "./install.mjs";
import { crashCheck, STORE_HELD, storeRefused, waitForStart } from "./start-wait.mjs";
import { startedDirectly } from "./started-directly.mjs";
import { closeState, closeTheGame, engineStatus, installPaths, readStateFile, realIo, runningJob, tail, tools, writeStateFile } from "./update.mjs";

// ---------------------------------------------------------------------------------------------------------------------
// Pure helpers (exported for node --test)
// ---------------------------------------------------------------------------------------------------------------------

/** A backup's file name (platform/backups.ts NAME, or the copy a restore kept). A plain name: no folder, no "..". */
export const BACKUP_NAME = /^players-\d{8}T\d{6}Z(?:\.db(?:\.age)?|-before-restore\.db)$/;
/** The file the engine's `backup stage` makes in the backup folder (platform/backups.ts STAGED_RESTORE). */
export const STAGED = "restore-staged.db";
/** The backup's world, staged by `backup stage --world backup` (platform/backups.ts CONTENT_STAGED). */
export const CONTENT_STAGED = "content-staged.db";
/** The world's editor twin (editor-addon-move M2), staged beside CONTENT_STAGED when the snapshot has one. */
export const EDITOR_STAGED = "editor-staged.db";
export const CLOSE_TEXT = "Restoring a backup.";
export const STATE_FILE = "restore.json";

export const STEPS = [
  "Check the backup",
  "Warn the players and close the game",
  "Stop the game",
  "Keep a copy of the current players",
  "Put the backup in place",
  "Start and check",
];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** The UTC time in a backup's name. */
export function backupAt(name) {
  const m = /^players-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z/.exec(name);
  return m ? new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`) : null;
}
/** A backup's time as the console shows it, in this computer's time: `13 Nov 20:56`. */
export function shownTime(d) {
  const two = (n) => String(n).padStart(2, "0");
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${two(d.getHours())}:${two(d.getMinutes())}`;
}
/** `20261113T205600Z` for `ms` (a backup name's stamp). */
export function stampOf(ms) {
  return new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

export function newState(name, now, pid) {
  return {
    name, pid, status: "running", startedAt: new Date(now).toISOString(), endedAt: null, message: "", close: null,
    steps: STEPS.map((n) => ({ name: n, state: "waiting", detail: "" })),
  };
}

export function readState(p) {
  return readStateFile(p, STATE_FILE);
}

/** compose needs the data folder and engine.env's place even when this runs by hand, outside the console's env. */
export function composeEnv(envText, p) {
  const engineEnv = getEnvLine(envText, "LAZARUSMUD_ENV_FILE");
  return { LAZARUSMUD_DATA: p.data, ...(engineEnv ? { LAZARUSMUD_ENV_FILE: engineEnv } : {}) };
}

const lastJson = (r) => {
  try { return JSON.parse(r.stdout.trim().split("\n").at(-1)); } catch { return undefined; }
};
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------------------------------------------------------------
// The work. `io` as deploy/update.mjs: { run, sleep(ms), now(), say(line) }.
// ---------------------------------------------------------------------------------------------------------------------

/** The engine's Backup list (`backup list --json`): { backups, live, schema }, or an error message. */
export function listBackups(p, io, extraEnv = {}) {
  const r = tools(p, io, extraEnv).cli(["backup", "list"]);
  const j = r.status === 0 ? lastJson(r) : undefined;
  return j ?? { error: tail(r) || "The game server did not answer." };
}

/** importer-addon-split I4: what a world that came from no folder names as its source (engine content/ownWorld.ts). */
export const OWN_SOURCE = "own";

/**
 * editor-restore-take-world-game-data: where the game data a taken world was imported from (`source`, the staged store's
 * fingerprint) is on this computer: { kind: "live" } (in place), { kind: "parked" | "example", from }, or { error }.
 * A world that came from no folder (OWN_SOURCE) needs none: { kind: "live" }, whatever is in place.
 * `words` names the world in the refusals (deploy/world-live.mjs passes its own).
 * The engine computes the fingerprints (content/importWorld.ts folderFingerprint) in a one-off container: the running
 * engine sees only game-data.
 */
export function findWorldGameData(p, t, source, words = { whose: "The backup's world", it: "Its world", act: "go back" }) {
  if (source === OWN_SOURCE) return { kind: "live" };
  if (!source) return { error: `${words.whose} does not say which game data it was made from, so it cannot ${words.act}.` };
  const gameData = path.join(p.data, "game-data");
  const oldDir = path.join(p.data, "old-game-data");
  const example = path.join(p.repo, EXAMPLE_WORLD);
  const parked = fs.existsSync(oldDir)
    ? fs.readdirSync(oldDir).filter((n) => fs.statSync(path.join(oldDir, n)).isDirectory()).sort().reverse()
    : [];
  const mounts = ["-v", `${gameData}:/check/live:ro`];
  const dirs = ["/check/live"];
  if (parked.length) { mounts.push("-v", `${oldDir}:/check/old:ro`); dirs.push(...parked.map((n) => `/check/old/${n}`)); }
  if (fs.existsSync(example)) { mounts.push("-v", `${example}:/check/example:ro`); dirs.push("/check/example"); }
  const r = t.compose(["run", "--rm", "--no-deps", "-T", ...mounts, "engine", "node", "dist/content/cli.js", "fingerprint", ...dirs], 600_000);
  const j = r.status === 0 ? lastJson(r) : undefined;
  if (!Array.isArray(j?.folders)) return { error: `The game data could not be checked (${tail(r) || "the game's tools did not answer"}).` };
  const hit = j.folders.find((f) => f.fingerprint === source);
  if (!hit) return { error: `The game data ${words.whose.replace(/^The /, "the ")} was made from is not on this computer (not in ${gameData}, ${oldDir}, or the example world). ${words.it} cannot ${words.act} without it.` };
  if (hit.dir === "/check/live") return { kind: "live" };
  if (hit.dir === "/check/example") return { kind: "example", from: example };
  return { kind: "parked", from: path.join(oldDir, hit.dir.slice("/check/old/".length)) };
}

/** Restore backup `name`. Resolves to the final state (also in restore.json). `minutes` = the players' warning. */
export async function applyRestore(p, io, name, { minutes = 5, extraEnv = {}, key = undefined, world = "keep" } = {}) {
  const other = runningJob(p, STATE_FILE);
  if (other) throw new Error(`A restore is already running (process ${other}).`);
  const updating = runningJob(p, "update.json");
  if (updating) throw new Error(`An update is running (process ${updating}). Wait for it to end.`);
  const making = runningJob(p, "world-live.json"); // SYS-platform-beta/console-make-world-live
  if (making) throw new Error(`A world is being made live (process ${making}). Wait for it to end.`);
  undoLeftSwap(p.data); // SYS-platform-beta/world-switch-killed-midway: a dead world switch's, before this looks for game data
  const t = tools(p, io, extraEnv);
  const st = newState(name, io.now(), process.pid);
  let cur = -1;
  const save = () => writeStateFile(p, STATE_FILE, st);
  const begin = (n) => {
    cur = STEPS.indexOf(n);
    st.steps[cur].state = "running";
    io.say(`${n}...`);
    save();
  };
  const note = (detail) => { st.steps[cur].detail = detail; io.say(`  ${detail}`); save(); };
  const ok = (detail = "") => { if (detail) st.steps[cur].detail = detail; st.steps[cur].state = "done"; if (detail) io.say(`  ${detail}`); save(); };
  const finish = (status, message) => {
    st.status = status;
    st.message = message.trim();
    st.endedAt = new Date(io.now()).toISOString();
    for (const s of st.steps) if (s.state === "waiting") s.state = "skipped";
    io.say(message);
    save();
    return st;
  };
  const dbDir = path.join(p.data, "db");
  const backupsDir = path.join(dbDir, "backups");
  const staged = path.join(backupsDir, STAGED);
  const contentStaged = path.join(backupsDir, CONTENT_STAGED);
  const editorStaged = path.join(backupsDir, EDITOR_STAGED);
  const dropStaged = () => { for (const s of [staged, contentStaged, editorStaged]) for (const f of [s, `${s}-journal`, `${s}-wal`, `${s}-shm`]) fs.rmSync(f, { force: true }); };
  const fail = (detail, message) => {
    if (cur >= 0) { st.steps[cur].state = "failed"; st.steps[cur].detail = detail; }
    dropStaged();
    return finish("failed", message ?? `The restore stopped: ${detail} Nothing was changed.`);
  };
  save();

  // 1. Check the backup: the engine stages it (decrypted, checked, migrated, closed); the live file is not touched.
  begin("Check the backup");
  if (!BACKUP_NAME.test(String(name)) || !fs.existsSync(path.join(backupsDir, name))) return fail(`There is no backup called ${name}.`);
  const when = shownTime(backupAt(name));
  // The words use this computer's clock; the console swaps `when` for the viewer's own time (console-restore-card-staleness).
  st.when = when;
  if (!t.engineId()) return fail("The game server is not running. Start it first, or restore by hand (deploy/guide/index.html#restore).");
  // An encrypted backup: the sysop's key on stdin. With none, the CLI uses this host's old key file if it still has one
  // (a host that never moved its key), else refuses with "Enter the backup key", nothing changed.
  const stageArgs = ["backup", "stage", name, CLOSE_TEXT, "--world", world === "backup" ? "backup" : "keep"];
  const r1 = key ? t.cli([...stageArgs, "--key-stdin"], 600_000, key) : t.cli(stageArgs, 600_000);
  const facts = r1.status === 0 ? lastJson(r1) : undefined;
  if (!facts) return fail(r1.status === 0 ? "The game server did not say what it found." : (r1.stderr || r1.stdout).trim().split("\n").at(-1) || "The check failed.");
  if (facts.integrity !== "ok") return fail(`The backup is damaged (${facts.integrity}).`);
  if (facts.schemaVersion > facts.supported) return fail(`The backup was made by a newer version of the game (schema ${facts.schemaVersion}; this one runs ${facts.supported}).`);
  if (!fs.existsSync(staged)) return fail("The checked copy is not in the backup folder.");
  st.facts = { accounts: facts.accounts, players: facts.players, schema: facts.schemaVersion, build: facts.build ?? null };
  // editor-restore-content-pairing: only an "other" pairing has a pick; the engine refused a take it could not do
  const pairing = facts.world ?? null;
  const takeWorld = world === "backup" && pairing?.kind === "other" && facts.contentFile === CONTENT_STAGED && fs.existsSync(contentStaged);
  if (world === "backup" && !takeWorld) return fail("The backup's world was not staged.");
  st.world = pairing?.kind === "other" ? { pick: takeWorld ? "backup" : "keep", backup: pairing.backup.rev, live: pairing.live.rev } : null;
  const liveSnapshot = facts.liveSnapshot ?? null;
  // editor-restore-take-world-game-data: a taken world needs its own game data; none here = refused, nothing changed
  let gameMove = null;
  if (takeWorld) {
    const g = findWorldGameData(p, t, facts.contentSource ?? null);
    if (g.error) return fail(g.error);
    if (g.kind !== "live") gameMove = g;
  }
  const gameLine = !gameMove ? "" : gameMove.kind === "example" ? " Its game data is the example world, Tallowmere, from this version: it is copied in." : ` Its game data is in ${gameMove.from}.`;
  const worldLine = st.world ? ` It ran on world revision ${st.world.backup}; the live world is revision ${st.world.live}. ${takeWorld ? `The backup's world goes back with it.${gameLine}` : "The live world stays."}` : "";
  ok(`It is whole. It has ${plural(facts.accounts, "account")} and ${plural(facts.players, "character")}. ${facts.build ? `Made by version ${facts.build}.` : "Version unknown."}${worldLine}`);

  // 2. Warn the players and close the game (deploy/update.mjs's countdown; the switch is in the live DB).
  begin("Warn the players and close the game");
  const c2 = await closeTheGame(t, io, { minutes, text: CLOSE_TEXT, note });
  if (c2.outcome === "no-answer") return fail("The game did not answer the Close the Game switch.");
  st.close = c2.close;
  save();
  if (c2.outcome === "refused") return fail(`The game did not take Close the Game: ${c2.detail}`);
  if (c2.outcome === "cancelled") {
    st.steps[cur].state = "failed";
    st.steps[cur].detail = "The close was cancelled in the console or replaced by a restart.";
    dropStaged();
    return finish("cancelled", "The restore was cancelled before the game closed. Nothing was changed.");
  }
  if (c2.outcome === "timeout") return fail("The game did not close in time.", "The restore stopped: the game did not close in time. Nothing was changed.");
  ok("The game is closed and everyone is logged off.");
  const restoreText = () => t.cli(["maintenance", "text", st.close.text || "clear"]);

  // 3. Stop the game. First the live settings go into the staged file (restore-brings-back-settings, owner s541: a restore
  // puts back the game, not the server's settings), as late as the running engine allows, so a change made during the
  // countdown is kept too. The flag file keeps the watchdog from starting it again meanwhile.
  begin("Stop the game");
  const k3 = t.cli(["backup", "keep-settings"]);
  if (!(k3.status === 0 && lastJson(k3))) {
    const why = (k3.stderr || k3.stdout || "").trim().split("\n").at(-1) || "it did not say why";
    const reopened = !st.close.wasClosed && restoreText().status === 0 && t.cli(["maintenance", "off"]).status === 0;
    return fail(`The server settings could not be kept: ${why}`,
      `The restore stopped: the server settings could not be kept (${why}). Nothing was swapped. ${reopened ? "The game is open again." : st.close.wasClosed ? "The game stays closed, as it was." : "The game is closed. Open it from the Close the Game card."}`);
  }
  note("The server settings are kept. Only the game goes back.");
  const watchdogFlag = path.join(p.stateDir, "maintenance");
  fs.mkdirSync(p.stateDir, { recursive: true });
  fs.writeFileSync(watchdogFlag, `restore ${name} ${new Date(io.now()).toISOString()}\n`);
  t.cli(["queue", "log", "engine-stop"]);
  const s3 = t.compose(["stop", "engine"]);
  if (s3.status !== 0) {
    fs.rmSync(watchdogFlag, { force: true });
    return fail(`The game did not stop: ${tail(s3)}`, `The restore stopped: the game is closed but did not stop (${tail(s3)}). Nothing was swapped. Open it from the Close the Game card.`);
  }
  ok("The server settings are kept. The game is saved and stopped.");

  const handBack = () => {
    let last;
    try { last = JSON.parse(fs.readFileSync(p.watchdogState, "utf8")).lastPassAt; } catch { last = undefined; }
    if (last && io.now() - Date.parse(last) < 5 * 60_000) fs.writeFileSync(watchdogFlag, `release-on-start restore ${name} ${new Date(io.now()).toISOString()}\n`);
    else fs.rmSync(watchdogFlag, { force: true });
  };
  // SYS-platform-beta/update-progress-not-clock: ends on engine_started, a crash, 5 minutes with no change or the 30-minute backstop
  let held = false; // the last start was refused: another game server has players.db
  const startedWithin = async (since) => {
    const seen = {};
    const w = await waitForStart({
      now: io.now, sleep: io.sleep,
      probe: () => {
        if (/engine_started/.test(t.compose(["logs", "--since", since, "engine"]).stdout)) return { done: true };
        return crashCheck(t.engineHealth(), seen, () => t.compose(["logs", "--since", since, "engine"])) ?? { signal: "waiting" };
      },
    });
    held = w.detail === STORE_HELD;
    return w.ok;
  };
  const answers = async () => {
    for (let i = 0; i < 6; i++) {
      if (engineStatus(t)) return true;
      await io.sleep(5_000);
    }
    return false;
  };
  const startEngine = () => {
    const since = new Date(io.now()).toISOString();
    return { since, r: t.compose(["start", "engine"]) };
  };

  // 4. Keep a copy of the current players, where the Backup list shows it.
  begin("Keep a copy of the current players");
  const stamp = stampOf(io.now());
  const keepName = `players-${stamp}-before-restore.db`;
  const kept = []; // [name in db/, name in backups/]
  // players-db-wal-mode: a -wal left by an unclean stop goes with the file (SQLite pairs `<name>-wal`; `backup mark` folds it
  // in and sets the copy back to one file); a -shm is only the running engine's index of the -wal and is never copied.
  for (const f of fs.readdirSync(dbDir)) {
    if (f === "players.db") kept.push([f, keepName]);
    else if (f.startsWith("players.db-") && f !== "players.db-shm") kept.push([f, `${keepName}${f.slice("players.db".length)}`]);
  }
  try {
    for (const [from, to] of kept) copyWhole(path.join(dbDir, from), path.join(backupsDir, to)); // never half a copy in the list
  } catch (e) {
    for (const [, to] of kept) for (const f of [to, `${to}.tmp`]) fs.rmSync(path.join(backupsDir, f), { force: true });
    const s4 = startEngine();
    if (s4.r.status === 0) handBack();
    return fail(`The copy failed: ${e.message}.`, `The restore stopped: the copy of the current players failed (${e.message}). Nothing was swapped. ${s4.r.status === 0 ? "The game is starting again, closed" : "The game is closed and stopped: start it from the Game Server card"}. Open it from the Close the Game card.`);
  }
  ok(kept.length ? `Saved as ${keepName}. It shows in the list as "before restore".` : "There was no player file to keep.");
  // SYS-platform-beta/before-restore-build-stamp: the live DB carries no build stamp, so neither does the raw copy. Once the
  // same engine answers again, it writes its own build into the copy (no sqlite on the host). Best effort: a miss leaves
  // "version unknown" on the list, nothing worse.
  const markKept = () => { if (kept.length) t.cli(["backup", "mark", keepName, ...(liveSnapshot ? ["--content", liveSnapshot] : [])]); };

  const replacedDir = path.join(dbDir, "restore-replaced", stamp);
  const failedDir = path.join(dbDir, "restore-failed", stamp);
  // the players' files in the db folder, and the world's (its editor.db with it, editor-addon-move M2) when that is taken back too
  const dbFiles = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir) : []).filter((f) => ["players.db", ...(takeWorld ? ["content.db", "editor.db"] : [])].some((db) => f === db || f.startsWith(`${db}-`)));
  const moves = (from, to) => dbFiles(from).map((f) => ({ op: "move", from: path.join(from, f), to: path.join(to, f) }));
  let aside = null; // step 5's moves of the live files; `put.done` past them = the files in the db folder are the backup's
  const put = { done: 0 };
  // editor-restore-take-world-game-data: step 5's game data swap, one entry per change, so a rollback (even of a swap that
  // failed halfway) undoes exactly what was done. The game-data folder itself stays: it is the engine's bind mount.
  const gameData = path.join(p.data, "game-data");
  const gameAside = path.join(p.data, "old-game-data", `${stamp}-restore`);
  const gameSwap = gameDataSwap(gameData, gameAside, () => gameMove, p.data);
  // Going back: the restored file aside, the file step 5 replaced back, the same engine started. That file was closed at
  // step 2, so it boots closed; it opens again only when the game was open before and it answers.
  let since6; // step 6's start: the log of the server that got the backup
  const rollBack = async (why) => {
    st.steps[cur].state = "failed";
    st.steps[cur].detail = why;
    save();
    t.compose(["stop", "engine"]);
    // The start may have failed for another reason while the server still waited for the other one.
    if (since6 && !held && storeRefused(t.compose(["logs", "--since", since6, "engine"]))) {
      held = true;
      why += ` Also, ${STORE_HELD}.`;
      st.steps[cur].detail = why;
      save();
    }
    // SYS-platform-beta/second-engine-same-store: never move a player file another server has open. The backup's file went in alone, so
    // a -wal or -shm beside it is that server's, and the file stays. With none, it opened the file step 5 replaced (or none yet):
    // putting that one back is right for it too.
    if (held && aside && put.done >= aside.length && ["-wal", "-shm"].some((x) => fs.existsSync(path.join(dbDir, `players.db${x}`)))) {
      dropStaged();
      return finish("failed", `${why} That server is using the backup's players now, so nothing was moved. The players from before the restore are in ${replacedDir}${kept.length ? `, and in the list as ${keepName}` : ""}. Stop the other server, then start this one from the Game Server card on Server › Updates.`);
    }
    io.say(`  ${why} Putting the players back as they were.`);
    // Files of step 5 not moved yet are still the live ones and stay. The list replaces step 5's, so a run killed from here on
    // ends with the players and the live world back. Its game data goes back after it, held by the note until it is whole.
    const back5 = [...(aside && put.done >= aside.length ? moves(dbDir, failedDir) : []), ...moves(replacedDir, dbDir)];
    const wentIn = back5.some((s) => s.to.startsWith(failedDir));
    if (back5.length) switchFiles(p.data, gameMove ? [gameSwap.unswapStep(), ...back5] : back5);
    if (gameMove) gameSwap.unswap(); // editor-restore-take-world-game-data
    dropStaged();
    try { fs.rmdirSync(replacedDir); } catch { /* not there */ }
    const s = startEngine();
    const where = wentIn ? `The backup's file is in ${failedDir}.` : "";
    if (s.r.status !== 0 || !(await startedWithin(s.since))) {
      return finish("failed", `${why} The players are back as they were, but the game server did not start again (${tail(s.r) || (held ? STORE_HELD : "it did not report that it started")}). Start it from the Game Server card on Server › Updates. ${where}`);
    }
    handBack();
    const back = await answers();
    if (back) markKept();
    const opened = back && !st.close.wasClosed && restoreText().status === 0 && t.cli(["maintenance", "off"]).status === 0;
    if (st.close.wasClosed) return finish("rolled-back", `${why} The players are back as they were. The game stays closed, as it was. ${where}`);
    if (!opened) return finish("rolled-back", `${why} The players are back as they were, but the game stays closed: ${back ? "it did not open" : "it does not answer"}. Check it, then open it from the Close the Game card. ${where}`);
    return finish("rolled-back", `${why} The players are back as they were, and the game is open. ${where}`);
  };

  // 5. Put the backup in place.
  begin("Put the backup in place");
  try {
    if (gameMove) gameSwap.swap(); // killed before the list below: the note holds the folder, and the next restore puts it back
    aside = moves(dbDir, replacedDir);
    const into = [[staged, "players.db"]];
    if (takeWorld) into.push([contentStaged, "content.db"]);
    // editor-addon-move M2: the taken world's editor.db when its snapshot had one (none: the live one went aside above,
    // and the engine's first editor open copies the taken world's own editor rows out of its content.db)
    if (takeWorld && fs.existsSync(editorStaged)) into.push([editorStaged, "editor.db"]);
    switchFiles(p.data, [...aside, ...into.map(([from, f]) => ({ op: "move", from, to: path.join(dbDir, f) })), { op: "remove", path: path.join(dbDir, SWAP_NOTE) }], put);
    finishSwap(p.data);
  } catch (e) {
    return rollBack(`The swap failed: ${e.message}.`);
  }
  const gameDone = gameMove ? ` The game data of the backup's world is back in ${gameData}; the files it replaced are in ${gameAside}.` : "";
  ok(`The backup from ${when} is now the player file. The file it replaced is in ${replacedDir}.${takeWorld ? ` The backup's world (revision ${st.world.backup}) is back too. The world it replaced (revision ${st.world.live}) is there too.${gameDone}` : ""}`);

  // 6. Start and check: it boots closed (step 1 closed the file), answers, and holds the backup's players.
  begin("Start and check");
  const s6 = startEngine();
  since6 = s6.since;
  if (s6.r.status !== 0) return rollBack(`The game server did not start: ${tail(s6.r)}.`);
  if (!(await startedWithin(s6.since))) return rollBack(held ? `The game server did not start: ${STORE_HELD}.` : "The game server did not report that it started.");
  if (!(await answers())) return rollBack("The game server started but does not answer.");
  handBack();
  markKept();
  const c6 = closeState(t);
  if (!c6?.on) t.cli(["maintenance", "on"]); // never expected: the staged file was closed before it went in
  const list = listBackups(p, io, extraEnv);
  const live = list.live;
  const same = live && live.accounts === st.facts.accounts && live.players === st.facts.players;
  const counts = `${plural(st.facts.accounts, "account")} and ${plural(st.facts.players, "character")}`;
  ok(same ? `It answers, with ${counts}, as the backup has. The game is closed.`
    : `It answers, but the counts differ: the backup has ${counts}; the game now has ${live ? `${plural(live.accounts, "account")} and ${plural(live.players, "character")}` : "counts it did not say"}. The game is closed.`);
  // The console drops `closedText` once the game has been opened since, so the card never says both.
  st.closedText = "The game is closed. Check it, then open it.";
  const worldDone = !st.world ? "" : st.world.pick === "backup" ? ` The backup's world (revision ${st.world.backup}) is back too.` : ` The live world stays (revision ${st.world.live}).`;
  return finish("done", `The backup from ${when} is in place.${worldDone} ${st.closedText}${same ? "" : " The counts differ from the backup's: look before you open it."}`);
}

// ---------------------------------------------------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------------------------------------------------

export function parseRestoreArgs(argv) {
  const o = { verb: argv[0], name: null, minutes: 5, json: false, env: null, keyStdin: false, keyFrom: null, world: "keep" };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") o.json = true;
    else if (a === "--env") o.env = argv[++i];
    else if (a === "--minutes") o.minutes = Number(argv[++i]);
    else if (a === "--key-stdin") o.keyStdin = true;
    else if (a === "--key-from") o.keyFrom = argv[++i];
    else if (a === "--world") o.world = argv[++i];
    else if (!o.name && o.verb === "apply" && !a.startsWith("--")) o.name = a;
    else throw new Error(`Unknown option ${a}. Use: list | apply <backup name> [--minutes N] [--key-stdin] [--world keep|backup] | status, with --env FILE and --json.`);
  }
  if (!["list", "apply", "status"].includes(o.verb)) throw new Error("Use: node deploy/restore.mjs list | apply <backup name> [--minutes N] | status");
  if (o.verb === "apply" && !o.name) throw new Error("apply needs the backup's name, for example: apply players-20261113T205600Z.db");
  if (o.verb === "apply" && !BACKUP_NAME.test(o.name)) throw new Error(`${o.name} is not a backup name. Use a name from the list, with no folder.`);
  if (!(Number.isInteger(o.minutes) && o.minutes >= 0 && o.minutes <= 1440)) throw new Error("--minutes: a whole number 0-1440");
  if (o.world !== "keep" && o.world !== "backup") throw new Error(`--world is keep or backup, not ${o.world}.`);
  return o;
}

/** The backup key from the console's one-time socket (it answers the first connection, then closes). */
export function keyFromSocket(where, timeoutMs = 30_000) {
  return new Promise((resolve, reject) => {
    let text = "";
    const sock = net.connect(where);
    const timer = setTimeout(() => { sock.destroy(); reject(new Error("the console did not hand over the backup key")); }, timeoutMs);
    sock.setEncoding("utf8");
    sock.on("data", (d) => { text += d; if (text.length > 4096) sock.destroy(); });
    sock.on("end", () => { clearTimeout(timer); resolve(text); });
    sock.on("error", (e) => { clearTimeout(timer); reject(new Error(`the backup key could not be read from the console (${e.message})`)); });
  });
}

async function main() {
  const o = parseRestoreArgs(process.argv.slice(2));
  const envFile = path.resolve(o.env || process.env.LAZARUSMUD_WATCHDOG_ENV_FILE || path.join(process.env.LAZARUSMUD_DATA || path.join(os.homedir(), "lazarusmud-data"), "watchdog.env"));
  if (!fs.existsSync(envFile)) throw new Error(`No ${envFile}. Pass --env with your install's watchdog.env.`);
  const envText = fs.readFileSync(envFile, "utf8");
  const p = installPaths(envText, envFile, path.dirname(fileURLToPath(import.meta.url)));
  const extraEnv = composeEnv(envText, p);
  if (o.verb === "status") {
    const st = readState(p);
    if (o.json) return console.log(JSON.stringify(st));
    if (!st) return console.log("No restore has run here.");
    console.log(`${st.status}: ${st.name}. ${st.message}`);
    for (const s of st.steps) console.log(`  [${s.state}] ${s.name}${s.detail ? `: ${s.detail}` : ""}`);
    return;
  }
  if (o.verb === "list") {
    const r = listBackups(p, realIo, extraEnv);
    if (o.json) return console.log(JSON.stringify(r));
    if (r.error) { console.log(r.error); process.exitCode = 1; return; }
    for (const b of r.backups) console.log(`${b.name}  ${shownTime(new Date(b.at))}  ${b.size} bytes  ${b.encrypted ? "encrypted" : `schema ${b.schema ?? "?"}`}  ${b.build ?? "version unknown"}${b.label ? `  (${b.label})` : ""}`);
    return;
  }
  const key = o.keyStdin ? fs.readFileSync(0, "utf8") : o.keyFrom ? await keyFromSocket(o.keyFrom) : undefined;
  const st = await applyRestore(p, o.json ? { ...realIo, say: () => {} } : realIo, o.name, { minutes: o.minutes, extraEnv, key, world: o.world });
  if (o.json) console.log(JSON.stringify(st));
  process.exitCode = st.status === "done" ? 0 : 1;
}

if (startedDirectly(import.meta.url)) {
  main().catch((e) => { console.error(`The restore stopped: ${e.message}`); process.exit(1); });
}
