#!/usr/bin/env node
// SYS-platform-beta/update-command: update a release install to a newer release, from the console or by hand.
//
//   node deploy/update.mjs check [--json]                   is a newer release here? (fetches tags when the repo has a remote)
//   node deploy/update.mjs apply vX.Y.Z [--minutes N]       back up, swap in the release, check it, go back by itself on failure
//   node deploy/update.mjs prepare vX.Y.Z                    load the release's image and build its map data; the game stays open
//   node deploy/update.mjs rollback [--minutes N] [--expect code|restore|world]   go back to the release before the last update
//   node deploy/update.mjs status [--json]                  the last update's steps
//   node deploy/update.mjs restart-console                  restart the console service (the console's own Apply runs it)
//   Common: --env FILE (the install's watchdog.env; default $LAZARUSMUD_DATA/watchdog.env, else ~/lazarusmud-data/watchdog.env)
//   apply hands the update to the new release's own updater (a side checkout of its tag; `handOver`). Internal, for that
//   hand-over: --deploy-dir DIR (the install's deploy folder) and --handed-over.
//
// A release arrives the private route (platform-audit.md "update-command"): its tag pushed into this checkout
// (`git push <server>:<folder> vX.Y.Z`, or fetched from a remote) and its image + page files copied next to the game folder,
// where the installer looks for them. Two kinds:
//  - client only (no file the game server image is built from changed since the running engine's release): check out the
//    tag, unpack the new page (installer step 6). No restart; players pick it up on reload.
//  - engine: load the new image first, then close the game with a countdown (Close the game, players warned for N minutes,
//    SYS-platform-beta/maintenance-in-update), stop it, a plain copy of players.db, check out the tag, rerun the installer
//    (it starts the engine and waits for engine_started; the switch is in the DB, so the new engine boots closed), check
//    the engine answers with nobody inside, then open the game and restart the console onto the new code. A failure after
//    the stop puts back the old tag, the old players.db and the old engine; that one boots closed too and opens once it
//    answers. An update that halts leaves the game closed, and update.json says why.
//    Floor: this script runs from the release being left, so the switch is always there to go back to.
// The console starts this as its own process (outside the console's service, which it restarts at the end) and shows
// the progress it writes to <state>/update.json.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isClientOnly } from "./engine-input.mjs";
import { releaseTrust } from "./release-signature.mjs";
import { crashCheck, STORE_HELD, storeRefused, waitForStart } from "./start-wait.mjs";
import { startedDirectly } from "./started-directly.mjs";
import { edgePinFor, ensureCaddyfileHash, ensureLinkSecret, getEnvLine, imageArch, parseEngineLock, pruneOwnedImages, recordOwnedImages, syncEdgeImage, syncEngineImage } from "./install.mjs";

// ---------------------------------------------------------------------------------------------------------------------
// Pure helpers (exported for node --test)
// ---------------------------------------------------------------------------------------------------------------------

/** [major, minor, patch] of a release tag, or null. */
export function parseVersion(tag) {
  const m = /^v(\d+)\.(\d+)\.(\d+)$/.exec(String(tag ?? "").trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

export function compareVersions(a, b) {
  const x = parseVersion(a), y = parseVersion(b);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

/** The newest release tag above `current` (null when none, or when `current` is not a release tag). */
export function newestRelease(tags, current) {
  if (!parseVersion(current)) return null;
  const newer = tags.filter((t) => parseVersion(t) && compareVersions(t, current) > 0).sort(compareVersions);
  return newer.at(-1) ?? null;
}

/**
 * "client" when the changed files leave the engine image alone, else "engine". The fallback for a release whose lock has
 * no engine-input hash (see `kindFromLocks`): it cannot tell which web-client/src files the engine bundles, so any src
 * change counts as engine. `headless` (optional Set) names those files.
 */
export function releaseKind(changedFiles, headless) {
  return changedFiles.every((f) => isClientOnly(f, headless)) ? "client" : "engine";
}

/**
 * Engine or client-only from the two locks' engine-input hashes (SYS-platform-beta/update-client-only-narrower):
 * the same hash is "client", a different one "engine", and null when either lock has none (use `releaseKind`).
 */
export function kindFromLocks(oldLock, newLock) {
  const a = oldLock?.engineInput, b = newLock?.engineInput;
  if (!a || !b) return null;
  return a === b ? "client" : "engine";
}

/** The running engine's release tag from its image reference (name:vX.Y.Z@sha256:...), or null (a dev build). */
export function engineTag(imageRef) {
  const m = /:(v\d+\.\d+\.\d+)(?:@|$)/.exec(String(imageRef ?? ""));
  return m ? m[1] : null;
}

/** An annotated tag's message without the git header lines and any signature: the release notes. */
export function tagNotes(catFile) {
  const text = String(catFile ?? "");
  const body = text.includes("\n\n") ? text.slice(text.indexOf("\n\n") + 2) : text;
  return body.replace(/-----BEGIN (PGP|SSH) SIGNATURE-----[^]*$/, "").trim(); // release-signed-tags: SSH-signed tags
}

export const STEPS = {
  engine: [
    "Check the release files",
    "Back up the players",
    "Load the new game server",
    "Prepare the new version",
    "Warn the players and close the game",
    "Keep a copy to go back to",
    "Switch to the new version",
    "Start and check the new version",
    "Open the game",
    "Restart the console",
  ],
  // SYS-platform-beta/update-prebuild-map-data: `prepare` (the console's auto-prepare), recorded in prepare.json.
  prepare: ["Check the release files", "Load the new game server", "Prepare the new version"],
  client: ["Check the release files", "Back up the players", "Switch to the new version", "Put the new web page in place"],
  // SYS-platform-beta/update-rollback-button: the console's "Go Back to vX" (`rollback`). Recorded in update.json like an update.
  "rollback-engine": [
    "Check what can be undone",
    "Back up the players",
    "Warn the players and close the game",
    "Put the players in place",
    "Switch back to the old version",
    "Start and check the old version",
    "Open the game",
    "Restart the console",
  ],
  "rollback-client": ["Check what can be undone", "Switch back to the old version", "Put the old web page in place"],
};

/** A fresh progress record for update.json. */
export function newState(tag, from, kind, now, pid) {
  return {
    tag, from, kind, pid, status: "running", startedAt: new Date(now).toISOString(), endedAt: null, message: "",
    steps: STEPS[kind].map((name) => ({ name, state: "waiting", detail: "" })),
  };
}

/** watchdog.env text → the settings this script needs, with defaults as the installer writes them. */
export function installPaths(envText, envFile, scriptDir, deployDirArg = null) {
  const get = (k) => getEnvLine(envText, k) || "";
  const data = get("LAZARUSMUD_DATA") || path.dirname(envFile);
  // `--deploy-dir` (a handed-over updater runs from a side checkout, so its own folder is not the install's) wins.
  const deployDir = path.resolve(deployDirArg || get("LAZARUSMUD_COMPOSE_DIR") || scriptDir);
  const stateFile = get("WATCHDOG_STATE");
  return {
    envFile, data: path.resolve(data), engineEnv: path.resolve(get("LAZARUSMUD_ENV_FILE") || path.join(data, "engine.env")), deployDir, repo: path.dirname(deployDir), project: get("COMPOSE_PROJECT") || "lazarusmud",
    stateDir: stateFile ? path.dirname(path.resolve(stateFile)) : path.join(os.homedir(), ".lazarusmud"),
    watchdogState: stateFile ? path.resolve(stateFile) : "", port: Number(get("ADMIN_CONSOLE_PORT")) || 3600,
  };
}

/** The first release whose game server keeps the world's game text in db/content.db. */
export const WORDS_SAVED_SINCE = "v0.1.37";

/**
 * importer-addon-split I4: the new game server reads the game text only from the world itself, where every server since
 * WORDS_SAVED_SINCE has put it on its first start. An install older than that has it nowhere a new server looks, so it goes
 * through a release in between. The example world brings its own. { ok: true } or { ok: false, detail } (nothing written).
 */
export function gameTextSaved(p, from) {
  if (fs.existsSync(path.join(p.data, "game-data", ".example-world")) || compareVersions(from, WORDS_SAVED_SINCE) >= 0) return { ok: true };
  return { ok: false, detail: `This server (${from}) has not saved its game text into its world yet, and the new version reads it only there. Update to v0.1.46 first, let the game server start, then update again. Nothing was changed.` };
}

// ---------------------------------------------------------------------------------------------------------------------
// The work. `io` = { run(cmd, args, {cwd, env, timeout}) -> {status, stdout, stderr}, sleep(ms), now(), say(line) }.
// ---------------------------------------------------------------------------------------------------------------------

const DROP_ENV = ["TUNNEL_TOKEN", "COMPOSE_FILE", "LAZARUSMUD_LOCAL_PORT", "ENGINE_IMAGE", "EDGE_IMAGE", "BUILD_ID", "LAZARUSMUD_LINK_SECRET", "LAZARUSMUD_CONSOLE_SECRET", "LAZARUSMUD_DOORS_SECRET"];
/**
 * The console's env carries settings that would beat deploy/.env in compose and the installer; children get none.
 * This Node's own folder goes at the end of PATH: a background job gets the service manager's short PATH, and with a Node
 * from fnm or nvm pnpm is only beside that Node (s842: the update failed with the game closed, and so did going back).
 */
export function childEnv(env = process.env, execPath = process.execPath) {
  const e = { ...env };
  for (const k of DROP_ENV) delete e[k];
  const key = Object.keys(e).find((k) => k.toUpperCase() === "PATH") ?? "PATH"; // Windows spells it Path
  const have = (e[key] ?? "").split(path.delimiter).filter(Boolean);
  const own = path.dirname(execPath);
  if (!have.includes(own)) e[key] = [...have, own].join(path.delimiter);
  return e;
}

/** What the installer's shell scripts call, beyond what a shell has built in (deploy/linux/install-watchdog.sh, preflight.sh; launchd on a Mac). */
const SCRIPT_TOOLS = { linux: ["sed", "awk", "grep", "realpath", "systemctl"], darwin: ["launchctl"] };
/**
 * Asked while the game is still open: every tool an update and a Go back run, tried the way they run it. Returns what to
 * tell the sysop, or null. pnpm counts even when no package changed: the installer, which both run, refuses without it.
 */
export function toolProblem(p, io, sys = process.platform) {
  const runs = (cmd, args) => io.run(cmd, args, { cwd: p.repo, env: composeEnv(p), timeout: 120_000 }); // cap: internal a first pnpm run may fetch the pinned version
  const missing = [];
  const need = (name, cmd, args) => {
    const r = runs(cmd, args);
    if (r.status !== 0) missing.push(`${name} (${tail(r) || `exit ${r.status}`})`);
    return r;
  };
  need("git", "git", ["--version"]);
  need("pnpm", "pnpm", ["--version"]);
  need("tar", "tar", ["--version"]);
  if (need("Docker", "docker", ["version"]).status === 0) need("Docker Compose", "docker", ["compose", "version"]);
  if (sys === "win32") need("PowerShell", "powershell.exe", ["-NoProfile", "-Command", "exit 0"]);
  else {
    const sh = sys === "darwin" ? "/bin/zsh" : "bash";
    const r = need(path.basename(sh), sh, ["-c", 'for c in "$@"; do command -v "$c" >/dev/null || echo "$c"; done', "tools", ...SCRIPT_TOOLS[sys === "darwin" ? "darwin" : "linux"]]);
    const gone = r.status === 0 ? r.stdout.split("\n").map((x) => x.trim()).filter(Boolean) : [];
    missing.push(...gone.map((c) => `${c} (not found)`));
    if (sys === "linux" && !gone.includes("systemctl")) need("systemd for this user", "systemctl", ["--user", "show-environment"]);
  }
  if (!missing.length) return null;
  return `This needs ${missing.length === 1 ? "a tool that does" : "tools that do"} not run here: ${missing.join("; ")}. Fix that (deploy/guide/index.html#install-prereqs), then try again.`;
}

/**
 * The env for a compose call: `childEnv()` plus the install's own paths from watchdog.env (`installPaths`). compose.yaml
 * needs LAZARUSMUD_DATA and LAZARUSMUD_ENV_FILE, and deploy/.env does not carry them. The console starts an update through
 * `systemd-run --user`, whose job gets the user manager's env, not the console's: without this a rollback's
 * `compose up` failed ("required variable LAZARUSMUD_DATA is missing", v0.1.27 -> v0.1.28 on the VPS, s599).
 */
export function composeEnv(p, extra = {}) {
  return { ...childEnv(), LAZARUSMUD_DATA: p.data, LAZARUSMUD_ENV_FILE: p.engineEnv, ...extra };
}

/** Restart the installed console service (launchd / systemd --user / Task Scheduler) through consoleCtl.ts. */
export function restartConsoleService(p, io) {
  return io.run(process.execPath, [`--env-file=${p.envFile}`, "--import", "tsx", "src/admin/consoleCtl.ts", "restart"],
    { cwd: path.join(p.repo, "packages", "engine"), env: childEnv(), timeout: 60_000 });
}

/** git, compose and the engine's CLI for install `p` (shared with deploy/restore.mjs; `extraEnv` goes to compose). */
export function tools(p, io, extraEnv = {}) {
  // SYS-platform-beta/edge-link-auth: compose refuses every command without the link secret; an install from before the
  // edge has none, so it is made before the first one (the older compose files ignore it).
  ensureLinkSecret(p.deployDir);
  const git = (args) => io.run("git", args, { cwd: p.repo });
  const compose = (args, timeout = 300_000) => io.run("docker", ["compose", "-p", p.project, ...args], { cwd: p.deployDir, env: composeEnv(p, extraEnv), timeout });
  const engineId = () => compose(["ps", "-q", "engine"]).stdout.trim().split("\n")[0] || "";
  // `input` goes to the CLI on stdin (SYS-platform-beta/backup-identity-off-engine: a backup key, `--key-stdin`): memory only.
  const cli = (args, timeout = 60_000, input = undefined) => {
    const id = engineId();
    if (!id) return { status: 1, stdout: "", stderr: "the game server is not running" };
    if (input !== undefined) return io.run("docker", ["exec", "-i", id, "node", "dist/admin/cli.js", ...args, "--json"], { timeout, input });
    return io.run("docker", ["exec", id, "node", "dist/admin/cli.js", ...args, "--json"], { timeout });
  };
  const inspect = (id, format) => io.run("docker", ["inspect", "-f", format, id]);
  const runningImage = () => {
    const id = engineId();
    return id ? inspect(id, "{{.Config.Image}}").stdout.trim() : "";
  };
  // SYS-platform-beta/deploy-proxy-caddyfile-recreate: the health page asked of the proxy from inside its container, so
  // the answer comes through Caddy's own route (proxy -> edge -> engine) in both modes (no port is published behind the
  // tunnel). wget exits non-zero unless the edge says 200 (link up, game loop stepping).
  const proxyHealth = () => compose(["exec", "-T", "proxy", "wget", "-q", "-T", "5", "-O", "-", "http://127.0.0.1/healthz"], 30_000);
  // The engine container's state for the start wait (start-wait.mjs crashCheck): "exited 0" when compose lists none running.
  const engineHealth = () => {
    const id = engineId();
    return id ? inspect(id, "{{.State.Status}} {{.RestartCount}}").stdout.trim() : "exited 0";
  };
  return { git, compose, engineId, cli, inspect, runningImage, proxyHealth, engineHealth };
}

const sha256File = (f) => createHash("sha256").update(fs.readFileSync(f)).digest("hex");

/** Where the installer looks for a release's image and page files: next to the game folder, then in it. */
function findReleaseFile(p, name) {
  for (const dir of [path.dirname(p.repo), p.repo]) {
    const f = path.join(dir, name);
    if (fs.existsSync(f)) return f;
  }
  return null;
}

/** Is a newer release here, what kind, and is it ready to apply. Changes nothing (except fetching tags). */
export function checkForUpdate(p, io, { fetch = true, platform = imageArch(process.arch) } = {}) {
  const t = tools(p, io);
  const problems = [];
  const out = { ok: true, current: null, engine: null, latest: null, problems };
  if (!fs.existsSync(path.join(p.deployDir, "engine-image.json"))) {
    problems.push("This is not a release install (no deploy/engine-image.json), so it updates with git and the installer, not from the console.");
    out.ok = false;
    return out;
  }
  if (fetch && t.git(["remote"]).stdout.trim()) {
    const f = t.git(["fetch", "--tags", "--quiet"]);
    if (f.status !== 0) problems.push(`Could not reach the release source: ${(f.stderr || f.stdout).trim().split("\n").at(-1)}`);
  }
  out.current = t.git(["describe", "--tags", "--exact-match", "HEAD"]).stdout.trim() || null;
  out.engine = engineTag(t.runningImage());
  const base = out.engine ?? out.current;
  const tags = t.git(["tag", "--list", "v*"]).stdout.split("\n").map((s) => s.trim()).filter(Boolean);
  const tag = newestRelease(tags, out.current ?? base);
  if (!out.current) problems.push("This folder is not on a release tag (git describe found none).");
  if (!tag) return out;
  const latest = { tag, notes: tagNotes(t.git(["cat-file", "tag", tag]).stdout), kind: "engine", ready: false, missing: [] };
  out.latest = latest;
  // SYS-platform-beta/release-signed-tags: the tag must carry the release key's signature, checked against the signers file
  // of the release running here (deploy/release-signature.mjs). Its lock and checksums are trusted only after that.
  const trust = releaseTrust(t.git, tag, "HEAD");
  latest.signed = trust.ok && trust.signed;
  if (!trust.ok) { latest.missing.push(trust.message); return out; }
  if (trust.signed) latest.signer = trust.fingerprint;
  let lock;
  try { lock = parseEngineLock(t.git(["show", `${tag}:deploy/engine-image.json`]).stdout); } catch (e) { latest.missing.push(e.message); latest.kind = "engine"; return out; }
  // The running engine's own lock holds the hash of what it was built from; the new lock's must match for client-only.
  let oldLock = null;
  if (out.engine) { try { oldLock = parseEngineLock(t.git(["show", `${out.engine}:deploy/engine-image.json`]).stdout); } catch { /* no hash to compare */ } }
  latest.kind = "engine";
  if (out.engine) {
    latest.kind = kindFromLocks(oldLock, lock);
    if (!latest.kind) {
      const changed = t.git(["diff", "--name-only", base ?? out.current, tag]);
      latest.kind = changed.status === 0 ? releaseKind(changed.stdout.split("\n").filter(Boolean)) : "engine";
    }
  }
  const need = [lock.client.file];
  if (latest.kind === "engine") {
    const pl = lock.platforms[platform];
    if (!pl) { latest.missing.push(`The release has no game server for this computer (${platform}).`); return out; }
    need.push(pl.file);
    latest.edgeMoves = edgeMovesWith(p, t, io, lock, `${lock.name}:${tag}@${pl.digest}`);
  }
  for (const n of need) if (!findReleaseFile(p, n)) latest.missing.push(`${n} is not next to the game folder yet.`);
  latest.ready = latest.missing.length === 0 && Boolean(out.current);
  return out;
}

/** Write a progress record (`update.json`, deploy/restore.mjs's `restore.json`) in the state folder, atomically. */
export function writeStateFile(p, name, st) {
  fs.mkdirSync(p.stateDir, { recursive: true });
  const f = path.join(p.stateDir, name);
  fs.writeFileSync(`${f}.tmp`, `${JSON.stringify(st, null, 2)}\n`);
  fs.renameSync(`${f}.tmp`, f);
}
export function readStateFile(p, name) {
  try { return JSON.parse(fs.readFileSync(path.join(p.stateDir, name), "utf8")); } catch { return null; }
}
const writeState = (p, st) => writeStateFile(p, "update.json", st);
export const readState = (p) => readStateFile(p, "update.json");

export const alive = (pid) => {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; }
};

/** A progress record (update.json or restore.json) still running in another live process: that process's id, else 0. */
export function runningJob(p, name) {
  const st = readStateFile(p, name);
  return st?.status === "running" && st.pid && st.pid !== process.pid && alive(st.pid) ? st.pid : 0;
}

/** The last 3 output lines of a run, on one line. */
export const tail = (r) => `${r.stdout}\n${r.stderr}`.trim().split("\n").slice(-3).join(" / ");

/** The `status` verb's parsed result, or undefined when the engine did not answer. */
export function engineStatus(t) {
  const r = t.cli(["status"]);
  try { return JSON.parse(JSON.parse(r.stdout.trim().split("\n").at(-1)).result); } catch { return undefined; }
}

/** The Close the game switch as the CLI reads it from the DB (`maintenance status`), or undefined when it did not answer. */
export function closeState(t) {
  const r = t.cli(["maintenance", "status"]);
  if (r.status !== 0) return undefined;
  try { return JSON.parse(r.stdout.trim().split("\n").at(-1)); } catch { return undefined; }
}

/**
 * Move players.db and every players.db-* beside it into `dir` (guide, Restore, step 3: never leave one beside a restore).
 * `withContent` (an update's going back only): content.db and content.db-* too, since the kept copy holds both
 * (SYS-platform-beta/editor-content-offhost-backup, ADR-0033 rule 7). A restore never passes it: with no content.db the
 * engine would re-import the world from the game data and drop every published edit.
 */
export function moveDbAside(dbDir, dir, withContent = false, players = true) {
  fs.mkdirSync(dir, { recursive: true });
  const isDb = (f, db) => f === db || f.startsWith(`${db}-`);
  // editor-addon-move M2: the world's editor.db (and a -journal a crash left) goes with its content.db
  const ours = (f) => (players && isDb(f, "players.db")) || (withContent && (isDb(f, "content.db") || isDb(f, "editor.db")));
  for (const f of fs.readdirSync(dbDir)) if (ours(f)) fs.renameSync(path.join(dbDir, f), path.join(dir, f));
}

/**
 * The files an update keeps to go back to: players.db and content.db, each with a -wal a stop left (never a -shm), and the
 * world's editor.db with a -journal a crash left (editor-addon-move M2; it keeps no WAL).
 */
export function keptDbFiles(names) {
  return names.filter((f) => ["players.db", "content.db", "editor.db"].some((db) => f === db || (f.startsWith(`${db}-`) && f !== `${db}-shm`)));
}

/**
 * "Warn the players and close the game" (update and deploy/restore.mjs): the console's Close the game with `text` and a
 * countdown of `minutes` (0 = now). The engine warns, then saves and logs everyone off; the switch is in the DB, so it stays
 * closed through a stop and a swap. Not the watchdog's "maintenance" flag file, which only quiets its alerts. A game the
 * sysop had already closed is left as it is (text too). Outcomes: "closed" | "no-answer" | "refused" (detail) |
 * "cancelled" (in the console, or replaced by a restart) | "timeout"; on any but "closed" the sysop's text is put back.
 * `close` = the switch as it was, for opening it again at the end.
 */
export async function closeTheGame(t, io, { minutes, text, note = () => {} }) {
  const closed = closeState(t);
  if (!closed) return { outcome: "no-answer" };
  const close = { wasClosed: closed.on, text: closed.text };
  const restoreText = () => t.cli(["maintenance", "text", close.text || "clear"]);
  if (!closed.on) {
    const rt = t.cli(["maintenance", "text", text]);
    const r4 = rt.status === 0 ? t.cli(["maintenance", "on", ...(minutes ? [String(minutes)] : [])]) : rt;
    if (r4.status !== 0) { restoreText(); return { outcome: "refused", close, detail: tail(r4) }; }
    note(minutes ? `Players are warned: the game closes in ${minutes} minute${minutes === 1 ? "" : "s"}.` : "Closing now.");
    const due = io.now() + minutes * 60_000;
    let forced = false;
    for (;;) {
      const c4 = closeState(t);
      if (c4?.on) break;
      if (c4 && !c4.closeAt && !forced) { restoreText(); return { outcome: "cancelled", close }; }
      // The engine did not switch it on at the time: switch it now (the CLI writes the DB), once.
      if (io.now() - due > 60_000 && !forced) { forced = true; t.cli(["maintenance", "on"]); continue; }
      if (io.now() - due > 2 * 60_000) {
        restoreText();
        if (forced) t.cli(["maintenance", "off"]);
        return { outcome: "timeout", close };
      }
      await io.sleep(5_000);
    }
  } else note("The game was already closed.");
  // Let the engine log everyone off before it is stopped (at most 30 s: an account the sysop let in may stay inside).
  for (let i = 0; i < 6 && (engineStatus(t)?.players?.length ?? 0) > 0; i++) await io.sleep(5_000);
  return { outcome: "closed", close };
}

/**
 * The pieces an update and a rollback share: the installer, git, pnpm, the engine start, the watchdog's flag file and
 * opening the game again. `st` = the progress record (`st.close` is the Close the game switch as the sysop left it);
 * `flag` = what the watchdog's flag file says.
 */
export function makeKit(p, io, t, { installer = path.join(p.deployDir, "install.mjs"), st, flag }) {
  const watchdogFlag = path.join(p.stateDir, "maintenance");
  const runInstaller = (skip) => io.run(process.execPath, [installer, "--yes", "--data", p.data, "--project", p.project, "--port", String(p.port), ...(skip ? ["--skip", skip] : [])],
    { cwd: p.repo, env: childEnv(), timeout: 900_000 });
  const pnpmIfNeeded = (a, bTag) => {
    if (!t.git(["diff", "--name-only", a, bTag, "--", "pnpm-lock.yaml"]).stdout.trim()) return { status: 0, stdout: "", stderr: "" };
    return io.run("pnpm", ["install", "--frozen-lockfile"], { cwd: p.repo, env: childEnv(), timeout: 900_000 });
  };
  const checkout = (ref) => t.git(["checkout", "--quiet", ref]);
  const handBack = () => {
    let last;
    try { last = JSON.parse(fs.readFileSync(p.watchdogState, "utf8")).lastPassAt; } catch { last = undefined; }
    if (last && io.now() - Date.parse(last) < 5 * 60_000) fs.writeFileSync(watchdogFlag, `release-on-start ${flag} ${new Date(io.now()).toISOString()}\n`);
    else fs.rmSync(watchdogFlag, { force: true });
  };
  const restartConsole = () => restartConsoleService(p, io);
  // SYS-platform-beta/edge-deploy: `edgeImage` is the edge's image as it was before the update (null: none pinned), so a
  // rollback puts the edge back exactly; when the update left it alone that is the running one, and the edge is not recreated.
  // `start` false: every container is made as it should be, and all but the engine run.
  const startImage = (image, edgeImage = null, start = true) => {
    const envFile = path.join(p.deployDir, ".env");
    const text = fs.existsSync(envFile) ? fs.readFileSync(envFile, "utf8") : "";
    fs.writeFileSync(envFile, syncEdgeImage(syncEngineImage(text, image), edgeImage));
    // console-on-phone: the tunnel mounts this folder; made here so Docker's bind mount does not make it root's
    fs.mkdirSync(path.join(p.data, "console-socket"), { recursive: true });
    // deploy-proxy-caddyfile-recreate: the checked-out release's Caddyfile (a rollback goes back to the old one), so `up -d`
    // recreates the proxy when it differs from what the proxy started with (an old compose file without the label: also)
    const caddy = ensureCaddyfileHash(p.deployDir);
    // BUILD_ID as the installer gives it: the engine stamps it into backups and bug reports (s842: "local" after a Go back)
    const env = composeEnv(p, { ENGINE_IMAGE: image, BUILD_ID: engineTag(image) ?? "", ...(edgeImage ? { EDGE_IMAGE: edgeImage } : {}), ...(caddy ? { CADDYFILE_HASH: caddy } : {}) });
    const compose = (...args) => io.run("docker", ["compose", "-p", p.project, ...args], { cwd: p.deployDir, env, timeout: 300_000 });
    if (start) return compose("up", "-d");
    const made = compose("up", "--no-start");
    if (made.status !== 0) return made;
    const list = compose("config", "--services");
    if (list.status !== 0) return list;
    return compose("up", "-d", "--no-deps", ...list.stdout.split(/\s+/).filter((s) => s && s !== "engine"));
  };
  // Going back to a release from before the edge: its compose file has no edge service, so compose would leave the edge
  // running as an orphan. It is stopped and removed while the current compose file still names it (the game is closed).
  const dropEdgeFor = (ref) => {
    const old = t.git(["show", `${ref}:deploy/compose.yaml`]);
    if (old.status !== 0 || hasEdgeService(old.stdout)) return { status: 0, stdout: "", stderr: "" };
    return t.compose(["rm", "--stop", "--force", "edge"]);
  };
  // SYS-platform-beta/update-progress-not-clock: the old release's engine has no progress to report, so the wait ends on
  // its engine_started, a crash (the container gone or restarting) or the stall / 30-minute rules of start-wait.mjs.
  const started = async () => {
    const seen = {};
    return waitForStart({
      now: io.now, sleep: io.sleep,
      probe: () => {
        if (/engine_started/.test(t.compose(["logs", "engine"]).stdout)) return { done: true };
        return crashCheck(t.engineHealth(), seen, () => t.compose(["logs", "engine"])) ?? { signal: "waiting" };
      },
    });
  };
  // Open the game the update closed (with the sysop's text put back); a close the sysop made stays. True when open.
  const openGame = () => {
    if (st.close.wasClosed) return true;
    const rt = t.cli(["maintenance", "text", st.close.text || "clear"]);
    return rt.status === 0 && t.cli(["maintenance", "off"]).status === 0;
  };
  /**
   * Put the old release back and start its engine from `image` (the exact image it ran, still loaded; not from the old
   * tag's lock: a client-only tag's lock names an image that was never loaded here). The DB is the caller's to settle
   * first. `start` false: the engine is left stopped. Resolves { failed } (a step's output tail) | { noStart } | { back, opened } | { left: true } (not started); the console is restarted last.
   */
  const goBack = async ({ from, tag, image, edgeImage = null, start = true }) => {
    for (const s of [() => dropEdgeFor(from), () => checkout(from), () => pnpmIfNeeded(tag, from), () => runInstaller("7"), () => startImage(image, edgeImage, start)]) {
      const r = s();
      if (r.status !== 0) return { failed: tail(r) };
    }
    if (!start) return { left: true };
    const w = await started();
    if (!w.ok) return { noStart: true, why: w.why, detail: w.detail };
    handBack();
    // The old DB was copied closed, so the old engine came up closed: open it once it answers.
    let back = false;
    for (let i = 0; i < 6 && !back; i++) {
      back = Boolean(engineStatus(t));
      if (!back) await io.sleep(5_000);
    }
    const opened = back && openGame();
    restartConsole();
    return { back, opened };
  };
  return { watchdogFlag, runInstaller, pnpmIfNeeded, checkout, handBack, restartConsole, startImage, started, openGame, goBack };
}

/**
 * SYS-platform-beta/update-progress-not-clock: step 7's wait for the new engine. One poll asks, in order: is the container
 * still the same running one (crash check), does `status` answer with the new tag, did the map data build fail (the gate
 * opened without data), and does the proxy's /healthz answer (the players' way in: proxy -> edge -> engine). Anything
 * that changes (the first answer, the gate's state, the build's progress count) counts as progress for the stall rule.
 * An engine from before the progress report has no `progress`; it then shows only the answer and the gate opening.
 */
export function newEngineProbe(t, tag) {
  const seen = {};
  return () => {
    const dead = crashCheck(t.engineHealth(), seen, () => t.compose(["logs", "engine"]));
    if (dead) return { ...dead, phase: "answer" };
    const s = engineStatus(t);
    if (!s || engineTag(t.runningImage()) !== tag) return { signal: "no answer", phase: "answer" };
    const m = s.host?.mapData;
    if (m?.state === "open" && m.dataReady === false && (m.reason === "build-failed" || m.reason === "stalled" || m.reason === "timeout")) {
      return { fail: "build-failed", detail: m.dataError || m.reason, phase: "proxy" };
    }
    if (t.proxyHealth().status === 0) return { done: true };
    return { signal: `answered|${m?.state ?? ""}|${m?.progress?.step ?? ""}|${m?.progress?.done ?? ""}|${m?.dataReady ?? ""}`, phase: "proxy" };
  };
}

/** What the sysop reads when step 7's wait ends in failure (the rollBack text; `w` is waitForStart's answer). */
export function startFailText(w) {
  if (w.why === "crashed") return `The new game server stopped while it was starting (${w.detail}).`;
  if (w.why === "build-failed") return `The new game server could not build its map data (${w.detail}).`;
  const what = w.phase === "proxy" ? "The new game server answers, but not through the proxy (the way players come in)" : "The new game server started but does not answer";
  return w.why === "stalled" ? `${what}, and nothing has changed for 5 minutes.` : `${what}, and 30 minutes have passed.`;
}

/** A compose file's text names an `edge` service (SYS-platform-beta/edge-deploy; releases before it have none). */
export function hasEdgeService(composeText) { return /^ {2}edge:\s*$/m.test(String(composeText)); }

/** What the sysop reads when an update recreates the edge (the check, the console's Updates card, the release notes). */
export const EDGE_MOVES_TEXT = "This update also restarts the connection server once; players reconnect on their own.";

/**
 * SYS-platform-beta/edge-pin-compose-drift: whether installing `lock` (pinned as `pin`) recreates the running edge, by the
 * installer's own rule (edgePinFor: its code, image settings or compose service moved), so the sysop is told players will
 * reconnect. False when no edge is pinned yet (nothing to restart: the players' connections go with the engine then).
 */
function edgeMovesWith(p, t, io, lock, pin) {
  const current = dotenvLine(p, "EDGE_IMAGE");
  if (!current) return false;
  let curLock = null;
  const curTag = engineTag(current);
  if (curTag) { try { curLock = parseEngineLock(t.git(["show", `${curTag}:deploy/engine-image.json`]).stdout); } catch { curLock = null; } }
  const [ref, id] = current.split("@");
  const present = io.run("docker", ["image", "inspect", "-f", "{{.Id}}", ref]).stdout.trim() === id;
  return edgePinFor({ pin, newLock: lock, current, curLock, present }) !== current;
}

/** A live NAME=value line of deploy/.env, or null. */
function dotenvLine(p, name) {
  const f = path.join(p.deployDir, ".env");
  return (fs.existsSync(f) ? getEnvLine(fs.readFileSync(f, "utf8"), name) : undefined) || null;
}

/**
 * The committed `user_version` of the SQLite database `file` (4 bytes at offset 60 of page 1), or null when the file is
 * missing or not a SQLite database. SYS-platform-beta/players-db-wal-mode: the engine runs WAL, so the newest committed page 1
 * can sit in `<file>-wal` (a stop that a console CLI outlived, or a crash). This reads it as SQLite's recovery would: frames
 * whose salts match the WAL header and whose running checksums hold, up to the last commit frame. No SQLite on the host, and
 * nothing is written (opening the file would make a -shm owned by the host user).
 */
export function readUserVersion(file) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const b = Buffer.alloc(100);
    if (fs.readSync(fd, b, 0, 100, 0) < 100 || b.toString("latin1", 0, 15) !== "SQLite format 3") return null;
    const wal = walPageOne(`${file}-wal`);
    return wal ? wal.readUInt32BE(60) : b.readUInt32BE(60);
  } catch { return null; } finally { if (fd !== undefined) fs.closeSync(fd); }
}

/** The newest committed copy of page 1 in the WAL file `walFile`, or null (no file, no valid commit, or page 1 not in it). */
export function walPageOne(walFile) {
  let w;
  try { w = fs.readFileSync(walFile); } catch { return null; }
  if (w.length < 32) return null;
  const magic = w.readUInt32BE(0);
  if (magic !== 0x377f0682 && magic !== 0x377f0683) return null;
  const big = magic === 0x377f0683; // the checksum's word order
  const pageSize = w.readUInt32BE(8);
  if (pageSize < 512 || pageSize > 65536 || (pageSize & (pageSize - 1)) !== 0) return null;
  const sum = (buf, start, end, s) => {
    let [s0, s1] = s;
    for (let i = start; i < end; i += 8) {
      const x0 = big ? buf.readUInt32BE(i) : buf.readUInt32LE(i), x1 = big ? buf.readUInt32BE(i + 4) : buf.readUInt32LE(i + 4);
      s0 = (s0 + x0 + s1) >>> 0;
      s1 = (s1 + x1 + s0) >>> 0;
    }
    return [s0, s1];
  };
  let s = sum(w, 0, 24, [0, 0]);
  if (s[0] !== w.readUInt32BE(24) || s[1] !== w.readUInt32BE(28)) return null;
  const salt1 = w.readUInt32BE(16), salt2 = w.readUInt32BE(20);
  let pending = null, committed = null;
  for (let at = 32; at + 24 + pageSize <= w.length; at += 24 + pageSize) {
    if (w.readUInt32BE(at + 8) !== salt1 || w.readUInt32BE(at + 12) !== salt2) break;
    s = sum(w, at + 24, at + 24 + pageSize, sum(w, at, at + 8, s));
    if (s[0] !== w.readUInt32BE(at + 16) || s[1] !== w.readUInt32BE(at + 20)) break;
    if (w.readUInt32BE(at) === 1) pending = at + 24;
    if (w.readUInt32BE(at + 4) !== 0 && pending !== null) committed = pending; // a commit frame ends a transaction
  }
  return committed === null ? null : w.subarray(committed, committed + 100);
}

/**
 * SYS-platform-beta/update-rollback-button: can the last update be undone, and how. `mode` "code" = the player database
 * and the world store have the same schema as before the update (`PRAGMA user_version` in the header of the live
 * players.db / content.db and of the copy the update kept), so only the code goes back and the players keep everything
 * since; "restore" = the players' schema moved, the old code refuses the newer database (engine data/database.ts,
 * db_schema_too_new), so the kept copy (players and world) is put back and play since the update is lost; "world"
 * (SYS-platform-beta/editor-content-undo-schema, owner s622) = only the world store's schema moved (content/store.ts,
 * content_schema_too_new), so only the kept content.db goes back: the players keep their progress, world edits published
 * since the update are lost. A kept copy with no content.db (one made before updates kept the world) compares the players only. The engine runs WAL: `readUserVersion` folds in the committed frames of a `-wal` left beside either file.
 * A client-only update never touches the database: always "code". Changes nothing.
 */
export function rollbackInfo(p, io) {
  const no = (reason) => ({ available: false, reason });
  // update-rollback-refusal-keeps-offer: a go-back that stopped before changing anything keeps the update it would undo.
  const last = readState(p);
  const st = last?.unchanged && last.prior ? last.prior : last;
  if (!st || st.status !== "done") return no("The last update did not finish, so there is no version to go back to.");
  if (String(st.kind).startsWith("rollback")) return no("The last change already went back. There is no older version kept.");
  if (!parseVersion(st.from) || !parseVersion(st.tag)) return no("There is no older version kept.");
  const t = tools(p, io);
  if (t.git(["describe", "--tags", "--exact-match", "HEAD"]).stdout.trim() !== st.tag) return no(`This folder is no longer on ${st.tag}, so the update cannot be undone from here.`);
  if (t.git(["rev-parse", "-q", "--verify", `refs/tags/${st.from}`]).status !== 0) return no(`The release ${st.from} is no longer in this folder.`);
  const out = { available: true, from: st.from, tag: st.tag, kind: st.kind, mode: "code", image: null, edgeImage: null, keep: null, at: st.endedAt ?? null };
  if (st.kind === "client") return out;
  const keep = st.keep;
  if (!keep || !fs.existsSync(path.join(keep, "players.db"))) return no(`The copy of the players from before the update is gone (${keep ?? "not recorded"}).`);
  if (!st.oldImage || engineTag(st.oldImage) !== st.from) return no(`The ${st.from} game server image was not recorded.`);
  const id = st.oldImage.includes("@") ? st.oldImage.split("@")[1] : "";
  const have = io.run("docker", ["image", "inspect", "-f", "{{.Id}}", st.oldImage.split("@")[0]]);
  if (have.status !== 0 || (id && have.stdout.trim() !== id)) return no(`The ${st.from} game server image is no longer on this computer.`);
  const live = readUserVersion(path.join(p.data, "db", "players.db")), kept = readUserVersion(path.join(keep, "players.db"));
  // SYS-platform-beta/edge-deploy: the edge's old image, when one was pinned, must still be here too.
  const edge = st.oldEdgeImage ?? null;
  if (edge && edge !== st.oldImage) {
    const eid = edge.includes("@") ? edge.split("@")[1] : "";
    const e = io.run("docker", ["image", "inspect", "-f", "{{.Id}}", edge.split("@")[0]]);
    if (e.status !== 0 || (eid && e.stdout.trim() !== eid)) return no(`The image the connection keeper ran before ${st.tag} (${engineTag(edge) ?? edge}) is no longer on this computer.`);
  }
  out.image = st.oldImage;
  out.edgeImage = edge;
  out.keep = keep;
  const players = live !== null && live === kept;
  const keptWorld = path.join(keep, "content.db");
  const world = !fs.existsSync(keptWorld) || readUserVersion(path.join(p.data, "db", "content.db")) === readUserVersion(keptWorld);
  out.mode = !players ? "restore" : world ? "code" : "world";
  return out;
}

/**
 * Apply `tag`. Resolves to the final state (also in update.json). `minutes` = the players' warning before an engine
 * release stops the game. `platform` and `installer` are for tests.
 */
// ---------------------------------------------------------------------------------------------------------------------
// SYS-platform-beta/update-prebuild-map-data (owner pick s600, mmud/docs/ideas/update-slow-hosts-s599.md (1)): the new
// release's map data is built into the engine's keyed cache while the old version still serves, so the switch boots from
// the cache in seconds on any CPU. A one-off container of the NEW image (`docker compose run` of the engine service: its
// mounts, user, env_file), at the lowest CPU priority, capped at 1.5 GB with no swap, started only when the host has
// 2 GB free (measured: see PREBUILD_MEMORY). On a smaller host it is not
// started, a note: the switch then builds the data. A build that was started and did not finish (an error, out of memory, the
// time limit) stops the update with the old version still running (SYS-platform-beta/map-data-warm-before-cutover): the new
// engine would fail the same build with the game already closed.
// Contract: every later image keeps `dist/prebuildMapData.js` (one JSON line, exit 0 only with the cache ready), because
// a `prepare` runs the installed updater against the new tag's image.
// ---------------------------------------------------------------------------------------------------------------------

// s831, the v0.1.46 amd64 release image (build box, 4 and 2 cores): the container peaks at 1176 MB with a 4 GB cap (878 MB of it
// heap and stacks, the rest file cache) and at 786-985 MB under this cap. 768m: out of memory 3 of 6 times; 1024m, 1280m, 1536m: 0 of 6 each.
export const PREBUILD_MEMORY = "1536m"; // cap: measured (s831: the 1176 MB peak plus 30% for a bigger world)
export const PREBUILD_MIN_FREE_KB = 2 * 1024 * 1024; // cap: measured (s821: the 1536m cap plus 512 MB left for the running game)
/** A cold build takes ~10-13 s on a fast core, ~100 s under arm64 emulation; this only stops a hung one. */
export const PREBUILD_TIMEOUT_MS = 30 * 60_000;
/** How long an apply waits for a background prepare to end (a hung load plus a hung build). */
export const PREPARE_TIMEOUT_MS = 45 * 60_000;
const AS_BEFORE = "The switch builds the map data, as before.";

/** The host's /proc/meminfo, or null where there is none (macOS, Windows: the check is skipped there). */
export function readMeminfo() {
  try { return fs.readFileSync("/proc/meminfo", "utf8"); } catch { return null; }
}

/** MemAvailable in kB from /proc/meminfo text, or null. */
export function memAvailableKb(text) {
  const m = /^MemAvailable:\s+(\d+)\s*kB/m.exec(String(text ?? ""));
  return m ? Number(m[1]) : null;
}

/** The compose override for the prebuild's one-off container: the cap and the low CPU share (the engine keeps its own). */
export function prebuildOverride() {
  return [
    "# Written by deploy/update.mjs for the map-data prebuild's one-off container (SYS-platform-beta/update-prebuild-map-data).",
    "services:",
    "  engine:",
    `    mem_limit: ${PREBUILD_MEMORY}`,
    `    memswap_limit: ${PREBUILD_MEMORY}`,
    "    cpu_shares: 2",
    "",
  ].join("\n");
}

/** The install's compose files (deploy/.env COMPOSE_FILE, else compose.yaml), as `-f` arguments, plus `extra`. */
export function composeFileArgs(composeFile, extra, separator = null) {
  const text = composeFile || "compose.yaml";
  const sep = separator || (text.includes(";") ? ";" : ":");
  return [...text.split(sep).filter(Boolean), extra].flatMap((f) => ["-f", f]);
}

/**
 * Load the release image unless the exact one is here already. `{ ref }` or `{ error }`. An image this loads is recorded as
 * the install's own (SYS-platform-beta/release-image-prune-other-projects), so a later update may remove it.
 */
export function loadImage(p, io, lock, platform, file) {
  const ref = `${lock.name}:${lock.version}`;
  const want = lock.platforms[platform].digest;
  const id0 = io.run("docker", ["image", "inspect", "-f", "{{.Id}}", ref]).stdout.trim();
  if (id0 !== want) {
    const l = io.run("docker", ["load", "-i", file], { timeout: 900_000 });
    if (l.status !== 0) return { error: `docker load failed: ${tail(l)}` };
    const id1 = io.run("docker", ["image", "inspect", "-f", "{{.Id}}", ref]).stdout.trim();
    if (id1 !== want) return { error: `The loaded image is not the release's (${id1 || "none"}, expected ${want}). Is Docker using the containerd image store?` };
    recordOwnedImages(p.stateDir, p.project, { add: [ref] });
  }
  return { ref };
}

/** A prebuild progress line's whole percent (0-99), else null (the result line, or anything else). */
export function progressLine(line) {
  const text = String(line ?? "").trim();
  if (!text.startsWith('{"progress":')) return null;
  try {
    const n = JSON.parse(text).progress;
    return Number.isInteger(n) && n >= 0 && n <= 99 ? n : null;
  } catch {
    return null;
  }
}

/**
 * Build `ref`'s map data into the cache beside players.db. `onProgress(n)`: the build's whole percent as it moves. Returns `{ state, detail }`:
 * "done" (the cache is ready), "skipped" (not enough free memory to start it: the switch builds the data) or "failed" (it did
 * not finish: the caller stops, with the game untouched).
 */
export async function prepareMapData(p, io, t, ref, { meminfo = readMeminfo, onProgress } = {}) {
  const free = memAvailableKb(meminfo());
  if (free !== null && free < PREBUILD_MIN_FREE_KB) {
    return { state: "skipped", detail: `Not prepared: ${(free / 1024 / 1024).toFixed(1)} GB of memory is free and it needs ${PREBUILD_MIN_FREE_KB / 1024 / 1024} GB. ${AS_BEFORE}` };
  }
  fs.mkdirSync(p.stateDir, { recursive: true });
  const override = path.join(p.stateDir, "prebuild.compose.yaml");
  // Named, so one that outlives its docker client (a timeout kills only the client) can be removed: it holds up to the whole
  // cap beside the running game. Also before the start: a killed updater may have left one.
  const name = `${p.project}-prebuild`;
  const removeContainer = () => io.run("docker", ["rm", "-f", name]);
  fs.writeFileSync(override, prebuildOverride());
  const files = composeFileArgs(dotenvLine(p, "COMPOSE_FILE"), override, dotenvLine(p, "COMPOSE_PATH_SEPARATOR"));
  const args = ["compose", "-p", p.project, ...files, "run", "--rm", "--name", name, "--no-deps", "-T", "engine", "nice", "-n", "19", "node", "dist/prebuildMapData.js"];
  const o = { cwd: p.deployDir, env: composeEnv(p, { ENGINE_IMAGE: ref }), timeout: PREBUILD_TIMEOUT_MS };
  // SYS-platform-beta/prepare-progress-percent: a release whose prebuild reports `{"progress":n}` lines shows Preparing (n%)
  // while it builds (an older image prints none: the step only, as before). Read live where the io can (realIo.runLines).
  const onLine = (line) => { const n = progressLine(line); if (n !== null) onProgress?.(n); };
  removeContainer();
  const t0 = io.now();
  const r0 = io.runLines ? await io.runLines("docker", args, o, onLine) : io.run("docker", args, o);
  if (!io.runLines) for (const line of r0.stdout.split("\n")) onLine(line);
  const r = { ...r0, stdout: r0.stdout.split("\n").filter((l) => progressLine(l) === null).join("\n") };
  let out = null;
  try { out = JSON.parse(r.stdout.trim().split("\n").at(-1)); } catch { /* no answer: told below */ }
  if (r.status === 0 && out?.ok) {
    if (out.cached) return { state: "done", detail: "The map data was already prepared." };
    return { state: "done", detail: `The map data is ready (built in ${Math.max(1, Math.round((out.ms ?? 0) / 1000))} s). The switch will be quick.` };
  }
  removeContainer();
  const late = io.now() - t0 >= PREBUILD_TIMEOUT_MS;
  const why = out?.error || (late ? `it was not done after ${PREBUILD_TIMEOUT_MS / 60_000} minutes` : r.status === 137 ? "it ran out of memory" : tail(r) || `exit ${r.status}`);
  return { state: "failed", detail: `The new version's map data could not be built (${why}).` };
}

/**
 * SYS-platform-beta/update-prebuild-map-data, auto-prepare: check the release, load its image and build its map data,
 * and nothing else: the game is not closed. The console runs it when a check finds an engine release (Settings: Prepare
 * updates in the background); the sysop still chooses when to switch. Progress in <state>/prepare.json.
 */
export async function prepareUpdate(p, io, tag, { platform = imageArch(process.arch), meminfo = readMeminfo } = {}) {
  for (const [file, what] of [["update.json", "An update"], ["prepare.json", "A prepare"], ["restore.json", "A backup restore"], ["world-live.json", "Making a world live"]]) {
    const pid = runningJob(p, file);
    if (pid) throw new Error(`${what} is already running (process ${pid}).`);
  }
  const t = tools(p, io);
  const st = newState(tag, null, "prepare", io.now(), process.pid);
  let cur = -1;
  const save = () => writeStateFile(p, "prepare.json", st);
  const step = (name) => { cur = STEPS.prepare.indexOf(name); st.steps[cur].state = "running"; io.say(`${name}...`); save(); };
  const end = (state, detail) => { st.steps[cur].state = state; st.steps[cur].detail = detail; if (detail) io.say(`  ${detail}`); save(); };
  const finish = (status, message) => {
    st.status = status;
    st.message = message;
    st.endedAt = new Date(io.now()).toISOString();
    for (const s of st.steps) if (s.state === "waiting") s.state = "skipped";
    io.say(message);
    save();
    return st;
  };
  save();
  step("Check the release files");
  const check = checkForUpdate(p, io, { fetch: false, platform });
  st.from = check.current;
  if (!check.ok) { end("failed", check.problems.join(" ")); return finish("failed", "Not prepared."); }
  if (check.latest?.tag !== tag) { end("failed", `${tag} is not the newest release here (${check.latest?.tag ?? "none"}).`); return finish("failed", "Not prepared."); }
  if (!check.latest.ready) { end("failed", check.latest.missing.join(" ") || "The release is not ready."); return finish("failed", "Not prepared."); }
  if (check.latest.kind !== "engine") { end("done", "Only the web page changes: there is nothing to prepare."); return finish("done", `${tag} is ready to install.`); }
  const lock = parseEngineLock(t.git(["show", `${tag}:deploy/engine-image.json`]).stdout);
  const file = findReleaseFile(p, lock.platforms[platform].file);
  if (sha256File(file) !== lock.platforms[platform].sha256) { end("failed", `${lock.platforms[platform].file} does not match the release (wrong checksum). Copy it again.`); return finish("failed", "Not prepared."); }
  end("done", `${tag}, from ${check.current}.`);
  step("Load the new game server");
  const ld = loadImage(p, io, lock, platform, file);
  if (ld.error) { end("failed", ld.error); return finish("failed", "Not prepared."); }
  end("done", `${ld.ref} loaded.`);
  step("Prepare the new version");
  const pm = await prepareMapData(p, io, t, ld.ref, { meminfo, onProgress: (n) => { st.steps[cur].progress = n; save(); } });
  delete st.steps[cur].progress;
  end(pm.state, pm.detail);
  if (pm.state === "failed") return finish("failed", "Not prepared.");
  return finish("done", pm.state === "done" ? `${tag} is prepared: the switch will be quick.` : `${tag} is loaded. ${AS_BEFORE}`);
}

export async function applyUpdate(p, io, tag, { minutes = 5, platform = imageArch(process.arch), installer = path.join(p.deployDir, "install.mjs"), meminfo = readMeminfo } = {}) {
  const prev = readState(p);
  if (runningJob(p, "update.json")) throw new Error(`An update to ${prev.tag} is already running (process ${prev.pid}).`);
  // SYS-platform-beta/console-backup-restore: never both at once (each stops the game and swaps players.db).
  const restoring = runningJob(p, "restore.json");
  if (restoring) throw new Error(`A backup is being restored (process ${restoring}). Wait for it to end.`);
  const making = runningJob(p, "world-live.json"); // SYS-platform-beta/console-make-world-live
  if (making) throw new Error(`A world is being made live (process ${making}). Wait for it to end.`);
  const t = tools(p, io);
  const check = checkForUpdate(p, io, { fetch: false, platform });
  const from = check.current;
  const kind = check.latest?.tag === tag ? check.latest.kind : "engine";
  const st = newState(tag, from, kind, io.now(), process.pid);
  const names = STEPS[kind];
  let cur = -1;
  const save = () => writeState(p, st);
  const begin = (name) => {
    cur = names.indexOf(name);
    st.steps[cur].state = "running";
    io.say(`${name}...`);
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
    return finish("failed", message ?? `The update stopped: ${detail} Nothing was changed.`);
  };
  save();

  // 1. Check the release files.
  begin("Check the release files");
  // A background prepare still running (the console's auto-prepare) loads and builds the same things: let it end first,
  // so the two never load one image or write one cache at once. Its work is then a hit at steps 3 and 3b.
  const preparing = runningJob(p, "prepare.json");
  if (preparing) {
    note("Waiting for the background prepare to end...");
    const until = io.now() + PREPARE_TIMEOUT_MS;
    while (runningJob(p, "prepare.json") && io.now() < until) await io.sleep(3_000);
    if (runningJob(p, "prepare.json")) return fail(`The background prepare (process ${preparing}) did not end. Stop it, then update again.`);
  }
  const noTool = toolProblem(p, io);
  if (noTool) return fail(noTool);
  if (!check.ok) return fail(check.problems.join(" "));
  if (!from) return fail("This folder is not on a release tag.");
  if (!parseVersion(tag) || t.git(["rev-parse", "-q", "--verify", `refs/tags/${tag}`]).status !== 0) return fail(`There is no release ${tag} here.`);
  if (compareVersions(tag, from) <= 0) return fail(`${tag} is not newer than ${from}. To go back, use Go Back on the console's Updates card, or the guide's Rollback (deploy/guide/index.html#rollback).`);
  if (check.latest?.tag !== tag) return fail(`${tag} is not the newest release here (${check.latest?.tag ?? "none"}).`);
  if (!check.latest.ready) return fail(check.latest.missing.join(" ") || "The release is not ready.");
  const dirty = t.git(["status", "--porcelain", "--untracked-files=no"]).stdout.trim();
  if (dirty) return fail(`Files in the game folder were changed by hand (${dirty.split("\n")[0].trim()}). Undo or commit them first.`);
  const lock = parseEngineLock(t.git(["show", `${tag}:deploy/engine-image.json`]).stdout);
  const files = { client: findReleaseFile(p, lock.client.file) };
  if (sha256File(files.client) !== lock.client.sha256) return fail(`${lock.client.file} does not match the release (wrong checksum). Copy it again.`);
  const oldImage = t.runningImage();
  if (kind === "engine") {
    files.image = findReleaseFile(p, lock.platforms[platform].file);
    if (sha256File(files.image) !== lock.platforms[platform].sha256) return fail(`${lock.platforms[platform].file} does not match the release (wrong checksum). Copy it again.`);
    if (!oldImage || !engineTag(oldImage)) return fail("The game server is not running a release, so there is nothing safe to go back to.");
  }
  if (kind === "engine") {
    st.oldImage = oldImage;
    // SYS-platform-beta/edge-deploy: the edge image to put back on a rollback (null: the old release had no edge, or its
    // edge ran the engine's image). The installer at step 7 moves it only when the edge's code changed.
    st.oldEdgeImage = dotenvLine(p, "EDGE_IMAGE");
  }
  if (kind === "engine") {
    const text = gameTextSaved(p, from);
    if (!text.ok) return fail(text.detail);
  }
  ok(`${tag} (${kind === "engine" ? "game server and web page" : "web page only"}), from ${from}.`);

  // 2. Back up the players (the Server › Backups card's backup; the engine release also keeps its own copy at step 5).
  begin("Back up the players");
  const b = t.cli(["backup", "now"], 300_000);
  if (b.status !== 0) return fail(`The backup failed: ${tail(b)}`);
  ok("Backup made.");

  const kit = makeKit(p, io, t, { installer, st, flag: `update ${tag}` });
  const { runInstaller, pnpmIfNeeded, checkout } = kit;

  if (kind === "client") {
    begin("Switch to the new version");
    const c = checkout(tag);
    if (c.status !== 0) return fail(`git checkout ${tag} failed: ${tail(c)}`);
    ok();
    begin("Put the new web page in place");
    const r = runInstaller("7");
    const vFile = path.join(p.data, "client", "version.json");
    const shows = fs.existsSync(vFile) && fs.readFileSync(vFile, "utf8").includes(`"${tag}"`);
    if (r.status === 0 && shows) { ok("Players see the new page when they reload."); return finish("done", `Updated to ${tag}.`); }
    st.steps[cur].state = "failed";
    st.steps[cur].detail = `The installer did not put the page in place: ${tail(r)}`;
    save();
    const back = checkout(from);
    const r2 = back.status === 0 ? runInstaller("7") : back;
    if (r2.status === 0) return finish("rolled-back", `The new page did not go in, so ${from} is back. Nothing else changed.`);
    return finish("failed", `The new page did not go in, and going back to ${from} failed too: ${tail(r2)}. See the guide's Rollback (deploy/guide/index.html#rollback).`);
  }

  // 3. Load the new game server (before the players are warned, so the game is down only for the swap).
  begin("Load the new game server");
  const ld = loadImage(p, io, lock, platform, files.image);
  if (ld.error) return fail(ld.error);
  const ref = ld.ref;
  ok(`${ref} loaded.`);

  // 3b. Build the new version's map data while the old one still serves, so the switch boots from the cache in seconds
  // (SYS-platform-beta/update-prebuild-map-data). A background prepare may have done it already: then this is a cache hit.
  // A build that fails stops the update here, with the old version still running (SYS-platform-beta/map-data-warm-before-cutover).
  begin("Prepare the new version");
  const pm = await prepareMapData(p, io, t, ref, { meminfo, onProgress: (n) => { st.steps[cur].progress = n; save(); } });
  delete st.steps[cur].progress;
  if (pm.state === "failed") return fail(pm.detail, `The update stopped: ${pm.detail} The game is still running ${from}. Nothing was changed.`);
  st.steps[cur].state = pm.state;
  st.steps[cur].detail = pm.detail;
  io.say(`  ${pm.detail}`);
  save();

  // 4. Close the game with a countdown (the console's Close the game): the engine warns, then saves and logs everyone off.
  // The switch is in the DB, so it stays closed through the swap and the new engine boots closed. Not the watchdog's
  // "maintenance" flag file (`watchdogFlag`), which only quiets its alerts while the engine is down.
  begin("Warn the players and close the game");
  const watchdogFlag = path.join(p.stateDir, "maintenance");
  const c4 = await closeTheGame(t, io, { minutes, text: `Updating to ${tag}.`, note });
  if (c4.outcome === "no-answer") return fail("The game did not answer the Close the Game switch.");
  // The sysop's own close (hand work) is left as it is: the update neither changes its text nor opens it at the end.
  st.close = c4.close;
  save();
  const restoreText = () => t.cli(["maintenance", "text", st.close.text || "clear"]);
  if (c4.outcome === "refused") return fail(`The game did not take Close the Game: ${c4.detail}`);
  if (c4.outcome === "cancelled") {
    st.steps[cur].state = "failed";
    st.steps[cur].detail = "The close was cancelled in the console or replaced by a restart.";
    return finish("cancelled", "The update was cancelled before the game closed. Nothing was changed.");
  }
  if (c4.outcome === "timeout") return fail("The game did not close in time.", "The update stopped: the game did not close in time. Nothing was changed.");
  fs.mkdirSync(p.stateDir, { recursive: true });
  fs.writeFileSync(watchdogFlag, `update ${from} to ${tag} ${new Date(io.now()).toISOString()}\n`);
  t.cli(["queue", "log", "engine-stop"]);
  const s4 = t.compose(["stop", "engine"]);
  if (s4.status !== 0) {
    fs.rmSync(watchdogFlag, { force: true });
    return fail(`The game did not stop: ${tail(s4)}`, `The update stopped: the game is closed but did not stop (${tail(s4)}). Nothing was swapped. Open it from the console's Close the Game card.`);
  }
  ok("The game is closed, saved and stopped.");

  // 5. A plain copy of the stopped DB: the exact file the old engine reads, before the new one migrates it.
  begin("Keep a copy to go back to");
  const dbDir = path.join(p.data, "db");
  const stamp = new Date(io.now()).toISOString().replace(/[:.]/g, "-");
  const keep = path.join(dbDir, "update-rollback", `${from}-${stamp}`);
  fs.mkdirSync(keep, { recursive: true });
  // players-db-wal-mode: a clean stop leaves players.db whole; a -wal still there (a console CLI outlived the stop) is copied
  // with it, as a pair the old engine folds in on open. Never a -shm: it indexes the live -wal only.
  // editor-content-offhost-backup: content.db goes with it (the new engine may migrate the world store too).
  for (const f of keptDbFiles(fs.readdirSync(dbDir))) fs.copyFileSync(path.join(dbDir, f), path.join(keep, f));
  st.keep = keep;
  ok(`Saved in ${keep}.`);

  const { handBack, restartConsole, openGame } = kit;

  // Going back: the old tag, the old DB (the new engine may have migrated it), the old engine, the console's old code.
  let since7 = new Date(io.now()).toISOString(); // the new engine's log starts here
  const rollBack = async (why) => {
    st.steps[cur].state = "failed";
    st.steps[cur].detail = why;
    io.say(`  ${why} Going back to ${from}.`);
    save();
    // SYS-platform-beta/second-engine-same-store: refused = the new version never opened players.db and another server has it open, so
    // the file stays where it is. The old version is not started: one from before the lock would run beside that server.
    // Read after the stop: until then a server that waits may still get the lock.
    t.compose(["stop", "engine"]);
    const refused = storeRefused(t.compose(["logs", "--since", since7, "engine"]));
    if (refused) {
      const g = await kit.goBack({ from, tag, image: oldImage, edgeImage: st.oldEdgeImage ?? null, start: false });
      const said = `The new version did not start: ${STORE_HELD}. The players were left as they are (the copy from before the update is in ${keep}).`;
      st.steps[cur].detail = `The new version did not start: ${STORE_HELD}.`;
      if (g.failed) return finish("failed", `${said} Going back to ${from} failed (${g.failed}), and the game is closed. To open it again: deploy/guide/index.html#update-left-closed.`);
      return finish("failed", `${said} ${from} is back in place but not started, and the game is closed. When the other server is stopped, start this one from the Game Server card on Server › Updates, then open the game from the Close the Game card.`);
    }
    moveDbAside(dbDir, path.join(dbDir, "update-failed", `${tag}-${stamp}`), fs.existsSync(path.join(keep, "content.db")));
    for (const f of fs.readdirSync(keep)) fs.copyFileSync(path.join(keep, f), path.join(dbDir, f));
    const g = await kit.goBack({ from, tag, image: oldImage, edgeImage: st.oldEdgeImage ?? null });
    if (g.failed) return finish("failed", `${why} Going back to ${from} failed too (${g.failed}). The old players.db is back in place and the game is closed. To open it again: deploy/guide/index.html#update-left-closed.`);
    if (g.noStart) return finish("failed", `${why} The old game server (${from}) did not report that it started either (${g.why === "crashed" ? (g.detail === STORE_HELD ? STORE_HELD : "it stopped") : g.why === "stalled" ? "nothing changed for 5 minutes" : "30 minutes passed"}). The game stays closed. The old players.db is back in place; see the guide's Rollback (deploy/guide/index.html#rollback).`);
    const { back, opened } = g;
    const where = `The new version's players.db is in ${path.join(dbDir, "update-failed")}.`;
    if (!opened) return finish("rolled-back", `${why} ${from} is running again with the players as they were before the update, but the game stays closed: ${back ? "it did not open" : "it does not answer"}. Check it, then open it from the console's Close the Game card. ${where}`);
    return finish("rolled-back", `${why} ${from} is running again with the players as they were before the update${st.close.wasClosed ? "; the game stays closed, as it was" : ", and the game is open"}. ${where}`);
  };

  // 6. Switch to the new version.
  begin("Switch to the new version");
  const c = checkout(tag);
  if (c.status !== 0) return rollBack(`git checkout ${tag} failed: ${tail(c)}.`);
  const pn = pnpmIfNeeded(from, tag);
  if (pn.status !== 0) return rollBack(`pnpm install failed: ${tail(pn)}.`);
  ok();

  // 7. Start and check: the installer unpacks the page, pins and starts the engine, and waits for engine_started.
  begin("Start and check the new version");
  since7 = new Date(io.now()).toISOString();
  const r7 = runInstaller();
  if (r7.status !== 0) return rollBack(`The new version did not start: ${tail(r7)}.`);
  // SYS-platform-beta/update-progress-not-clock: waits on progress (start-wait.mjs), not a clock. deploy-proxy-caddyfile-recreate:
  // the players' way in, not just the engine: a proxy still on an old route fails here. SYS-platform-beta/map-data-ready-gate:
  // the edge links (and its /healthz says 200) only once the engine has built the map data (about 40 s on the VPS after a
  // release that changes the nav code; much longer on a slow host, which keeps reporting).
  const w7 = await waitForStart({ probe: newEngineProbe(t, tag), now: io.now, sleep: io.sleep });
  if (!w7.ok) return rollBack(startFailText(w7));
  handBack();
  ok(`${tag} is running. Nobody was inside while it was checked.`);
  // SYS-platform-beta/release-image-prune (R2): the new version answers, so only its image, the edge's and the rollback pair
  // stay (the installer at step 7 pruned the same way; this catches what it could not, e.g. an image a container used then);
  // only images this install loaded (owned-images.json): release-image-prune-other-projects
  const pr = pruneOwnedImages(io.run, lock.name, [t.runningImage(), dotenvLine(p, "EDGE_IMAGE"), st.oldImage, st.oldEdgeImage], p.stateDir, p.project);
  if (pr.removed.length) io.say(`  Removed ${pr.removed.length} old game server image${pr.removed.length === 1 ? "" : "s"}.`);
  for (const f of pr.failed) io.say(`  Could not remove an old image (left in place): ${f}`);
  if (pr.pinned.length) io.say(`  Kept ${pr.pinned.join(", ")}: another game on this computer uses ${pr.pinned.length === 1 ? "it" : "them"}.`);

  // The new version answers: open the game (unless the sysop had closed it before the update).
  begin("Open the game");
  const openedNew = openGame();
  if (!openedNew) { st.steps[cur].state = "failed"; st.steps[cur].detail = "Open it from the console's Close the Game card."; save(); }
  else ok(st.close.wasClosed ? "It stays closed, as it was before the update." : "Players can enter.");
  const doneMsg = openedNew ? `Updated to ${tag}.` : `Updated to ${tag}. The game is still closed: open it from the console's Close the Game card.`;

  // 8. The console is part of the release: restart it onto the new code (this process is not part of its service).
  begin("Restart the console");
  const r8 = restartConsole();
  if (r8.status !== 0) { st.steps[cur].state = "failed"; st.steps[cur].detail = `Restart it by hand (lazarusmud-admin restart): ${tail(r8)}`; return finish("done", `${doneMsg} The console did not restart by itself: run lazarusmud-admin restart.`); }
  ok();
  return finish("done", doneMsg);
}

/**
 * SYS-platform-beta/update-rollback-button: go back to the release before the last update. `rollbackInfo` says how: "code"
 * (same schema: the code goes back, the players keep everything since the update) or "restore" (the copy the update kept is
 * put back; play since the update is lost; the newer players.db is moved to `update-undone/`) or "world" (only the kept
 * content.db is put back; the players keep their progress; the newer content.db is moved to `update-undone/`). `expect` (optional) is the mode
 * the console showed in its confirm: if the answer now differs, nothing is changed. Backs up the players first either way.
 */
export async function rollbackUpdate(p, io, { minutes = 5, expect = null, installer = path.join(p.deployDir, "install.mjs") } = {}) {
  const prev = readState(p);
  if (runningJob(p, "update.json")) throw new Error(`An update to ${prev.tag} is already running (process ${prev.pid}).`);
  const restoring = runningJob(p, "restore.json");
  if (restoring) throw new Error(`A backup is being restored (process ${restoring}). Wait for it to end.`);
  const making = runningJob(p, "world-live.json"); // SYS-platform-beta/console-make-world-live
  if (making) throw new Error(`A world is being made live (process ${making}). Wait for it to end.`);
  const info = rollbackInfo(p, io);
  const kind = info.available && info.kind === "client" ? "rollback-client" : "rollback-engine";
  const from = info.available ? info.tag : (prev?.tag ?? null), to = info.available ? info.from : (prev?.from ?? null);
  const st = newState(to, from, kind, io.now(), process.pid);
  const t = tools(p, io);
  let cur = 0;
  let changed = false; // the players or the code moved: from here a failure is no longer "nothing was changed"
  const save = () => writeState(p, st);
  const begin = (name) => {
    if (name === "Put the players in place" || name === "Switch back to the old version") changed = true;
    cur = st.steps.findIndex((x) => x.name === name); st.steps[cur].state = "running"; io.say(`${name}...`); save();
  };
  const ok = (detail = "") => { if (detail) { st.steps[cur].detail = detail; io.say(`  ${detail}`); } st.steps[cur].state = "done"; save(); };
  const finish = (status, message) => {
    st.status = status; st.message = message; st.endedAt = new Date(io.now()).toISOString();
    for (const x of st.steps) if (x.state === "waiting") x.state = "skipped";
    io.say(message);
    save();
    return st;
  };
  const fail = (detail, message) => {
    st.steps[cur].state = "failed"; st.steps[cur].detail = detail;
    // update-rollback-refusal-keeps-offer: nothing moved, so the update stays undoable (its record rides along for rollbackInfo).
    if (!changed && prev) { st.unchanged = true; st.prior = prev.unchanged && prev.prior ? prev.prior : prev; }
    return finish("failed", message ?? `Going back stopped: ${detail} Nothing was changed.`);
  };
  save();
  begin("Check what can be undone");
  const noTool = toolProblem(p, io);
  if (noTool) return fail(noTool);
  if (!info.available) return fail(info.reason);
  const willLose = { code: "now they can keep their progress", restore: "now play since the update would be lost", world: "now they keep their progress, but world edits since the update would be lost" };
  if (expect && expect !== info.mode) return fail(`The players changed since the confirm was shown (${willLose[info.mode]}). Open the card and read it again.`);
  const dirty = t.git(["status", "--porcelain", "--untracked-files=no"]).stdout.trim();
  if (dirty) return fail(`Files in the game folder were changed by hand (${dirty.split("\n")[0].trim()}). Undo or commit them first.`);
  ok(`Back to ${to}. ${{ code: "The players keep their progress.", restore: "Play since the update will be lost.", world: "The players keep their progress. World edits since the update will be lost." }[info.mode]}`);
  const kit = makeKit(p, io, t, { installer, st, flag: `rollback ${to}` });

  if (kind === "rollback-client") {
    begin("Switch back to the old version");
    const c = kit.checkout(to);
    if (c.status !== 0) return fail(`git checkout ${to} failed: ${tail(c)}`);
    ok();
    begin("Put the old web page in place");
    const r = kit.runInstaller("7");
    const vFile = path.join(p.data, "client", "version.json");
    if (r.status === 0 && fs.existsSync(vFile) && fs.readFileSync(vFile, "utf8").includes(`"${to}"`)) { ok("Players see the old page when they reload."); return finish("done", `Went back to ${to}.`); }
    return fail(`The installer did not put the page in place: ${tail(r)}`, `The old page did not go in: ${tail(r)}. This folder is on ${to}; run the installer by hand, or see the guide's Rollback (deploy/guide/index.html#rollback).`);
  }

  begin("Back up the players");
  const b = t.cli(["backup", "now"], 300_000);
  if (b.status !== 0) return fail(`The backup failed: ${tail(b)}`);
  ok("Backup made.");

  begin("Warn the players and close the game");
  const c3 = await closeTheGame(t, io, { minutes, text: `Going back to ${to}.`, note: (d) => { st.steps[cur].detail = d; io.say(`  ${d}`); save(); } });
  st.close = c3.close;
  save();
  if (c3.outcome === "no-answer") return fail("The game did not answer the Close the Game switch.");
  if (c3.outcome === "refused") return fail(`The game did not take Close the Game: ${c3.detail}`);
  if (c3.outcome === "cancelled") return fail("The close was cancelled in the console or replaced by a restart.", "Going back was cancelled before the game closed. Nothing was changed.");
  if (c3.outcome === "timeout") return fail("The game did not close in time.", "Going back stopped: the game did not close in time. Nothing was changed.");
  // SYS-platform-beta/restore-host-tables (owner s552): putting back the copy the update kept puts back the game only. The
  // live settings and host records go into that copy first, with the game closed and still running (as restore.mjs does).
  if (info.mode === "restore") {
    const into = `${path.relative(path.join(p.data, "db"), info.keep).split(path.sep).join("/")}/players.db`;
    const k = t.cli(["backup", "keep-settings", "--into", into]);
    if (k.status !== 0) {
      const why = tail(k) || "it did not say why";
      const reopened = !st.close.wasClosed && t.cli(["maintenance", "text", st.close.text || "clear"]).status === 0 && t.cli(["maintenance", "off"]).status === 0;
      return fail(`The server settings could not be kept: ${why}`, `Going back stopped: the server settings could not be kept (${why}). Nothing was changed. ${reopened ? "The game is open again." : st.close.wasClosed ? "The game stays closed, as it was." : "The game is closed. Open it from the console's Close the Game card."}`);
    }
    st.steps[cur].detail = "The server settings are kept. Only the players go back.";
    save();
  }
  const flagFile = kit.watchdogFlag;
  fs.mkdirSync(p.stateDir, { recursive: true });
  fs.writeFileSync(flagFile, `rollback ${from} to ${to} ${new Date(io.now()).toISOString()}\n`);
  t.cli(["queue", "log", "engine-stop"]);
  const s3 = t.compose(["stop", "engine"]);
  if (s3.status !== 0) {
    fs.rmSync(flagFile, { force: true });
    return fail(`The game did not stop: ${tail(s3)}`, `Going back stopped: the game is closed but did not stop (${tail(s3)}). Nothing was changed. Open it from the console's Close the Game card.`);
  }
  ok();

  begin("Put the players in place");
  const dbDir = path.join(p.data, "db");
  const undone = path.join(dbDir, "update-undone", `${from}-${new Date(io.now()).toISOString().replace(/[:.]/g, "-")}`);
  if (info.mode === "restore") {
    // Move, never delete (players.db and any players.db-* beside it): the live -wal/-shm belong to the newer file and must not meet the copy.
    moveDbAside(dbDir, undone, fs.existsSync(path.join(info.keep, "content.db")));
    for (const f of fs.readdirSync(info.keep)) fs.copyFileSync(path.join(info.keep, f), path.join(dbDir, f));
    ok(`The players from before the update are back. The newer players.db is in ${undone}.`);
  } else if (info.mode === "world") {
    // editor-content-undo-schema: only content.db and editor.db (and any -* beside them) move; players.db stays as it is.
    moveDbAside(dbDir, undone, true, false);
    const world = (f) => ["content.db", "editor.db"].some((db) => f === db || f.startsWith(`${db}-`));
    for (const f of fs.readdirSync(info.keep)) if (world(f)) fs.copyFileSync(path.join(info.keep, f), path.join(dbDir, f));
    ok(`The players keep everything since the update. The world from before the update is back; the newer content.db is in ${undone}.`);
  } else ok("The players keep everything since the update.");

  begin("Switch back to the old version");
  const g = await kit.goBack({ from: to, tag: from, image: info.image, edgeImage: info.edgeImage });
  if (g.failed) { st.steps[cur].state = "failed"; st.steps[cur].detail = g.failed; return finish("failed", `Going back to ${to} failed (${g.failed}). The game stays closed. See the guide's Rollback (deploy/guide/index.html#rollback).`); }
  // goBack ran the checkout, the installer and the engine start; its next steps are shown as done together.
  ok();
  begin("Start and check the old version");
  if (g.noStart) { st.steps[cur].state = "failed"; return finish("failed", `${to} did not report that it started${g.detail === STORE_HELD ? ` (${STORE_HELD})` : ""}. The game stays closed. See the guide's Rollback (deploy/guide/index.html#rollback).`); }
  ok(`${to} is running.`);
  begin("Open the game");
  if (!g.opened) { st.steps[cur].state = "failed"; st.steps[cur].detail = "Open it from the console's Close the Game card."; save(); }
  else ok(st.close.wasClosed ? "It stays closed, as it was before." : "Players can enter.");
  begin("Restart the console");
  ok();
  const lost = info.mode === "restore" ? ` Play since ${from} was installed is lost; the newer players.db is in ${undone}.`
    : info.mode === "world" ? ` The players kept their progress. World edits published since ${from} was installed are lost; the newer content.db is in ${undone}.`
    : " The players kept their progress.";
  return finish("done", `Went back to ${to}.${lost}${g.opened ? "" : " The game is still closed: open it from the console's Close the Game card."}`);
}

// ---------------------------------------------------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------------------------------------------------

export function parseUpdateArgs(argv) {
  const o = { verb: argv[0], tag: null, minutes: 5, json: false, env: null, expect: null, deployDir: null, handedOver: false };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") o.json = true;
    else if (a === "--env") o.env = argv[++i];
    else if (a === "--minutes") o.minutes = Number(argv[++i]);
    else if (a === "--expect") o.expect = argv[++i];
    else if (a === "--deploy-dir") o.deployDir = argv[++i];
    else if (a === HANDED_OVER) o.handedOver = true;
    else if (!o.tag && parseVersion(a)) o.tag = a;
    else throw new Error(`Unknown option ${a}. Use: check | apply vX.Y.Z [--minutes N] | prepare vX.Y.Z | rollback [--minutes N] | status | restart-console, with --env FILE and --json.`);
  }
  if (!["check", "apply", "prepare", "rollback", "status", "restart-console"].includes(o.verb)) throw new Error("Use: node deploy/update.mjs check | apply vX.Y.Z [--minutes N] | prepare vX.Y.Z | rollback [--minutes N] | status | restart-console");
  if ((o.verb === "apply" || o.verb === "prepare") && !o.tag) throw new Error(`${o.verb} needs the release tag, for example: ${o.verb} v1.2.0`);
  if (o.expect !== null && !["code", "restore", "world"].includes(o.expect)) throw new Error("--expect: code, restore or world");
  if (!(Number.isInteger(o.minutes) && o.minutes >= 0 && o.minutes <= 1440)) throw new Error("--minutes: a whole number 0-1440");
  return o;
}

// ---------------------------------------------------------------------------------------------------------------------
// SYS-platform-beta/update-handover-new-updater (owner pick s600, mmud/docs/ideas/update-slow-hosts-s599.md (3)): an apply
// runs the NEW release's updater, so a fix to the updater reaches the very next update (s599: v0.1.27's 30 s proxy wait
// rolled back v0.1.28, whose own updater waits for its 41 s first start). The running updater checks the tag out aside
// (a detached git worktree under the state folder) and runs that tag's update.mjs on the real install (`--deploy-dir`,
// `--env`), with `--handed-over` so it never hands on again. Every release from the first with this hands over always:
// comparing files would miss a changed helper it imports. If the new updater never writes its progress file (it would
// not start, or crashed first), nothing was touched, so this one runs the update itself. Rollback never hands over (the
// release being left knows how to go back to itself). This flag and `--deploy-dir` are a contract: every later
// update.mjs must accept them. Nothing from the tag runs before it passes the apply's own trust checks (signature, newer).
// ---------------------------------------------------------------------------------------------------------------------

export const HANDED_OVER = "--handed-over";

/** The side checkout's folder for a tag. */
export const handoverDir = (p, tag) => path.join(p.stateDir, `updater-${tag}`);

/**
 * Hand an apply to the tag's own updater. `io.runLive(cmd, args)` runs with the terminal (no timeout; its output and
 * its `--json` answer are this process's). Returns `{ handed: true, status }` when the new updater ran the update, else
 * `{ handed: false, note }` and the caller runs it here.
 */
export function handOver(p, io, o) {
  if (o.verb !== "apply" || o.handedOver) return { handed: false, note: "" };
  const git = (args) => io.run("git", args, { cwd: p.repo, timeout: 300_000 });
  const dir = handoverDir(p, o.tag);
  const clean = () => {
    git(["worktree", "remove", "--force", dir]);
    fs.rmSync(dir, { recursive: true, force: true });
    git(["worktree", "prune"]);
  };
  if (git(["rev-parse", "-q", "--verify", `refs/tags/${o.tag}^{commit}`]).status !== 0) return { handed: false, note: "" }; // the apply says why
  // No code from the tag runs before the tag passes the checks the apply makes first: newer than the release here, and
  // signed by a key that release's signers file lists (releaseTrust against HEAD, never the side checkout's file).
  const current = git(["describe", "--tags", "--exact-match", "HEAD"]).stdout.trim();
  if (!parseVersion(current) || !parseVersion(o.tag) || compareVersions(o.tag, current) <= 0) return { handed: false, note: "" };
  if (!releaseTrust(git, o.tag, "HEAD").ok) return { handed: false, note: "" };
  clean();
  const add = git(["worktree", "add", "--detach", dir, o.tag]);
  if (add.status !== 0) {
    clean();
    return { handed: false, note: `Could not set ${o.tag}'s updater aside (${tail(add)}), so this one runs the update.` };
  }
  const before = readState(p)?.startedAt ?? null;
  const args = [path.join(dir, "deploy", "update.mjs"), "apply", o.tag, "--minutes", String(o.minutes), "--env", p.envFile, "--deploy-dir", p.deployDir, HANDED_OVER];
  if (o.json) args.push("--json");
  const r = io.runLive(process.execPath, args, { cwd: p.deployDir });
  const st = readState(p);
  clean();
  if (!st || st.tag !== o.tag || st.startedAt === before) {
    return { handed: false, note: `${o.tag}'s updater did not start (exit ${r.status}), so this one runs the update.` };
  }
  return { handed: true, status: r.status };
}

// Without an env of its own a call gets `childEnv()`, so git and docker are looked up where pnpm and the installer are.
export const realIo = {
  run(cmd, args, o = {}) {
    const r = spawnSync(cmd, args, { cwd: o.cwd, env: o.env ?? childEnv(), input: o.input, encoding: "utf8", timeout: o.timeout ?? 120_000, maxBuffer: 64 * 1024 * 1024, shell: process.platform === "win32" && cmd === "pnpm", windowsHide: true });
    return { status: r.status ?? 1, stdout: r.stdout || "", stderr: r.stderr || (r.error ? String(r.error.message) : "") };
  },
  /** As `run`, but each stdout line goes to `onLine` as it comes (SYS-platform-beta/prepare-progress-percent). */
  runLines(cmd, args, o = {}, onLine = () => {}) {
    return new Promise((resolve) => {
      const c = spawn(cmd, args, { cwd: o.cwd, env: o.env ?? childEnv(), stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
      let stdout = "", stderr = "", partial = "", failed = false;
      const timer = setTimeout(() => c.kill("SIGKILL"), o.timeout ?? 120_000);
      c.stdout.setEncoding("utf8");
      c.stderr.setEncoding("utf8");
      c.stdout.on("data", (d) => {
        stdout += d;
        const lines = (partial + d).split("\n");
        partial = lines.pop();
        for (const l of lines) onLine(l);
      });
      c.stderr.on("data", (d) => { stderr += d; });
      c.on("error", (e) => { failed = true; stderr += String(e.message); });
      c.on("close", (code) => {
        clearTimeout(timer);
        if (partial) onLine(partial);
        resolve({ status: failed || code === null || code < 0 ? 1 : code, stdout, stderr }); // as spawnSync's null: a spawn error or a signal
      });
    });
  },
  runLive(cmd, args, o = {}) {
    const r = spawnSync(cmd, args, { cwd: o.cwd, env: o.env ?? process.env, stdio: "inherit" });
    return { status: r.status ?? 1, stdout: "", stderr: r.error ? String(r.error.message) : "" };
  },
  sleep: (ms) => new Promise((res) => setTimeout(res, ms)),
  now: () => Date.now(),
  say: (s) => console.log(s),
};

async function main() {
  const o = parseUpdateArgs(process.argv.slice(2));
  const envFile = path.resolve(o.env || process.env.LAZARUSMUD_WATCHDOG_ENV_FILE || path.join(process.env.LAZARUSMUD_DATA || path.join(os.homedir(), "lazarusmud-data"), "watchdog.env"));
  if (!fs.existsSync(envFile)) throw new Error(`No ${envFile}. Pass --env with your install's watchdog.env.`);
  const p = installPaths(fs.readFileSync(envFile, "utf8"), envFile, path.dirname(fileURLToPath(import.meta.url)), o.deployDir);
  if (o.verb === "restart-console") {
    // SYS-platform-beta/console-settings-phone-host-apply: the console's Apply for its own settings. Started by the console
    // in its own process; the pause lets the console's answer reach the page before the service restarts.
    await realIo.sleep(1500);
    const r = restartConsoleService(p, realIo);
    console.log(r.status === 0 ? "The console restarted." : `The console did not restart: ${(r.stderr || r.stdout).trim()}`);
    process.exitCode = r.status === 0 ? 0 : 1;
    return;
  }
  if (o.verb === "status") {
    const st = readState(p);
    if (o.json) return console.log(JSON.stringify(st));
    if (!st) return console.log("No update has run here.");
    console.log(`${st.status}: ${st.from} to ${st.tag}. ${st.message}`);
    for (const s of st.steps) console.log(`  [${s.state}] ${s.name}${s.detail ? `: ${s.detail}` : ""}`);
    return;
  }
  if (o.verb === "check") {
    const r = checkForUpdate(p, realIo);
    if (r.ok) r.rollback = rollbackInfo(p, realIo);
    if (o.json) return console.log(JSON.stringify(r));
    for (const m of r.problems) console.log(m);
    if (!r.ok) { process.exitCode = 1; return; }
    if (!r.latest) return console.log(`Up to date (${r.current ?? "no release tag"}).`);
    console.log(`${r.latest.tag} is here (${r.latest.kind === "engine" ? "game server and web page" : "web page only"}); this is ${r.current}.`);
    if (r.latest.edgeMoves) console.log(EDGE_MOVES_TEXT);
    console.log(r.latest.ready ? `Ready: node deploy/update.mjs apply ${r.latest.tag}` : r.latest.missing.join("\n"));
    if (r.latest.notes) console.log(`\n${r.latest.notes}`);
    return;
  }
  if (o.verb === "prepare") {
    const st = await prepareUpdate(p, o.json ? { ...realIo, say: () => {} } : realIo, o.tag);
    if (o.json) console.log(JSON.stringify(st));
    process.exitCode = st.status === "done" ? 0 : 1;
    return;
  }
  if (o.verb === "rollback") {
    const st = await rollbackUpdate(p, o.json ? { ...realIo, say: () => {} } : realIo, { minutes: o.minutes, expect: o.expect });
    if (o.json) console.log(JSON.stringify(st));
    process.exitCode = st.status === "done" ? 0 : 1;
    return;
  }
  const h = handOver(p, realIo, o);
  if (h.handed) {
    process.exitCode = h.status === 0 ? 0 : 1;
    return;
  }
  if (h.note && !o.json) console.log(h.note);
  const st = await applyUpdate(p, o.json ? { ...realIo, say: () => {} } : realIo, o.tag, { minutes: o.minutes });
  if (o.json) console.log(JSON.stringify(st));
  process.exitCode = st.status === "done" ? 0 : 1;
}

if (startedDirectly(import.meta.url)) {
  main().catch((e) => { console.error(`The update stopped: ${e.message}`); process.exit(1); });
}
