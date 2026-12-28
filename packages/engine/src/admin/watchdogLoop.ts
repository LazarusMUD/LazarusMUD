/**
 * SYS-platform-beta/watchdog-backup-cross-platform: the watchdog as one long-running process, for Windows. Task Scheduler
 * has no quiet "every 60 s" (each run of a console program flashes a window), so the "LazarusMUD Watchdog" task starts
 * this once at sign-in, hidden, and it runs one pass (`watchdog.ts`, a fresh child process, so a pass keeps launchd's
 * and systemd's one-process-per-pass shape) every 60 s. macOS (launchd `StartInterval`) and Linux (a systemd timer)
 * start each pass themselves and don't use this.
 *
 *   node --env-file=<watchdog.env> --import tsx src/admin/watchdogLoop.ts   (deploy\windows\install-watchdog.ps1)
 *
 * Passes never overlap: the next starts 60 s after the previous one started, or as soon as it ends if it ran longer.
 * A pass still running after 5 minutes is killed (its own steps time out sooner) and the next one starts.
 *
 * SYS-platform-beta/console-settings: the console's Server › Settings writes watchdog.env while this loop runs. Node's
 * `--env-file` never overrides a variable the child inherits, so each pass gets the file read afresh: the keys this loop
 * started with are dropped and the file's current values laid over (a removed setting is gone, a changed one is new).
 */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "../platform/envFile.js";
import { startedDirectly } from "../platform/startedDirectly.js";

// cap: engineering watchdog pass interval
export const PASS_EVERY_MS = 60_000;
// cap: engineering watchdog pass time limit
export const PASS_LIMIT_MS = 5 * 60_000;

/** How long to wait before the next pass, given when the last one started and ended. */
export function nextDelay(startedAt: number, endedAt: number, every = PASS_EVERY_MS): number {
  return Math.max(0, startedAt + every - endedAt);
}

/** A pass's env: the loop's own, minus the keys its env file had at start, plus the file as it is now. */
export function passEnv(base: NodeJS.ProcessEnv, startupKeys: readonly string[], fileNow: Record<string, string>): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...base };
  for (const k of startupKeys) delete out[k];
  return Object.assign(out, fileNow);
}

/** The file the loop was started with (`--env-file=<path>`), if any. */
const ENV_FILE = process.execArgv.find((a) => a.startsWith("--env-file="))?.slice("--env-file=".length);
const readEnvFile = (): Record<string, string> | undefined => {
  if (!ENV_FILE) return undefined;
  try { return parseEnv(readFileSync(ENV_FILE, "utf8")); } catch { return undefined; }
};
const STARTUP_KEYS = Object.keys(readEnvFile() ?? {});

function runPass(): Promise<void> {
  const pass = fileURLToPath(new URL("./watchdog.ts", import.meta.url));
  const fileNow = readEnvFile();
  return new Promise((done) => {
    const child = spawn(process.execPath, [...process.execArgv, pass, ...process.argv.slice(2)], {
      stdio: "inherit",
      windowsHide: true,
      // A file that can't be read this pass: keep the env as it was rather than dropping every setting.
      ...(fileNow ? { env: passEnv(process.env, STARTUP_KEYS, fileNow) } : {}),
    });
    const limit = setTimeout(() => {
      console.error(JSON.stringify({ event: "watchdog_pass_killed", afterMs: PASS_LIMIT_MS }));
      child.kill();
    }, PASS_LIMIT_MS);
    child.on("exit", () => {
      clearTimeout(limit);
      done();
    });
    child.on("error", (err) => {
      clearTimeout(limit);
      console.error(JSON.stringify({ event: "watchdog_pass_spawn_failed", error: String(err) }));
      done();
    });
  });
}

async function loop(): Promise<never> {
  for (;;) {
    const started = Date.now();
    await runPass();
    await new Promise((r) => setTimeout(r, nextDelay(started, Date.now())));
  }
}

if (startedDirectly(import.meta.url)) void loop();
