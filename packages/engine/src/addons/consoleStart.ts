/**
 * SYS-platform-beta/addon-host-core H2: the add-on host as the console starts it (admin/console.ts). On unless
 * `ADDONS_ENABLED` is "0" in watchdog.env, read once at the console's start; "0" = no hook (the Add-ons page says add-ons
 * are off, every other add-on route is a 404). With none installed the host makes its folder and loads nothing.
 * A host that cannot start (its folder, state.json or the release unreadable) never stops the console: add-ons are off for
 * that run, `problem` says why (logged, and shown on the Add-ons page), and nothing on disk is changed.
 *
 * On: the add-ons folder is `ADDONS_DIR`, else `<LAZARUSMUD_DATA>/addons`, else `addons` in the console's state folder. The
 * sysop's own trusted keys are beside the console's token in its state folder, never in the add-ons folder. The
 * add-on key is `deploy/addon-signers` in the install (never the release key), read on every check; a dev install also trusts its own dev key
 * (devSigner.ts: the checkout's `.addon-dev/`, only while `scripts/dev-install` is there, which a release export drops). The
 * release is the install's tag (coreVersion.ts). The loader runs once, here; the page's changes take effect at the console's restart.
 */
import fs from "node:fs";
import path from "node:path";
import type { ConsoleAddonsHook } from "../platform/adminConsole.js";
import { HOST_API_VERSION } from "../content/service.js";
import { consoleAddonsHook } from "./consoleAddons.js";
import { installRelease, UNKNOWN_RELEASE } from "./coreVersion.js";
import { ADDON_KEYS_FILE, AddonHost, AddonStoreError, addonSignersIn, type SkippedAddon } from "./host.js";
import { loadAddons, stopAddons, type LoaderOptions } from "./loader.js";
import { addonContent, type AddonContentOptions } from "./addonContent.js";
import { devSigners } from "./devSigner.js";
import type { Mailer } from "../platform/mailer.js";
import type { AddonGame } from "@lazarus/addon-api";

type Env = Record<string, string | undefined>;

export const addonsEnabled = (env: Env): boolean => env.ADDONS_ENABLED !== "0";

export function addonsDir(env: Env, stateDir: string): string {
  if (env.ADDONS_DIR) return path.resolve(env.ADDONS_DIR);
  return path.join(env.LAZARUSMUD_DATA ? path.resolve(env.LAZARUSMUD_DATA) : stateDir, "addons");
}

export interface StartAddonsOptions {
  /** The install's root (the git checkout: deploy/ and the release tag). */
  repoDir: string;
  stateDir: string;
  /** Mounts core holds at run time besides its reserved ones (none today: the editor loads as an add-on). */
  taken?: readonly string[];
  restart?: () => Promise<{ ok: boolean; message: string }>;
  /** Tests: the release, instead of reading the tag. */
  release?: string;
  /** Tests: importing an add-on's entry file (loader.ts). */
  importEntry?: LoaderOptions["importEntry"];
  now?: () => Date;
  log?: (line: Record<string, unknown>) => void;
  /** addon-api 1.16.0 `ctx.content`: the world home the server plays and the game server's CLI (addonContent.ts). */
  content?: AddonContentOptions;
  /** addon-api 1.17.0 `ctx.mail`, `ctx.secret`, `ctx.publicOrigin` (loader.ts). */
  mailer?: () => Mailer | undefined;
  consoleSecret?: string;
  publicOrigin?: string;
  local?: boolean;
  /** addon-api 2.14.0 `ctx.game` (addonGame.ts). */
  game?: AddonGame;
}

export interface StartedAddons {
  hook: ConsoleAddonsHook;
  stop: () => Promise<void>;
  /** The add-ons that are on and did not load, with the reason. */
  skipped: readonly SkippedAddon[];
}

/** The running host; `problem` = it could not start (plain words); undefined = turned off. Never throws. */
export async function startAddons(env: Env, o: StartAddonsOptions): Promise<StartedAddons | { problem: string } | undefined> {
  if (!addonsEnabled(env)) return undefined;
  try {
    return await startHost(env, o);
  } catch (e) {
    const problem = e instanceof AddonStoreError ? e.message : `Something went wrong: ${e instanceof Error ? e.message : String(e)}`;
    (o.log ?? ((line) => console.log(JSON.stringify(line))))({ event: "addons_not_started", level: "error", reason: problem });
    return { problem };
  }
}

async function startHost(env: Env, o: StartAddonsOptions): Promise<StartedAddons> {
  const core = { hostApi: HOST_API_VERSION, core: o.release ?? installRelease(o.repoDir) };
  if (core.core === UNKNOWN_RELEASE) throw new AddonStoreError("The server's release could not be read (no version tag, or git did not answer), so add-ons cannot be checked against it.");
  const host = new AddonHost({
    dir: addonsDir(env, o.stateDir),
    core,
    addonSigners: () => addonSignersIn(o.repoDir),
    devSigners: () => devSigners(o.repoDir),
    keysFile: path.join(o.stateDir, ADDON_KEYS_FILE),
    now: o.now ?? (() => new Date()),
  });
  const content = o.content ? addonContent(o.content) : undefined;
  const started = await loadAddons({ host, hostApi: HOST_API_VERSION, ...(o.taken ? { taken: o.taken } : {}), ...(o.log ? { log: o.log } : {}), ...(content ? { content } : {}), ...(o.importEntry ? { importEntry: o.importEntry } : {}),
    ...(o.mailer ? { mailer: o.mailer } : {}), ...(o.consoleSecret ? { consoleSecret: o.consoleSecret } : {}), ...(o.local ? { local: true } : {}), ...(o.publicOrigin ? { publicOrigin: o.publicOrigin } : {}),
    ...(o.game ? { game: o.game } : {}) });
  const hook = consoleAddonsHook({ host, started, core: { hostApi: core.hostApi, release: core.core }, ...(o.restart ? { restart: o.restart } : {}) }, o.log);
  return { hook, skipped: started.skipped, stop: () => stopAddons(started.loaded, o.log ? { log: o.log } : {}) };
}

/** The longest the console waits for its add-ons at shutdown before it goes regardless. */
// cap: engineering add-on host shutdown wait
export const SHUTDOWN_MAX_MS = 10_000;

type Signal = "SIGTERM" | "SIGINT";
export interface ShutdownProcess {
  once(signal: Signal, fn: () => void): unknown;
  kill(pid: number, signal: Signal): unknown;
  pid: number;
}

/**
 * H2b: stop the add-ons when the console is told to stop (the service manager's SIGTERM on a restart or an update, Ctrl-C
 * on a hand-run). Only installed when add-ons are on, so with ADDONS_ENABLED=0 the console stops exactly as before. On
 * the first signal: stop taking requests, stop each add-on (loader.ts `stopAddons`, each capped), then end the process
 * with the same signal (the handler is gone by then: the default, so the exit looks as it did without it). Past
 * `maxMs` it ends regardless.
 */
export function stopAddonsOnSignal(stop: () => Promise<void>, o: { close: () => void; proc?: ShutdownProcess; maxMs?: number; log?: (line: Record<string, unknown>) => void }): void {
  const proc = o.proc ?? process;
  const log = o.log ?? ((line) => console.log(JSON.stringify(line)));
  let done = false;
  const go = (signal: Signal) => {
    if (done) return;
    done = true;
    log({ event: "admin_console_stopping", signal });
    const end = () => void proc.kill(proc.pid, signal);
    const cap = setTimeout(end, o.maxMs ?? SHUTDOWN_MAX_MS);
    cap.unref?.();
    try {
      o.close();
    } catch {
      /* stopping regardless */
    }
    void stop()
      .catch(() => undefined)
      .finally(() => {
        clearTimeout(cap);
        end();
      });
  };
  for (const sig of ["SIGTERM", "SIGINT"] as const) proc.once(sig, () => go(sig));
}
