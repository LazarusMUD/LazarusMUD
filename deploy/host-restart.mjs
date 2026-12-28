#!/usr/bin/env node
// SYS-platform-beta/host-maintenance-restart (owner s823): the host restarts itself for OS updates, only when the system
// says a restart is needed, inside the weekly window the sysop sets in the console (HOSTRESTART "Wed 04:00", the warning
// HOSTRESTARTWARN minutes; Game Options › Restarts for System Updates). Platform work with no vanilla counterpart (ADR-0021).
//
// The sequence is the update's (update.mjs closeTheGame): the players get the same in-game countdown, the game saves and
// logs everyone off and stays closed (the switch is in the DB), the watchdog is told the engine will be down, then the
// computer restarts. Docker brings the containers back (restart: unless-stopped), and the first pass after the boot opens
// the game again (only if this job closed it) and records the run. Never while an update, prepare or restore runs, never
// with the off-host backup copy running or due inside the countdown, never in the nightly cleanup window.
//
// Usage (`--env <watchdog.env>` as update.mjs):
//   node deploy/host-restart.mjs check [--json]        what a pass would see: needed?, the window, what blocks it (no change)
//   node deploy/host-restart.mjs tick                  one pass (the systemd user timer runs it every minute; installed by
//                                                      deploy/linux/install-host-restart.sh): after a boot, finish; in the
//                                                      window with a restart needed, run the sequence
//   node deploy/host-restart.mjs run --dry-run [--minutes N] [--pretend-needed]
//                                                      the whole sequence now with the game really closed and opened again,
//                                                      the restart itself replaced by a line (nothing reboots)
//   node deploy/host-restart.mjs run [--minutes N]     the sequence now, outside the window (still only when needed)
//   node deploy/host-restart.mjs status [--json]       host-restart.json (the console's Updates page reads the same file)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startedDirectly } from "./started-directly.mjs";
import { closeTheGame, engineStatus, installPaths, readStateFile, realIo, runningJob, tail, tools, writeStateFile } from "./update.mjs";

export const STATE_FILE = "host-restart.json";
/** How long after its start time the window stays open for a restart that was held up (an update, the backup copy). */
export const WINDOW_MINUTES = 120; // cap: engineering (main s824: two hours covers an update or a backup copy running over the start)
/** The off-host copy due this soon after the countdown would start holds the restart (its run plus slack). */
export const BACKUP_MARGIN_MINUTES = 30; // cap: engineering (a copy takes minutes; the restart waits for a later pass in the window)
/** After the restart command, a boot not seen in this long means the computer did not restart: open the game again. */
export const NO_BOOT_AFTER_MS = 15 * 60_000; // cap: engineering (a VPS reboot takes 1-2 minutes, s823 by hand)
/** After the boot, how long to wait for the game server to answer before the run is recorded as failed. */
export const ENGINE_BACK_MS = 30 * 60_000; // cap: engineering (the engine's start budget, start-wait.mjs START_BACKSTOP_MS)
/** The text players see while the game is closed (Close the game's text, as an update's "Updating to vX.Y.Z."). */
export const CLOSE_TEXT = "Restarting the server for system updates. Back in a few minutes.";
const NO_ONE = "Nobody chose this restart: the console's weekly window did.";

export const STEPS = ["Check the restart is needed", "Warn the players and close the game", "Restart the computer", "Open the game"];
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const WEEK = 7 * 1440;

/** HOSTRESTART → { day 0-6 (Sunday 0), minute of the day }, or null when off or not a schedule. */
export function parseSchedule(s) {
  const m = /^(sun|mon|tue|wed|thu|fri|sat)[a-z]* ([01]\d|2[0-3]):([0-5]\d)$/i.exec(String(s ?? "").trim());
  return m ? { day: DAYS.indexOf(m[1].toLowerCase()), minute: Number(m[2]) * 60 + Number(m[3]) } : null;
}

/** The wall clock in `zone` (IANA; "" = this process's zone): day of the week and minute of the day. */
export function wallWeek(nowMs, zone) {
  const f = new Intl.DateTimeFormat("en-US", { ...(zone ? { timeZone: zone } : {}), weekday: "short", hour: "numeric", minute: "numeric", hourCycle: "h23" });
  const parts = Object.fromEntries(f.formatToParts(new Date(nowMs)).map((p) => [p.type, p.value]));
  return { day: DAYS.indexOf(parts.weekday.toLowerCase()), minute: Number(parts.hour) * 60 + Number(parts.minute) };
}

/**
 * Where `nowMs` stands against the weekly window: `due` while from the countdown's start (the restart time less the warning)
 * to WINDOW_MINUTES after the restart time; `restartAt` the restart time of this window (if due) or the next one, `opensAt`
 * when the countdown starts. Minute precision; a summer-time change inside the week moves it by that hour once.
 */
export function windowAt(nowMs, zone, sched, warnMinutes) {
  const w = wallWeek(nowMs, zone);
  const nowWeek = w.day * 1440 + w.minute;
  const target = sched.day * 1440 + sched.minute;
  const sinceOpen = (nowWeek - (target - warnMinutes) + WEEK) % WEEK;
  const due = sinceOpen < warnMinutes + WINDOW_MINUTES;
  const minuteStart = Math.floor(nowMs / 60_000) * 60_000;
  const openMs = minuteStart - (due ? sinceOpen : sinceOpen - WEEK) * 60_000;
  return { due, opensAt: new Date(openMs).toISOString(), restartAt: new Date(openMs + warnMinutes * 60_000).toISOString(), closesAt: new Date(openMs + (warnMinutes + WINDOW_MINUTES) * 60_000).toISOString() };
}

/** True when a restart at minute `restartMinute` lands in the nightly cleanup window (dailyRestart.ts inCleanupWindow). */
export function inCleanupWindow(restartMinute, cleanup) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(cleanup ?? ""));
  if (!m) return false;
  return (restartMinute - (Number(m[1]) * 60 + Number(m[2])) + 1440) % 1440 < 20; // dailyRestart.ts CLEANUP_WINDOW_MINUTES
}

/**
 * Does the system say a restart is needed? Debian/Ubuntu: /var/run/reboot-required (its .pkgs lists why). Fedora/RHEL:
 * `needs-restarting -r` exits 1. Anywhere else (a Mac, Windows): not supported, never needed.
 */
export function restartNeeded(io, sys) {
  if (sys.platform !== "linux") return { supported: false, needed: false, packages: [] };
  if (fs.existsSync(sys.rebootRequired)) {
    let pkgs = [];
    try { pkgs = [...new Set(fs.readFileSync(`${sys.rebootRequired}.pkgs`, "utf8").split("\n").map((l) => l.trim()).filter(Boolean))]; } catch { /* no list */ }
    return { supported: true, needed: true, packages: pkgs };
  }
  // dnf-utils: exit 1 and "Reboot is required" when it is; not installed (Debian, Ubuntu) is a spawn error, also not needed.
  const r = io.run("needs-restarting", ["-r"], { timeout: 60_000 });
  return { supported: true, needed: r.status === 1 && /reboot is required/i.test(r.stdout), packages: [] };
}

/** The boot this computer is in (Linux), so the pass after a restart can tell it happened. */
export const bootId = (sys) => { try { return fs.readFileSync(sys.bootId, "utf8").trim(); } catch { return ""; } };

/** The settings as the game server's CLI reads them from the DB (`host-restart`), or null when it did not answer. */
export function readSettings(t) {
  const r = t.cli(["host-restart"]);
  if (r.status !== 0) return null;
  try { return JSON.parse(r.stdout.trim().split("\n").at(-1)); } catch { return null; }
}

/**
 * The off-host copy (deploy/backup-offhost.sh): running now, or its timer due before `untilMs`. A pull from another
 * computer (`--pull`) cannot be seen from here: the guide (#offsite-backups) keeps it at 05:30, after the default window.
 */
export function backupBusy(io, untilMs) {
  const p = io.run("pgrep", ["-f", "backup-offhost.sh"], { timeout: 10_000 });
  if (p.status === 0 && p.stdout.trim()) return "The off-host backup copy is running.";
  const s = io.run("systemctl", ["--user", "show", "lazarusmud-backup-offhost.timer", "-p", "NextElapseUSecRealtime", "--value"], { timeout: 10_000 });
  const next = s.status === 0 ? Date.parse(s.stdout.trim()) : NaN;
  if (Number.isFinite(next) && next <= untilMs + BACKUP_MARGIN_MINUTES * 60_000) return `The off-host backup copy is due at ${new Date(next).toISOString()}.`;
  return null;
}

/**
 * Is the sudoers rule install-host-restart.sh writes in place (this user may run `systemctl reboot` without a password)?
 * Files, not `sudo -l`: a pass runs every minute, and each `sudo -l` would be a line in the auth log. Ubuntu keeps
 * /etc/sudoers.d closed to other users, so the rule itself can be out of sight: the installer, once sudo has accepted the
 * rule, leaves ALLOWED_FILE in the state folder. runRestart asks sudo itself before it closes the game.
 */
export const ALLOWED_FILE = "host-restart-allowed";
export const canRestart = (p, sys) => sys.platform === "linux" && (fs.existsSync(sys.sudoers) || fs.existsSync(path.join(p.stateDir, ALLOWED_FILE)));
const sudoAllows = (io) => io.run("sudo", ["-n", "-l", "systemctl", "reboot"], { timeout: 10_000 }).status === 0; // cap: engineering (a local answer)

/**
 * What a pass sees, changing nothing. `blockers` hold a restart that is due; `due` is the window; `needed` the system's flag.
 */
export function look(p, io, t, sys, { pretendNeeded = false } = {}) {
  const now = io.now();
  const need = restartNeeded(io, sys);
  if (pretendNeeded) Object.assign(need, { needed: true, pretend: true });
  const settings = readSettings(t);
  const out = { checkedAt: new Date(now).toISOString(), ...need, settings, window: null, blockers: [], canRestart: canRestart(p, sys) };
  if (!settings) { out.blockers.push("The game server did not answer, so the window is unknown."); out.noSettings = true; return out; }
  const sched = parseSchedule(settings.schedule);
  if (!sched) return { ...out, off: true };
  out.window = windowAt(now, settings.zone, sched, settings.warn);
  if (inCleanupWindow(sched.minute, settings.cleanup)) out.blockers.push(`The restart time is in the nightly cleanup window (${settings.cleanup}).`);
  for (const [job, what] of [["update.json", "An update"], ["prepare.json", "An update's preparation"], ["restore.json", "A restore"]]) {
    if (runningJob(p, job)) out.blockers.push(`${what} is running.`);
  }
  const busy = backupBusy(io, Date.parse(out.window.restartAt));
  if (busy) out.blockers.push(busy);
  return out;
}

const finish = (st, status, message, now) => Object.assign(st, { status, message, endedAt: new Date(now).toISOString() });

/** After the boot (or a dry run): wait for the game server, open the game if this job closed it, record the run. */
export async function afterBoot(p, io, t, st, { waitMs = ENGINE_BACK_MS } = {}) {
  const step = st.steps[3];
  step.state = "running";
  writeStateFile(p, STATE_FILE, st);
  const start = io.now();
  while (!engineStatus(t)) {
    if (io.now() - start > waitMs) {
      step.state = "failed";
      step.detail = "The game server did not answer after the restart. Check it on the Overview page.";
      finish(st, "failed", step.detail, io.now());
      st.last = { at: st.endedAt, ok: false, dryRun: st.dryRun };
      writeStateFile(p, STATE_FILE, st);
      return st;
    }
    await io.sleep(10_000);
  }
  if (st.close && !st.close.wasClosed) {
    const rt = t.cli(["maintenance", "text", st.close.text || "clear"]);
    const r = rt.status === 0 ? t.cli(["maintenance", "off"]) : rt;
    step.state = r.status === 0 ? "done" : "failed";
    step.detail = r.status === 0 ? "The game is open." : `The game is still closed: ${tail(r)}. Open it from the Overview page.`;
  } else {
    step.state = "done";
    step.detail = "The game was closed before the restart, so it stays closed.";
  }
  const ok = step.state === "done";
  finish(st, ok ? "done" : "failed", ok ? (st.dryRun ? "Dry run finished: everything but the restart itself ran." : "The computer restarted and the game is back.") : step.detail, io.now());
  st.last = { at: st.endedAt, ok, dryRun: st.dryRun, packages: st.packages };
  writeStateFile(p, STATE_FILE, st);
  return st;
}

/**
 * The sequence: check, close the game with the countdown, quiet the watchdog, restart. `dryRun`: the restart is a line and
 * afterBoot runs at once. Resolves the record (status "rebooting" when the command was given).
 */
export async function runRestart(p, io, t, sys, { dryRun = false, minutes = null, pretendNeeded = false, reason = NO_ONE } = {}) {
  const prev = readStateFile(p, STATE_FILE);
  const now = io.now();
  const st = {
    status: "running", pid: process.pid, dryRun, reason, startedAt: new Date(now).toISOString(), endedAt: null, message: "",
    steps: STEPS.map((name) => ({ name, state: "waiting", detail: "" })), last: prev?.last ?? null, check: prev?.check ?? null,
  };
  const step = (i, state, detail = "") => { Object.assign(st.steps[i], { state, detail }); writeStateFile(p, STATE_FILE, st); };
  const stop = (i, detail, status = "failed") => { step(i, status === "skipped" ? "skipped" : "failed", detail); finish(st, status, detail, io.now()); writeStateFile(p, STATE_FILE, st); return st; };

  step(0, "running");
  const seen = look(p, io, t, sys, { pretendNeeded });
  st.check = seen;
  if (!seen.needed) return stop(0, seen.supported ? "The system does not need a restart." : "This computer does not report needed restarts (Linux only).", "skipped");
  // A run by hand with its own countdown needs no window: only an answer to the close (an engine older than the
  // `host-restart` verb still closes and opens the game).
  if (seen.noSettings && minutes !== null && engineStatus(t)) seen.blockers = [];
  if (seen.blockers.length) return stop(0, seen.blockers.join(" "), "skipped");
  if (!dryRun && !sudoAllows(io)) return stop(0, "This user may not restart the computer: run deploy/linux/install-host-restart.sh (it asks for sudo once).");
  st.packages = seen.packages;
  st.bootBefore = bootId(sys);
  step(0, "done", seen.pretend ? "Pretending a restart is needed (dry run)." : seen.packages.length ? `Needed by: ${seen.packages.join(", ")}.` : "The system says a restart is needed.");

  step(1, "running");
  const warn = minutes ?? seen.settings?.warn ?? 10; // cap: engineering (the HOSTRESTARTWARN default)
  const c = await closeTheGame(t, io, { minutes: warn, text: CLOSE_TEXT, note: (line) => step(1, "running", line) });
  st.close = c.close ?? null;
  if (c.outcome !== "closed") {
    const why = { "no-answer": "The game server did not answer.", refused: `The game server refused: ${c.detail}`, cancelled: "The countdown was cancelled in the console (or replaced by a restart).", timeout: "The game did not close in time." }[c.outcome];
    return stop(1, `${why} The game is as it was; next week's window tries again if a restart is still needed.`, c.outcome === "cancelled" ? "skipped" : "failed");
  }
  step(1, "done", c.close.wasClosed ? "The game was already closed." : "Every player was warned, saved and logged off.");

  step(2, "running");
  if (dryRun) {
    step(2, "done", "Dry run: would quiet the watchdog and run `sudo -n systemctl reboot`.");
    return afterBoot(p, io, t, st, { waitMs: 60_000 });
  }
  fs.writeFileSync(path.join(p.stateDir, "maintenance"), `release-on-start host-restart ${new Date(io.now()).toISOString()}\n`);
  st.status = "rebooting";
  st.rebootAt = new Date(io.now()).toISOString();
  step(2, "running", "Restarting the computer.");
  const r = io.run("sudo", ["-n", "systemctl", "reboot"], { timeout: 60_000 });
  if (r.status !== 0) {
    step(2, "failed", `The restart command failed: ${tail(r)}`);
    fs.rmSync(path.join(p.stateDir, "maintenance"), { force: true });
    return afterBoot(p, io, t, st);
  }
  return st;
}

/** One timer pass. Returns what it did ("after-boot" | "no-boot" | "ran" | "idle" | "busy"). */
export async function tick(p, io, t, sys) {
  const st = readStateFile(p, STATE_FILE);
  if (runningJob(p, STATE_FILE)) return "busy";
  if (st?.status === "running" && !st.dryRun && st.close && st.steps?.[3]?.state === "waiting") {
    // A run that died mid-way (the job was killed, the computer lost power) may have closed the game: open it again.
    st.steps[2].state = st.steps[2].state === "waiting" ? "skipped" : st.steps[2].state;
    await afterBoot(p, io, t, st);
    return "after-boot";
  }
  if (st?.status === "rebooting") {
    if (bootId(sys) && bootId(sys) !== st.bootBefore) {
      st.steps[2].state = "done";
      st.steps[2].detail = "The computer restarted.";
      await afterBoot(p, io, t, st);
      return "after-boot";
    }
    if (io.now() - Date.parse(st.rebootAt) < NO_BOOT_AFTER_MS) return "busy";
    st.steps[2].state = "failed";
    st.steps[2].detail = "The computer did not restart.";
    fs.rmSync(path.join(p.stateDir, "maintenance"), { force: true });
    await afterBoot(p, io, t, st);
    return "no-boot";
  }
  const seen = look(p, io, t, sys);
  const rec = { ...(st ?? { status: "idle", steps: [], last: null }), check: seen };
  // One try per window: a run started in it (done, refused, cancelled in the console) is not started again until next week.
  const doneThisWindow = seen.window?.due && st?.startedAt && !st.dryRun && Date.parse(st.startedAt) >= Date.parse(seen.window.opensAt);
  if (!seen.needed || !seen.window?.due || doneThisWindow) { writeStateFile(p, STATE_FILE, rec); return "idle"; }
  if (seen.blockers.length) { writeStateFile(p, STATE_FILE, rec); return "idle"; }
  await runRestart(p, io, t, sys);
  return "ran";
}

export function parseArgs(argv) {
  const o = { verb: argv[0], env: null, json: false, dryRun: false, minutes: null, pretendNeeded: false };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--env") o.env = argv[++i];
    else if (a === "--json") o.json = true;
    else if (a === "--dry-run") o.dryRun = true;
    else if (a === "--pretend-needed") o.pretendNeeded = true;
    else if (a === "--minutes") { o.minutes = Number(argv[++i]); if (!(Number.isInteger(o.minutes) && o.minutes >= 0 && o.minutes <= 60)) throw new Error("--minutes takes 0 to 60"); }
    else throw new Error(`Unknown argument ${a}. Usage: host-restart.mjs check|tick|status|run [--dry-run] [--minutes N] [--pretend-needed] [--json] [--env <watchdog.env>]`);
  }
  if (!["check", "tick", "run", "status"].includes(o.verb)) throw new Error("Usage: host-restart.mjs check|tick|status|run [--dry-run] [--minutes N] [--pretend-needed] [--json] [--env <watchdog.env>]");
  if (o.pretendNeeded && !o.dryRun) throw new Error("--pretend-needed is for --dry-run only");
  return o;
}

export const SUDOERS_FILE = "/etc/sudoers.d/lazarusmud-host-restart";
export const realSys = { platform: process.platform, rebootRequired: "/var/run/reboot-required", bootId: "/proc/sys/kernel/random/boot_id", sudoers: SUDOERS_FILE };

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const envFile = path.resolve(o.env || process.env.LAZARUSMUD_WATCHDOG_ENV_FILE || path.join(process.env.LAZARUSMUD_DATA || path.join(os.homedir(), "lazarusmud-data"), "watchdog.env"));
  if (!fs.existsSync(envFile)) throw new Error(`No ${envFile}. Pass --env with your install's watchdog.env.`);
  const p = installPaths(fs.readFileSync(envFile, "utf8"), envFile, path.dirname(fileURLToPath(import.meta.url)));
  const io = o.json ? { ...realIo, say: () => {} } : realIo;
  const t = tools(p, io);
  const sys = realSys;
  if (o.verb === "status") {
    const st = readStateFile(p, STATE_FILE);
    if (o.json) return console.log(JSON.stringify(st));
    if (!st) return console.log("No restart for system updates has run here.");
    console.log(`${st.status}${st.dryRun ? " (dry run)" : ""}: ${st.message || ""}`);
    for (const s of st.steps ?? []) console.log(`  [${s.state}] ${s.name}${s.detail ? `: ${s.detail}` : ""}`);
    return;
  }
  if (o.verb === "check") {
    const seen = look(p, io, t, sys);
    if (o.json) return console.log(JSON.stringify(seen));
    console.log(seen.supported ? (seen.needed ? `A restart is needed${seen.packages.length ? ` (${seen.packages.join(", ")})` : ""}.` : "No restart is needed.") : "This computer does not report needed restarts (Linux only).");
    if (seen.off) console.log("The weekly window is off (HOSTRESTART).");
    else if (seen.window) console.log(`Window: the countdown starts ${seen.window.opensAt}, the restart is at ${seen.window.restartAt}${seen.window.due ? " (open now)" : ""}.`);
    for (const b of seen.blockers) console.log(`Held: ${b}`);
    if (sys.platform === "linux" && !seen.canRestart) console.log("This user may not restart the computer yet: run deploy/linux/install-host-restart.sh.");
    return;
  }
  if (o.verb === "tick") {
    const did = await tick(p, io, t, sys);
    console.log(JSON.stringify({ event: "host_restart_pass", did, at: new Date().toISOString() }));
    return;
  }
  const st = await runRestart(p, io, t, sys, { dryRun: o.dryRun, minutes: o.minutes, pretendNeeded: o.pretendNeeded, reason: "Started by hand." });
  if (o.json) console.log(JSON.stringify(st));
  else {
    console.log(`${st.status}${st.dryRun ? " (dry run)" : ""}: ${st.message || ""}`);
    for (const s of st.steps) console.log(`  [${s.state}] ${s.name}${s.detail ? `: ${s.detail}` : ""}`);
  }
  process.exitCode = ["done", "rebooting"].includes(st.status) ? 0 : 1;
}

if (startedDirectly(import.meta.url)) {
  main().catch((e) => { console.error(`The restart for system updates stopped: ${e.message}`); process.exit(1); });
}
