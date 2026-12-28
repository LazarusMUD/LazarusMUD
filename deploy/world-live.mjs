#!/usr/bin/env node
// SYS-platform-beta/console-make-world-live: make one of the server's other worlds the live one, from the console's Worlds card or
// by hand.
//
//   node deploy/world-live.mjs apply <world id> [--minutes N] [--characters keep|fresh]
//                                                              close the game, switch worlds, start it again (closed)
//   node deploy/world-live.mjs status [--json]                  the last run's steps
//   Common: --env FILE (the install's watchdog.env; default $LAZARUSMUD_DATA/watchdog.env, else ~/lazarusmud-data/watchdog.env)
//
// The engine does the switch itself (`world make-live <id> --yes`, admin/worldSwitch.ts makeWorldLive): a backup of the players
// first, then the characters are kept when the world is a copy of the live one (owner s824, content/lineage.ts), or every
// character starts fresh with the accounts kept (owner s614) for any other world; the old live world stays in the list of
// worlds. `--characters` is what the console showed the sysop: step 1 refuses when `world info` now says the other, and the
// engine checks it again. This job is the host part, built from the
// pieces deploy/restore.mjs uses (update.mjs's countdown, the watchdog's flag file, the state file the console shows):
//  1. Check the world: the running engine's CLI (`world info <id>`) says whether the world was ever edited and which game
//     data it was imported from. The boot-rebuild guard: a world with no edits whose import source is not the live
//     game-data would be rebuilt from game-data on the next boot (content/serverLoad.ts sourceCheck), so its own game data
//     must go in with it. It is found as a restore finds a taken world's (restore.mjs findWorldGameData: the live
//     game-data, a folder parked in old-game-data/, or this release's example world). None found = refused here, nothing
//     changed. An edited world is never rebuilt, so it needs no swap.
//  2. Warn the players and close the game (countdown, text CLOSE_TEXT). Cancelled = nothing changed.
//  3. Stop the game (the watchdog's flag file first, so it does not start it again).
//  4. Make the world live: that world's game data in place when step 1 found it elsewhere (the live files parked in
//     old-game-data/<stamp>-world-live/, so the old world can find them again), then `world make-live` in a one-off
//     container. A refusal there (it checks everything before it moves anything) puts the game data back and starts the old
//     world again, opened again only if it was open.
//  5. Start and check: engine_started since the start, it answers. The new world boots closed (the switch carried Close
//     the game over from step 2), so the sysop looks first and opens it from the console.
// Killed at any point, the next start of the game runs the old game whole or the new world whole
// (SYS-platform-beta/world-switch-killed-midway): game-data-swap.mjs for the game data, the engine's admin/switchJournal.ts for the rest.
// Never while an update or a restore runs, and never two at once.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { finishSwap, gameDataSwap, switchLeft, undoLeftSwap } from "./game-data-swap.mjs";
import { composeEnv, findWorldGameData, stampOf } from "./restore.mjs";
import { crashCheck, STORE_HELD, waitForStart } from "./start-wait.mjs";
import { startedDirectly } from "./started-directly.mjs";
import { closeTheGame, engineStatus, installPaths, readStateFile, realIo, runningJob, tail, tools, writeStateFile } from "./update.mjs";

/** A world's folder name under db/worlds/ (content/worlds.ts WORLD_ID). Never "live": that one is live already. */
export const WORLD_ID = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
export const CLOSE_TEXT = "Changing to a new world.";
export const STATE_FILE = "world-live.json";

export const STEPS = [
  "Check the world",
  "Warn the players and close the game",
  "Stop the game",
  "Make the world live",
  "Start and check",
];

export function newState(id, now, pid) {
  return {
    id, pid, status: "running", startedAt: new Date(now).toISOString(), endedAt: null, message: "", close: null,
    steps: STEPS.map((n) => ({ name: n, state: "waiting", detail: "" })),
  };
}

export function readState(p) {
  return readStateFile(p, STATE_FILE);
}

const lastJson = (r) => {
  try { return JSON.parse(r.stdout.trim().split("\n").at(-1)); } catch { return undefined; }
};
const lastLine = (r) => (r.stderr || r.stdout || "").trim().split("\n").at(-1) || "";
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * The boot-rebuild guard (step 1), from `world info`'s answer: null when the world can go live on the game data in place
 * (it was edited, or it was imported from the live game-data), { move } when its own game data must go in with it, or
 * { error } (nothing changed).
 */
export function gameDataFor(p, t, info) {
  if (info.edited) return null;
  const name = info.name ?? info.id;
  const g = findWorldGameData(p, t, info.importedFrom ?? null, { whose: `The world ${name}`, it: "It", act: "be made live" });
  if (g.error) return { error: g.error };
  return g.kind === "live" ? null : { move: g };
}

/** Make world `id` live. Resolves to the final state (also in world-live.json). `minutes` = the players' warning. */
export async function applyWorldLive(p, io, id, { minutes = 5, extraEnv = {}, characters = null } = {}) {
  const other = runningJob(p, STATE_FILE);
  if (other) throw new Error(`A world is already being made live (process ${other}).`);
  for (const [file, what] of [["update.json", "An update"], ["restore.json", "A backup restore"]]) {
    const pid = runningJob(p, file);
    if (pid) throw new Error(`${what} is running (process ${pid}). Wait for it to end.`);
  }
  undoLeftSwap(p.data); // a run of this job, or the installer's, that died between the game data and the switch
  const t = tools(p, io, extraEnv);
  const st = newState(id, io.now(), process.pid);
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
    st.message = message;
    st.endedAt = new Date(io.now()).toISOString();
    for (const s of st.steps) if (s.state === "waiting") s.state = "skipped";
    io.say(message);
    save();
    return st;
  };
  const fail = (detail, message) => {
    if (cur >= 0) { st.steps[cur].state = "failed"; st.steps[cur].detail = detail; }
    return finish("failed", message ?? `Nothing was changed: ${detail}`);
  };
  save();

  // 1. Check the world, and the boot-rebuild guard.
  begin("Check the world");
  if (!WORLD_ID.test(String(id)) || id === "live") return fail(`There is no other world called ${id}.`);
  if (!t.engineId()) return fail("The game server is not running. Start it first.");
  const r1 = t.cli(["world", "info", id]);
  const info = r1.status === 0 ? lastJson(r1) : undefined;
  if (!info) return fail(r1.status === 0 ? "The game server did not say what it found." : lastLine(r1) || "The check failed.");
  const name = info.name ?? id;
  st.name = name;
  if (info.characters !== "keep" && info.characters !== "fresh") return fail("The game server did not say what happens to the characters. Update the game first.");
  if (characters && characters !== info.characters) {
    return fail(info.characters === "keep"
      ? `${name} is a copy of the live world now, so the characters would be kept, not started fresh. Nothing was changed. Reload the page and check again.`
      : `${name} is not a copy of the live world now, so every character would start fresh. Nothing was changed. Reload the page and check again.`);
  }
  st.characters = info.characters;
  const g = gameDataFor(p, t, info);
  if (g?.error) return fail(g.error);
  const gameMove = g?.move ?? null;
  const gameLine = !gameMove ? "" : gameMove.kind === "example" ? " Its game data is the example world from this version: it is copied in." : ` Its game data is in ${gameMove.from}: it goes back in.`;
  ok(`${name} is ready to go live (revision ${info.revision}${info.edited ? ", edited" : ""}). ${info.characters === "keep" ? "It is a copy of the live world, so the characters are kept." : "Every character starts fresh."}${gameLine}`);

  // 2. Warn the players and close the game.
  begin("Warn the players and close the game");
  const c2 = await closeTheGame(t, io, { minutes, text: CLOSE_TEXT, note });
  if (c2.outcome === "no-answer") return fail("The game did not answer the Close the Game switch.");
  st.close = c2.close;
  save();
  if (c2.outcome === "refused") return fail(`The game did not take Close the Game: ${c2.detail}`);
  if (c2.outcome === "cancelled") {
    st.steps[cur].state = "failed";
    st.steps[cur].detail = "The close was cancelled in the console or replaced by a restart.";
    return finish("cancelled", "Making the world live was cancelled before the game closed. Nothing was changed.");
  }
  if (c2.outcome === "timeout") return fail("The game did not close in time.");
  ok("The game is closed and everyone is logged off.");
  const reopen = () => !st.close.wasClosed && t.cli(["maintenance", "text", st.close.text || "clear"]).status === 0 && t.cli(["maintenance", "off"]).status === 0;

  // 3. Stop the game.
  begin("Stop the game");
  const watchdogFlag = path.join(p.stateDir, "maintenance");
  fs.mkdirSync(p.stateDir, { recursive: true });
  fs.writeFileSync(watchdogFlag, `world-live ${id} ${new Date(io.now()).toISOString()}\n`);
  t.cli(["queue", "log", "engine-stop"]);
  const s3 = t.compose(["stop", "engine"]);
  if (s3.status !== 0) {
    fs.rmSync(watchdogFlag, { force: true });
    return fail(`The game did not stop: ${tail(s3)}`, `Nothing was changed: the game is closed but did not stop (${tail(s3)}). Open it from the Close the Game card.`);
  }
  ok("The game is saved and stopped.");

  const handBack = () => {
    let last;
    try { last = JSON.parse(fs.readFileSync(p.watchdogState, "utf8")).lastPassAt; } catch { last = undefined; }
    if (last && io.now() - Date.parse(last) < 5 * 60_000) fs.writeFileSync(watchdogFlag, `release-on-start world-live ${id} ${new Date(io.now()).toISOString()}\n`);
    else fs.rmSync(watchdogFlag, { force: true });
  };
  // update-progress-not-clock: ends on engine_started, a crash, 5 minutes with no change or the 30-minute backstop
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
    // cap: source deploy/restore.mjs answers() (6 tries 5 s apart)
    for (let i = 0; i < 6; i++) {
      if (engineStatus(t)) return true;
      await io.sleep(5_000);
    }
    return false;
  };
  const start = async () => {
    const since = new Date(io.now()).toISOString();
    const r = t.compose(["start", "engine"]);
    if (r.status !== 0) return { ok: false, why: tail(r) || "it did not start" };
    if (!(await startedWithin(since))) return { ok: false, why: held ? STORE_HELD : "it did not report that it started" };
    handBack();
    return { ok: true, answers: await answers() };
  };

  // 4. Make the world live: its game data first (when it lives elsewhere), then the engine's switch.
  begin("Make the world live");
  const stamp = stampOf(io.now());
  const gameData = path.join(p.data, "game-data");
  const gameAside = path.join(p.data, "old-game-data", `${stamp}-world-live`);
  const { swap, unswap } = gameDataSwap(gameData, gameAside, () => gameMove, p.data);
  const goBack = async (why) => {
    st.steps[cur].state = "failed";
    st.steps[cur].detail = why;
    io.say(`  ${why}`);
    save();
    unswap();
    const s = await start();
    if (!s.ok) return finish("failed", `${why} Nothing was changed, but the game server did not start again (${s.why}). Start it from the Game Server card on Server › Updates.`);
    if (st.close.wasClosed) return finish("failed", `${why} Nothing was changed. The game stays closed, as it was.`);
    return finish("failed", `${why} Nothing was changed. ${s.answers && reopen() ? "The game is open again." : "The game is closed: check it, then open it from the Close the Game card."}`);
  };
  try {
    if (gameMove) swap();
  } catch (e) {
    return goBack(`The game data could not be put in place: ${e.message}.`);
  }
  const r4 = t.compose(["run", "--rm", "--no-deps", "-T", "engine", "node", "dist/admin/cli.js", "world", "make-live", id, "--yes", "--characters", info.characters, "--json"], 600_000);
  // SYS-platform-beta/world-switch-killed-midway: a switch that began and stopped partway is finished by the start in step 5 (the
  // engine's list of moves holds its answer too). One that did not begin moved nothing.
  const made = (r4.status === 0 ? lastJson(r4) : undefined) ?? switchLeft(p.data)?.result;
  if (!made) return goBack(`The world was not made live: ${lastLine(r4) || "the game's tools did not say why"}.`);
  finishSwap(p.data);
  st.made = { characters: made.characters, backup: made.backup, accounts: made.accounts, players: made.players, keptAccounts: made.keptAccounts, keptPlayers: made.keptPlayers ?? 0, keptAs: made.keptAs ?? null, keptName: made.keptName ?? null };
  const chars = made.characters === "keep" ? `${plural(made.keptAccounts, "account")} and ${plural(made.keptPlayers ?? 0, "character")} kept` : `${plural(made.keptAccounts, "account")} kept, every character starts fresh`;
  const kept = made.keptAs ? ` The old live world stays in the list as ${made.keptName ?? made.keptAs}.` : "";
  ok(`${name} is the live world. The players were backed up first as ${made.backup} (${plural(made.accounts, "account")}, ${plural(made.players, "character")}); ${chars}.${kept}${gameMove ? ` The game data it replaced is in ${gameAside}.` : ""}`);

  // 5. Start and check. No going back from here by this job: the backup made at step 4 holds the players and the old world.
  begin("Start and check");
  const s5 = await start();
  if (!s5.ok) {
    return fail(`The game server did not start: ${s5.why}.`,
      `${name} is in place, but the game server did not start (${s5.why}). Start it from the Game Server card on Server › Updates. To go back, restore the backup ${made.backup} and take its world.`);
  }
  if (!s5.answers) return fail("The game server started but does not answer.", `${name} is in place and the game server started, but it does not answer. Check it on Server › Updates. To go back, restore the backup ${made.backup} and take its world.`);
  ok("It answers. The game is closed.");
  st.closedText = "The game is closed. Check the new world, then open it.";
  return finish("done", `${name} is the live world.${kept} ${st.closedText}`);
}

// ---------------------------------------------------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------------------------------------------------

export function parseWorldLiveArgs(argv) {
  const o = { verb: argv[0], id: null, minutes: 5, json: false, env: null, characters: null };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") o.json = true;
    else if (a === "--env") o.env = argv[++i];
    else if (a === "--minutes") o.minutes = Number(argv[++i]);
    else if (a === "--characters") o.characters = argv[++i];
    else if (!o.id && o.verb === "apply" && !a.startsWith("--")) o.id = a;
    else throw new Error(`Unknown option ${a}. Use: apply <world id> [--minutes N] [--characters keep|fresh] | status, with --env FILE and --json.`);
  }
  if (!["apply", "status"].includes(o.verb)) throw new Error("Use: node deploy/world-live.mjs apply <world id> [--minutes N] | status");
  if (o.verb === "apply" && !o.id) throw new Error("apply needs the world's id, the folder name under db/worlds/");
  if (o.verb === "apply" && (!WORLD_ID.test(o.id) || o.id === "live")) throw new Error(`${o.id} is not another world's id. Use a folder name from db/worlds/.`);
  if (o.characters !== null && o.characters !== "keep" && o.characters !== "fresh") throw new Error("--characters: keep or fresh");
  // cap: source deploy/restore.mjs parseRestoreArgs (the same warning range)
  if (!(Number.isInteger(o.minutes) && o.minutes >= 0 && o.minutes <= 1440)) throw new Error("--minutes: a whole number 0-1440");
  return o;
}

async function main() {
  const o = parseWorldLiveArgs(process.argv.slice(2));
  const envFile = path.resolve(o.env || process.env.LAZARUSMUD_WATCHDOG_ENV_FILE || path.join(process.env.LAZARUSMUD_DATA || path.join(os.homedir(), "lazarusmud-data"), "watchdog.env"));
  if (!fs.existsSync(envFile)) throw new Error(`No ${envFile}. Pass --env with your install's watchdog.env.`);
  const envText = fs.readFileSync(envFile, "utf8");
  const p = installPaths(envText, envFile, path.dirname(fileURLToPath(import.meta.url)));
  if (o.verb === "status") {
    const st = readState(p);
    if (o.json) return console.log(JSON.stringify(st));
    if (!st) return console.log("No world has been made live here.");
    console.log(`${st.status}: ${st.name ?? st.id}. ${st.message}`);
    for (const s of st.steps) console.log(`  [${s.state}] ${s.name}${s.detail ? `: ${s.detail}` : ""}`);
    return;
  }
  const st = await applyWorldLive(p, o.json ? { ...realIo, say: () => {} } : realIo, o.id, { minutes: o.minutes, characters: o.characters, extraEnv: composeEnv(envText, p) });
  if (o.json) console.log(JSON.stringify(st));
  process.exitCode = st.status === "done" ? 0 : 1;
}

if (startedDirectly(import.meta.url)) {
  main().catch((e) => { console.error(`The world was not made live: ${e.message}`); process.exit(1); });
}
