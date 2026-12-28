/**
 * The operator's admin console (SYS-platform-beta/admin-console): runs on the host, bound to 127.0.0.1. The HTTP layer
 * and its access checks are `platform/adminConsole.ts`; this file wires them to docker (or to the dev DB).
 *
 *   deploy/admin-console.sh $LAZARUSMUD_DATA/watchdog.env          (the live stack: same env file as the watchdog)
 *   pnpm --filter @lazarus/engine admin-console                (ADMIN_TARGET=local: the dev DB, no container)
 *
 *   node --env-file=<watchdog.env> --import tsx src/admin/console.ts  (Linux / Windows services: deploy/guide/index.html#console-install)
 *
 * Env: ADMIN_CONSOLE_PORT (3600), ADMIN_TARGET (container | local; default container), COMPOSE_PROJECT (lazarusmud),
 * ADMIN_CONSOLE_TOKEN_FILE (default: next to WATCHDOG_STATE, else ~/.lazarusmud/admin-console.token; made 0600 on first
 * run; the sign-in cookie's secret is kept beside it as admin-console.session, so a restart keeps the owner signed in),
 * WATCHDOG_STATE (the `maintenance` flag next to it silences the watchdog while the console has the engine stopped),
 * GITHUB_REPO + GITHUB_TOKEN (the tester issues list on Players › Reports and the open alerts on Overview; console-github-one-repo:
 * a hand-set ISSUES_GITHUB_* pair still wins, then the older ALERT_/BUG_GITHUB_* keys); no token at all = the list says it
 * is not set up.
 *
 * Settings tab (SYS-platform-beta/console-settings): LAZARUSMUD_ENV_FILE (engine.env), LAZARUSMUD_WATCHDOG_ENV_FILE (the
 * launchers set it to the file they start with; else $LAZARUSMUD_DATA/watchdog.env) and LAZARUSMUD_COMPOSE_DIR (deploy/,
 * whose .env holds the tunnel token). The console writes those files; the ISSUES_/ALERT_/BUG_ values are read from them
 * on use, so a save takes effect without a console restart.
 */
import { execFile, spawn } from "node:child_process";
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, resolve } from "node:path";
import { listWorlds } from "../content/worlds.js";
import { starting, worldLiveRun, type StartedRun, type WorldLiveState } from "./worldLiveRun.js";
import { fileURLToPath } from "node:url";
import { githubIssuesReader } from "../platform/githubIssues.js";
import { withOrigin } from "../platform/actionOrigin.js";
import { gearContentDb, gearDataDir, gearReview } from "./gearReview.js";
import { readWorldCard } from "./worldCard.js";
import { parseEnv } from "../platform/envFile.js";
import { loadInstaller, type GameModeName, type InstallerModeParts } from "../platform/gameMode.js";
import { createConsoleServer, type RollbackMode, type CliResult, type ConsoleAssets, type ConsoleRestores, type ConsoleWorlds, type RestoreWorld, type ConsoleRunner, type ConsoleSettings, type ConsoleUpdates, type ContainerStatus, type WatchdogSummary } from "../platform/adminConsole.js";
import type { ConsoleLive } from "../platform/consoleLive.js";
import { shouldPrepare } from "../platform/updatePrepare.js";
import { SETTINGS, applyKeys, phoneHostOf, settingsValues, type ApplyTarget, type SettingsPaths } from "../platform/consoleSettings.js";
import { runSettingsTest } from "../platform/settingsTests.js";
import { MAINTENANCE_RELEASE_ON_START, type WatchdogState } from "../platform/watchdog.js";
import { imageTag, pinnedImage } from "./engineImage.js";
import { loadSecret } from "./secretFile.js";
import { consolePort, consoleStateDir, consoleTokenFile, updaterCommand } from "./consoleHost.js";
import { createConsolePush } from "../platform/consolePush.js";
import { PlayHub } from "../content/sandboxPlay.js";
import { SandboxPool, sandboxesMax } from "../content/sandboxHost.js";
import { addonPublicOrigin, builderHostProblem } from "../platform/builderDoor.js";
import { accessConfig, builderSocketPath, consoleSocketPath, createAccessVerifier, phoneRouteListener } from "../platform/accessJwt.js";
import { pushFilePath } from "../platform/pushStore.js";
import { cliTimeoutMs, consoleChannelTarget, containerRunnerFor, doorsTarget, maintenanceFile, type DoorsTarget } from "./consoleContainer.js";
import { DoorsClient } from "./doorsClient.js";
import type { Door } from "./doorsLink.js";
import { ConsoleChannelClient, type ChannelEvents } from "./consoleChannelClient.js";
import { offerKeyOnce } from "./keyHandoff.js";
import { addonsEnabled, startAddons, stopAddonsOnSignal } from "../addons/consoleStart.js";
import { addonsSwitch } from "../addons/addonsSwitch.js";
import { GossipHub, addonGame } from "../addons/addonGame.js";
import { mailerFromEnv } from "../platform/mailer.js";

const env = process.env;
const here = dirname(fileURLToPath(import.meta.url));
const ENGINE_DIR = resolve(here, "../..");
const PORT = consolePort(env);
const TARGET = env.ADMIN_TARGET === "local" ? "local" : "container";
const PROJECT = env.COMPOSE_PROJECT || "lazarusmud";
const STATE_DIR = consoleStateDir(env);
const MAINTENANCE = maintenanceFile(STATE_DIR);
const WATCHDOG_STATE = env.WATCHDOG_STATE ? resolve(env.WATCHDOG_STATE) : join(STATE_DIR, "watchdog-state.json");

/** The watchdog's state file, summarised for the Overview tile; undefined when it has never run here. */
function watchdogSummary(): WatchdogSummary | undefined {
  let s: WatchdogState;
  try {
    s = JSON.parse(readFileSync(WATCHDOG_STATE, "utf8")) as WatchdogState;
  } catch {
    return undefined;
  }
  const iso = (t?: number) => (t === undefined ? undefined : new Date(t).toISOString());
  // Older state files have no lastPassAt; the CLI has always written logSince at the end of each pass.
  const lastPassAt = iso(s.lastPassAt) ?? (s as { logSince?: string }).logSince;
  const pending = s.pending ?? [];
  return {
    lastPassAt,
    lastAlert: s.lastAlert ? { ...s.lastAlert, at: iso(s.lastAlert.at)! } : undefined,
    unsent: pending.length,
    unsentError: pending.at(-1)?.error,
    open: Object.keys(s.openAlerts ?? {}).length,
  };
}

function maintenanceInfo(): Pick<ContainerStatus, "maintenance" | "maintenanceSince" | "maintenanceReason"> {
  if (!existsSync(MAINTENANCE)) return { maintenance: false };
  try {
    const text = readFileSync(MAINTENANCE, "utf8");
    const reason = text.startsWith(MAINTENANCE_RELEASE_ON_START) ? "start" : text.startsWith("admin console stop") ? "stop" : "other";
    return { maintenance: true, maintenanceReason: reason, maintenanceSince: new Date(statSync(MAINTENANCE).mtimeMs).toISOString() };
  } catch {
    return { maintenance: true };
  }
}
const TOKEN_FILE = consoleTokenFile(env); // shared with consoleCtl.ts, so its sign-in link names this token

function run(cmd: string, args: string[], cwd = ENGINE_DIR, timeout = 60_000, stdin?: string, childEnv?: NodeJS.ProcessEnv): Promise<CliResult> {
  return new Promise((res) => {
    const child = execFile(cmd, args, { cwd, maxBuffer: 32 * 1024 * 1024, timeout, env: childEnv }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as { code?: unknown }).code === "number" ? (err as { code: number }).code : 1) : 0;
      res({ code, stdout: String(stdout), stderr: String(stderr) });
    });
    if (stdin !== undefined) child.stdin?.end(stdin);
  });
}

// SYS-platform-beta/console-instant-reads: the engine's console channel, tried before every CLI spawn (container target only)
const DOTENV_TEXT = TARGET === "container"
  ? ((f) => (existsSync(f) ? readFileSync(f, "utf8") : ""))(join(resolve(env.LAZARUSMUD_COMPOSE_DIR || resolve(ENGINE_DIR, "../../deploy")), ".env"))
  : "";
/** Mac and Windows hosts: the two doors to the tunnel go through the `doors` container (doorsClient.ts). */
const DOORS_TARGET = doorsTarget(env, DOTENV_TEXT);
const doorClients = new Map<Door, DoorsClient>();
const CHANNEL = TARGET === "container"
  ? consoleChannelTarget(env, DOTENV_TEXT,
    env.LAZARUSMUD_DATA || (env.LAZARUSMUD_WATCHDOG_ENV_FILE ? dirname(resolve(env.LAZARUSMUD_WATCHDOG_ENV_FILE)) : ""))
  : null;
const channelEvents: ChannelEvents = {};
const channel = CHANNEL ? new ConsoleChannelClient(CHANNEL.target, CHANNEL.secret, {
  onAccepted: (row, args) => channelEvents.onAccepted?.(row, args),
  onDone: (row, verb, result, lookup) => channelEvents.onDone?.(row, verb, result, lookup),
  onGossip: (who, text) => gossipHub.deliver(who, text),
  onState: (state) => {
    console.log(JSON.stringify({ event: "admin_console_channel", state }));
    channelEvents.onState?.(state);
  },
}) : undefined;
channel?.start();
// addon-api 2.15.0 ctx.game.gossip (addon-discord-gossip D2): add-ons' gossip listeners share the channel's one relay
const gossipHub = new GossipHub(channel, (event, fields) => console.log(JSON.stringify({ event, ...fields })));

const target = containerRunnerFor({
  run, spawn, project: PROJECT, stateDir: STATE_DIR, cwd: ENGINE_DIR, channel,
  maintenance: () => ({ ...maintenanceInfo(), watchdog: watchdogSummary() }),
  handBack: (what) => handBackToWatchdog(what),
  recreateEngine: () => recreateEngine(),
});
const { runner: containerRunner, serviceId, engineId, noContainer, countdown, pendingStopAt, dropPendingStop, watchPendingStop, startEnv, tunnelState } = target;

/**
 * Audit gap 33: removing the maintenance flag right after a start makes the watchdog's next pass see a new start time and
 * file "Engine restarted". Hand the flag to the watchdog instead: it records the new start, then clears it. No recent
 * pass (watchdog not installed or stopped) = nobody to clear it, and nobody to fool: remove it here.
 */
function handBackToWatchdog(what: string): void {
  const last = watchdogSummary()?.lastPassAt;
  if (last && Date.now() - Date.parse(last) < 5 * 60_000) {
    writeFileSync(MAINTENANCE, `${MAINTENANCE_RELEASE_ON_START} admin console ${what} ${new Date().toISOString()}\n`);
  } else rmSync(MAINTENANCE, { force: true });
}

// ---- SYS-platform-beta/console-settings: the host side of Server › Settings ----------------------------------------------
const COMPOSE_DIR = resolve(env.LAZARUSMUD_COMPOSE_DIR || resolve(ENGINE_DIR, "../../deploy"));

/** The three files Server › Settings writes; undefined (the page says not set up) on the local target or without engine.env. */
function settingsPaths(): SettingsPaths | undefined {
  if (TARGET !== "container" || !env.LAZARUSMUD_ENV_FILE) return undefined;
  const watchdog = env.LAZARUSMUD_WATCHDOG_ENV_FILE || (env.LAZARUSMUD_DATA ? join(env.LAZARUSMUD_DATA, "watchdog.env") : "");
  if (!watchdog) return undefined;
  return { engine: resolve(env.LAZARUSMUD_ENV_FILE), watchdog: resolve(watchdog), dotenv: join(COMPOSE_DIR, ".env") };
}
const SETTINGS_PATHS = settingsPaths();

async function inspectJson<T>(id: string, format: string): Promise<T | undefined> {
  const r = await run("docker", ["inspect", "--format", format, id]);
  if (r.code !== 0) return undefined;
  try { return JSON.parse(r.stdout) as T; } catch { return undefined; }
}

/** The console's own settings as it started (its Apply target compares the files with these). */
const CONSOLE_START_ENV: Record<string, string> = Object.fromEntries(applyKeys("console").map((k) => [k, env[k] ?? ""]));
async function runningEnv(target: ApplyTarget): Promise<Record<string, string> | null> {
  return target === "console" ? CONSOLE_START_ENV : startEnv(target);
}

/**
 * `docker compose` in deploy/, as the installer runs it. A value in the console's own env would beat deploy/.env (the
 * tunnel token, the compose files and the local port live there), so those and every setting are dropped from the child.
 */
function compose(args: string[], buildId: string, engineImage?: string): Promise<CliResult> {
  const childEnv: NodeJS.ProcessEnv = { ...process.env, BUILD_ID: buildId };
  for (const k of ["TUNNEL_TOKEN", "COMPOSE_FILE", "LAZARUSMUD_LOCAL_PORT", "ENGINE_IMAGE", ...SETTINGS.map((s) => s.key)]) delete childEnv[k];
  if (engineImage) childEnv.ENGINE_IMAGE = engineImage; // the exact image running now (a release's is name:tag@sha256:...)
  return run("docker", ["compose", "-p", PROJECT, ...args], COMPOSE_DIR, 300_000, undefined, childEnv);
}

/** The running engine's image reference, as started (name:tag, or name:tag@sha256:... for a release). */
async function engineImageRef(id: string): Promise<string | undefined> {
  return inspectJson<string>(id, "{{json .Config.Image}}");
}

/** Engine Apply: recreate the container so it starts with engine.env as saved. Players see a short reconnect. */
async function recreateEngine(): Promise<CliResult> {
  const id = await engineId();
  if (!id) return noContainer;
  const image = await engineImageRef(id);
  const buildId = imageTag(image);
  if (!buildId) return { code: 1, stdout: "", stderr: "could not read the running engine's build" };
  await containerRunner.cli(["queue", "log", "engine-stop"]); // audit gap 43, as a Stop
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(MAINTENANCE, `admin console apply ${new Date().toISOString()}\n`);
  const r = await compose(["up", "-d", "--no-build", "--no-deps", "--force-recreate", "engine"], buildId, pinnedImage(image));
  if (r.code !== 0) {
    rmSync(MAINTENANCE, { force: true }); // a failed recreate is the watchdog's to report
    return r;
  }
  handBackToWatchdog("apply");
  await containerRunner.cli(["queue", "log", "engine-start"]);
  return r;
}

/** deploy/update.mjs restart-console, in its own process: it waits a moment (this answer reaches the page), then restarts
 * the installed service (consoleCtl.ts), which starts this console again with the saved settings. */
const canRestartConsole = (): boolean => !!WATCHDOG_ENV && existsSync(UPDATE_SCRIPT);
function restartConsole(): CliResult {
  if (!canRestartConsole()) return { code: 1, stdout: "", stderr: "This console cannot restart itself here. Run lazarusmud-admin restart on the server." };
  spawnHostJob("console-restart", UPDATE_SCRIPT, ["restart-console"]);
  console.log(JSON.stringify({ event: "admin_console_restart_requested" }));
  return { code: 0, stdout: "", stderr: "" };
}

/**
 * SYS-platform-beta/console-mode-switch: the installer's own mode functions, from the deploy folder compose runs in. A
 * missing or older installer there means no switch on the page (the rest of Settings works as before).
 */
const installerParts: InstallerModeParts | undefined = SETTINGS_PATHS
  ? await loadInstaller(COMPOSE_DIR).then((m) => (typeof m.syncLocalDotenv === "function" && typeof m.checkPort === "function" ? m : undefined), () => undefined)
  : undefined;

/**
 * After a switch: the web proxy (compose.local.yaml publishes or drops its port, read from deploy/.env), the game server (its
 * address), then the tunnel, up for the internet or removed for this computer (a rerun of the installer skips it then).
 * No engine container = nothing to restart there: its next start reads the files.
 */
async function restartForMode(to: GameModeName): Promise<CliResult> {
  const id = await engineId();
  const image = id ? await engineImageRef(id) : undefined;
  const buildId = imageTag(image) || "local";
  const proxy = await compose(["up", "-d", "--no-deps", "--force-recreate", "proxy"], buildId, pinnedImage(image));
  if (proxy.code !== 0) return proxy;
  if (id) {
    const engine = await recreateEngine();
    if (engine.code !== 0) return engine;
  }
  if (to === "internet") return consoleSettings!.apply("tunnel", 0);
  return compose(["--profile", "tunnel", "rm", "-s", "-f", "tunnel"], buildId, pinnedImage(image));
}

const consoleSettings: ConsoleSettings | undefined = SETTINGS_PATHS && {
  ...(installerParts ? { mode: { installer: installerParts, restart: restartForMode } } : {}),
  paths: SETTINGS_PATHS,
  running: runningEnv,
  async apply(target, minutes) {
    if (target === "console") return restartConsole();
    if (target === "tunnel") {
      const id = await engineId();
      const image = id ? await engineImageRef(id) : undefined;
      const up = (service: string) => compose(["--profile", "tunnel", "up", "-d", "--no-deps", service], imageTag(image) || "local", pinnedImage(image));
      const r = await up("tunnel");
      if (DOORS_TARGET.via !== "relay") return r;
      // Mac and Windows hosts: the doors container too, on its own (deploy/install.mjs DOORS_UP): its trouble never keeps the tunnel down
      const d = await up("doors");
      if (d.code !== 0) console.log(JSON.stringify({ event: "admin_console_doors", state: "not started", error: d.stderr.trim().slice(-300) }));
      return r;
    }
    if (minutes > 0) return countdown(minutes, "apply");
    if (pendingStopAt() !== undefined) dropPendingStop("applied now instead");
    return recreateEngine();
  },
  test: (group, values, to) => runSettingsTest(group, values, to, {
    doors: (door) => (DOORS_TARGET.via === "none" ? "unavailable" : doorClients.get(door)?.state),
    door: () => ({ running: BUILDER_HOST, mounts: addons?.hook.signInMounts?.() ?? [] }),
    tunnel: tunnelState,
  }),
};

/** The GitHub list on Players › Reports, from the files as saved (a reader per repo and token, so its minute cache holds). */
let issuesCache: { key: string; read: ReturnType<typeof githubIssuesReader> } | undefined;
function issuesReader(): ReturnType<typeof githubIssuesReader> {
  const v: Record<string, string | undefined> = SETTINGS_PATHS ? settingsValues(SETTINGS_PATHS) : env;
  // settingsValues already folds the old split keys into GITHUB_*; `env` (no settings files) may still carry them.
  const repo = v.ISSUES_GITHUB_REPO || v.GITHUB_REPO || v.ALERT_GITHUB_REPO || v.BUG_GITHUB_REPO;
  const token = v.ISSUES_GITHUB_TOKEN || v.GITHUB_TOKEN || v.ALERT_GITHUB_TOKEN || v.BUG_GITHUB_TOKEN;
  const key = `${repo}\0${token}`;
  if (issuesCache?.key !== key) issuesCache = { key, read: githubIssuesReader({ repo, token }) };
  return issuesCache.read;
}

const unavailable: CliResult = { code: 1, stdout: "", stderr: "not available with ADMIN_TARGET=local (no container)" };

/** The dev DB through the same CLI (packages/engine/data/players.db unless DB_PATH): for trying the console out. */
// The CLI's `invite gate` reads the saved INVITEGATE option; only before the engine's first boot on a DB does it fall back to
// INVITE_GATE from its own env (the value that boot will take). Locally the console's env is not the dev engine's (`pnpm dev`
// sets INVITE_GATE=off inline; s366, SYS-platform-beta/console-local-invite-flag), so give it the dev stack's value.
const localCliEnv = (): NodeJS.ProcessEnv => ({ ...process.env, INVITE_GATE: process.env.INVITE_GATE ?? "off" });
const localRunner: ConsoleRunner = {
  cli: (args, stdin) => run(process.execPath, ["--import", "tsx", "src/admin/cli.ts", ...withOrigin(args), "--json"], ENGINE_DIR, cliTimeoutMs(args, stdin), stdin, localCliEnv()),
  container: async () => ({ available: false, detail: "local target: the dev DB, no container" }),
  stop: async () => unavailable,
  start: async () => unavailable,
  logs: async () => unavailable,
};

const loadToken = () => loadSecret(TOKEN_FILE);

if (TARGET === "container" && pendingStopAt() !== undefined) watchPendingStop(1_000); // resume a timed stop after a console restart

/**
 * SYS-platform-beta/console-react-port: the page is packages/admin-console's build (dist/). A release carries it
 * (scripts/export-release.sh builds it); a dev checkout builds it with `pnpm --filter @lazarus/admin-console build`
 * (the installer and `pnpm admin-console` do). Read once at start: a rebuilt page needs a console restart.
 */
const CONSOLE_DIST = resolve(ENGINE_DIR, "../admin-console/dist");
const TYPES: Record<string, string> = { ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2" };
function consoleAssets(): ConsoleAssets {
  let html: string;
  try {
    html = readFileSync(join(CONSOLE_DIST, "index.html"), "utf8");
  } catch {
    return { html: NOT_BUILT_PAGE };
  }
  const files: NonNullable<ConsoleAssets["files"]> = {};
  const dir = join(CONSOLE_DIST, "assets");
  for (const name of existsSync(dir) ? readdirSync(dir) : []) {
    const type = TYPES[extname(name)];
    if (type) files[`/assets/${name}`] = { type, body: readFileSync(join(dir, name)) };
  }
  return { html, files };
}
const NOT_BUILT_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>LazarusMUD console: not built</title></head><body>
<h1>The console page is not built</h1><p>This is a development checkout. From the repository folder run:</p>
<pre>pnpm --filter @lazarus/admin-console build</pre><p>then restart the console (lazarusmud-admin restart).</p></body></html>`;
const token = loadToken();

/**
 * SYS-platform-beta/console-pwa-push: the console's remote web address, from the Remote access card (Server › Settings › Remote access) only (owner s411: the
 * Tailscale route is gone, and a guessed Tailscale name could never pass Cloudflare Access).
 */
const PHONE_HOST = phoneHostOf(env.ADMIN_CONSOLE_PHONE_HOST ?? "") || undefined;
// SYS-platform-beta/editor-remote-builders (ADR-0039 Amendment 2, threat T9): the builders' address, only when it is a
// plain domain of its own (not the console's address, not the game domain); else the door stays shut, with a log line.
const BUILDER_HOST = (() => {
  const host = env.EDITOR_BUILDER_HOST?.trim().toLowerCase() ?? "";
  if (!host) return "";
  const engineEnv = env.LAZARUSMUD_ENV_FILE && existsSync(env.LAZARUSMUD_ENV_FILE) ? parseEnv(readFileSync(env.LAZARUSMUD_ENV_FILE, "utf8")) : {};
  const problem = builderHostProblem(host, { phoneHost: PHONE_HOST, gameOrigin: engineEnv.CLIENT_ORIGIN ?? env.CLIENT_ORIGIN });
  if (problem) console.log(JSON.stringify({ event: "admin_console_builder_door_off", host, why: problem }));
  return problem ? "" : host;
})();
const PUBLIC_ORIGIN = addonPublicOrigin(BUILDER_HOST || undefined, PHONE_HOST);
const push = createConsolePush({ file: pushFilePath(STATE_DIR), phoneHost: PHONE_HOST, iconDir: join(here, "console", "icons") });
// ---- SYS-platform-beta/update-command: the Updates card runs deploy/update.mjs (check here; apply in its own process) ----
const UPDATE_SCRIPT = join(COMPOSE_DIR, "update.mjs");
const UPDATE_STATE = join(STATE_DIR, "update.json");
const PREPARE_STATE = join(STATE_DIR, "prepare.json");
// SYS-platform-beta/host-maintenance-restart: deploy/host-restart.mjs's record (each timer pass writes its check).
const HOST_RESTART_STATE = join(STATE_DIR, "host-restart.json");
const WATCHDOG_ENV = SETTINGS_PATHS?.watchdog;
let liveHub: ConsoleLive | undefined;

/**
 * SYS-platform-beta/console-instant-reads: what the pages learn from the channel, on the live stream.
 *   engine   {channel: up|stopping|down|replaced|off}  (off: no channel; every call spawns the CLI)
 *   pending  [{row, words}]  write rows the engine accepted from this console and has not finished
 *   done     {row, verb, result}  an admin row finished (pages re-read what it changed)
 * A row that finished while the channel was down sends no done: on reconnect each pending row is asked once.
 */
const pendingRows = new Map<number, string>();
const publishPending = () => liveHub?.publish("pending", [...pendingRows].map(([row, words]) => ({ row, words })));
channelEvents.onAccepted = (row, args) => {
  pendingRows.set(row, args.filter((a) => !a.startsWith("--")).slice(0, 2).join(" "));
  publishPending();
};
channelEvents.onDone = (row, verb, result, lookup) => {
  const mine = pendingRows.delete(row);
  if (mine) publishPending();
  // vps-engine-cpu-episodes: a lookup (the `status` read this refresh itself runs, `bots`, a plain `rates` ...) changed
  // nothing, so nothing is re-read. Re-reading on it looped: status -> done -> refresh status, ~135 rows a second on the game
  // loop and a players.db write per row, for as long as a console page was open.
  if (lookup) return;
  liveHub?.publish("done", { row, verb, result });
  liveHub?.refresh("status", "queue");
};
channelEvents.onState = (state) => {
  liveHub?.publish("engine", { channel: state });
  if (state !== "up") return;
  liveHub?.refresh("status", "queue", "zone"); // what changed while it was away
  for (const row of [...pendingRows.keys()]) {
    void channel!.run(["queue", "show", String(row), "--json"]).then((r) => {
      const q = JSON.parse(r.out || "null") as { done_at?: string | null; verb?: string; result?: string | null } | null;
      if (!q || q.done_at) channelEvents.onDone?.(row, q?.verb ?? "", q?.result ?? "");
    }).catch(() => {});
  }
};
let lastCheck: { at: string; result: unknown } | undefined;
const readUpdateState = (): { status?: string; pid?: number } | null => {
  try { return JSON.parse(readFileSync(UPDATE_STATE, "utf8")) as { status?: string; pid?: number }; } catch { return null; }
};
/** An update that says "running" but whose process is gone (the computer restarted mid-update) is not running. */
const updateRunning = (): boolean => {
  const st = readUpdateState();
  if (st?.status !== "running" || !st.pid) return false;
  try { process.kill(st.pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
};
const readPrepareState = (): { tag?: string; status?: string; pid?: number } | null => {
  try { return JSON.parse(readFileSync(PREPARE_STATE, "utf8")) as { tag?: string; status?: string; pid?: number }; } catch { return null; }
};
/** A prepare that says "running" but whose process is gone is not running. */
const prepareRunning = (): boolean => {
  const st = readPrepareState();
  if (st?.status !== "running" || !st.pid) return false;
  try { process.kill(st.pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
};
const updateView = () => {
  const st = readUpdateState();
  const run = st && st.status === "running" && !updateRunning() ? { ...st, interrupted: true } : st;
  const pst = readPrepareState();
  const prepare = pst && pst.status === "running" && !prepareRunning() ? { ...pst, interrupted: true } : pst;
  let hostRestart: unknown = null;
  try { hostRestart = JSON.parse(readFileSync(HOST_RESTART_STATE, "utf8")); } catch { /* not set up on this computer */ }
  return { configured: true, check: lastCheck?.result ?? null, checkedAt: lastCheck?.at ?? null, run, prepare, hostRestart };
};
/** The prepare-updates switch (Updates card label; CLI prepare-updates; on unless turned off, and on while the game server can't be asked). */
async function prepareEnabled(): Promise<boolean> {
  const r = await (TARGET === "local" ? localRunner : containerRunner).cli(["prepare-updates"]).catch(() => undefined);
  if (r?.code !== 0) return true;
  try { return (JSON.parse(r.stdout.trim()) as { on?: unknown }).on !== false; } catch { return true; }
}
let prepareWatch: NodeJS.Timeout | undefined;
/** Publish prepare.json to the live stream every 2 s while a prepare runs, and once more when it has ended. */
function watchPrepare(): void {
  if (prepareWatch) return;
  prepareWatch = setInterval(() => {
    liveHub?.publish("update", updateView());
    if (!prepareRunning() && prepareWatch) { clearInterval(prepareWatch); prepareWatch = undefined; }
  }, 2_000);
  prepareWatch.unref();
}
/** After a check: start the background prepare for a ready game-server release (once per tag; updatePrepare.ts). */
async function maybePrepare(latest: { tag: string; kind: string; ready: boolean } | undefined): Promise<void> {
  if (!latest?.ready || latest.kind !== "engine") return;
  const go = shouldPrepare({
    latest, enabled: await prepareEnabled(), updateRunning: updateRunning(), restoreRunning: restoreRunning(),
    prepare: readPrepareState(), prepareRunning: prepareRunning(),
  });
  if (!go) return;
  spawnHostJob("prepare", UPDATE_SCRIPT, ["prepare", latest.tag]);
  console.log(JSON.stringify({ event: "update_prepare_started", tag: latest.tag }));
  setTimeout(watchPrepare, 500).unref();
}
let updateWatch: NodeJS.Timeout | undefined;
/** Publish update.json to the live stream every 2 s while an update runs, and once more when it has ended. */
function watchUpdate(): void {
  if (updateWatch) return;
  updateWatch = setInterval(() => {
    liveHub?.publish("update", updateView());
    if (!updateRunning() && updateWatch) {
      clearInterval(updateWatch);
      updateWatch = undefined;
      // console-cards-stale-after-action: the check from before the update still names the tag just installed.
      void checkUpdates().catch(() => undefined);
    }
  }, 2_000);
  updateWatch.unref();
}
async function checkUpdates(): Promise<unknown> {
  const r = await run(process.execPath, [UPDATE_SCRIPT, "check", "--json", "--env", WATCHDOG_ENV!], resolve(COMPOSE_DIR, ".."), 120_000);
  let result: unknown;
  try { result = JSON.parse(r.stdout.trim().split("\n").at(-1)!); } catch { result = { ok: false, problems: [(r.stderr || r.stdout).trim().slice(-300) || "The check did not answer."] }; }
  lastCheck = { at: new Date().toISOString(), result };
  const latest = (result as { latest?: { tag: string; kind: "engine" | "client"; ready: boolean } }).latest;
  if (latest?.ready) await push.notifyUpdate(latest.tag, latest.kind).catch(() => 0);
  await maybePrepare(latest).catch(() => undefined);
  liveHub?.publish("update", updateView());
  return updateView();
}
/** Start deploy/<job>.mjs as its own process (it outlives a console restart), its output appended to <state>/<job>.log. */
function spawnHostJob(job: "update" | "restore" | "prepare" | "console-restart" | "world-live", script: string, args: string[], input?: string): void {
  mkdirSync(STATE_DIR, { recursive: true });
  const log = join(STATE_DIR, `${job}.log`);
  const systemdRun = process.platform === "linux" && existsSync("/run/systemd/system");
  const c = updaterCommand(process.platform, {
    node: process.execPath, script, args: [...args, "--env", WATCHDOG_ENV!],
    cwd: resolve(COMPOSE_DIR, ".."), log, systemdRun, unit: `lazarusmud-${job}-${Date.now()}`,
  });
  // The console's env carries settings that would beat deploy/.env in compose and the installer: the job gets none.
  const childEnv: NodeJS.ProcessEnv = { ...process.env };
  for (const k of ["TUNNEL_TOKEN", "COMPOSE_FILE", "LAZARUSMUD_LOCAL_PORT", "ENGINE_IMAGE", "BUILD_ID", ...SETTINGS.map((x) => x.key)]) delete childEnv[k];
  const fd = openSync(log, "a");
  try {
    // `input` (a backup key, Windows only: keyHandoff.ts) goes on the job's stdin and is never written anywhere
    const child = spawn(c.cmd, c.args, { cwd: resolve(COMPOSE_DIR, ".."), env: childEnv, detached: c.detached, stdio: [input === undefined ? "ignore" : "pipe", fd, fd], windowsHide: true });
    child.on("error", (e) => console.log(JSON.stringify({ event: `${job}_spawn_failed`, error: e.message })));
    if (input !== undefined) child.stdin?.end(input);
    child.unref();
  } finally {
    closeSync(fd);
  }
}
function startUpdate(tag: string, minutes: number): { ok: boolean; message: string } {
  if (updateRunning()) return { ok: false, message: "An update is already running." };
  if (restoreRunning()) return { ok: false, message: "A backup is being restored. Wait for it to end." };
  if (worldLiveRunning()) return { ok: false, message: "A world is being made live. Wait for it to end." };
  spawnHostJob("update", UPDATE_SCRIPT, ["apply", tag, "--minutes", String(minutes)]);
  console.log(JSON.stringify({ event: "update_started", tag, minutes }));
  setTimeout(watchUpdate, 500).unref();
  return { ok: true, message: `Updating to ${tag}. The steps show here as they run.` };
}
function startRollback(minutes: number, expect: RollbackMode): { ok: boolean; message: string } {
  if (updateRunning()) return { ok: false, message: "An update is already running." };
  if (restoreRunning()) return { ok: false, message: "A backup is being restored. Wait for it to end." };
  if (worldLiveRunning()) return { ok: false, message: "A world is being made live. Wait for it to end." };
  spawnHostJob("update", UPDATE_SCRIPT, ["rollback", "--minutes", String(minutes), "--expect", expect]);
  console.log(JSON.stringify({ event: "update_rollback_started", minutes, expect }));
  setTimeout(watchUpdate, 500).unref();
  return { ok: true, message: "Going back has started. The steps show here as they run." };
}
// ---- SYS-platform-beta/console-backup-restore: Restore on the Backup list runs deploy/restore.mjs in its own process ----
const RESTORE_SCRIPT = join(COMPOSE_DIR, "restore.mjs");
const RESTORE_STATE = join(STATE_DIR, "restore.json");
const readRestoreState = (): { status?: string; pid?: number } | null => {
  try { return JSON.parse(readFileSync(RESTORE_STATE, "utf8")) as { status?: string; pid?: number }; } catch { return null; }
};
function restoreRunning(): boolean {
  const st = readRestoreState();
  if (st?.status !== "running" || !st.pid) return false;
  try { process.kill(st.pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
}
const restoreView = () => {
  const st = readRestoreState();
  return { configured: true, run: st && st.status === "running" && !restoreRunning() ? { ...st, interrupted: true } : st };
};
let restoreWatch: NodeJS.Timeout | undefined;
/** Publish restore.json to the live stream every 2 s while a restore runs, and once more when it has ended. */
function watchRestore(): void {
  if (restoreWatch) return;
  restoreWatch = setInterval(() => {
    liveHub?.publish("restore", restoreView());
    if (!restoreRunning() && restoreWatch) {
      clearInterval(restoreWatch);
      restoreWatch = undefined;
      liveHub?.refresh("container", "status");
    }
  }, 2_000);
  restoreWatch.unref();
}
async function startRestore(name: string, minutes: number, key: string | undefined, world: RestoreWorld): Promise<{ ok: boolean; message: string }> {
  if (restoreRunning()) return { ok: false, message: "A restore is already running." };
  if (updateRunning()) return { ok: false, message: "An update is running. Wait for it to end." };
  if (worldLiveRunning()) return { ok: false, message: "A world is being made live. Wait for it to end." };
  // backup-identity-off-engine: an encrypted backup's key goes to the job in memory, never a file: over a one-time socket
  // in a private folder (keyHandoff.ts: a systemd unit's stdin is not ours), or on stdin on Windows (a plain child there,
  // and a named pipe's default access would let other users of the computer connect)
  if (key && process.platform === "win32") {
    spawnHostJob("restore", RESTORE_SCRIPT, ["apply", name, "--minutes", String(minutes), "--world", world, "--key-stdin"], key);
  } else {
    const offer = key ? await offerKeyOnce(key, STATE_DIR) : undefined;
    spawnHostJob("restore", RESTORE_SCRIPT, ["apply", name, "--minutes", String(minutes), "--world", world, ...(offer ? ["--key-from", offer.where] : [])]);
  }
  console.log(JSON.stringify({ event: "restore_started", name, minutes, world }));
  setTimeout(watchRestore, 500).unref();
  return { ok: true, message: "The restore has started. Its steps show here as they run." };
}
const restores: ConsoleRestores | undefined =
  TARGET === "container" && WATCHDOG_ENV && existsSync(RESTORE_SCRIPT)
    ? { view: async () => restoreView(), apply: async (name, minutes, key, world) => startRestore(name, minutes, key, world) }
    : undefined;

const updates: ConsoleUpdates | undefined =
  TARGET === "container" && WATCHDOG_ENV && existsSync(join(COMPOSE_DIR, "engine-image.json")) && existsSync(UPDATE_SCRIPT)
    ? { view: async () => updateView(), check: checkUpdates, apply: async (tag, minutes) => startUpdate(tag, minutes), rollback: async (minutes, expect) => startRollback(minutes, expect) }
    : undefined;

// The world the server plays, host side: the game-data folder, and content.db by engine.env's CONTENT_DB_PATH mapped through
// the engine's state mount (SYS-platform-beta/gear-review-content-db-path-override). Read once at start, as the engine reads
// engine.env at its own start; the console restarts with every update.
const GAME_DATA = gearDataDir(env, TARGET === "local" ? "local" : "container");
const CONTENT_DB = gearContentDb(env, TARGET === "local" ? "local" : "container",
  TARGET === "container" && env.LAZARUSMUD_ENV_FILE && existsSync(env.LAZARUSMUD_ENV_FILE) ? parseEnv(readFileSync(env.LAZARUSMUD_ENV_FILE, "utf8")) : {});
// ---- SYS-platform-beta/console-make-world-live: the Worlds card's Make live runs deploy/world-live.mjs in its own process ----
const WORLD_LIVE_SCRIPT = join(COMPOSE_DIR, "world-live.mjs");
const WORLD_LIVE_STATE = join(STATE_DIR, "world-live.json");
const readWorldLiveState = (): WorldLiveState | null => {
  try { return JSON.parse(readFileSync(WORLD_LIVE_STATE, "utf8")) as WorldLiveState; } catch { return null; }
};
let worldLiveStarted: StartedRun | undefined; // the last Make Live from here: running until its job writes its own state
function worldLiveRunning(): boolean {
  const st = readWorldLiveState();
  return starting(st, worldLiveStarted, Date.now()) || worldLiveAlive(st);
}
function worldLiveAlive(st: WorldLiveState | null): boolean {
  if (st?.status !== "running" || !st.pid) return false;
  try { process.kill(st.pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
}
function worldsView(): unknown {
  const st = readWorldLiveState();
  let worlds: unknown = [];
  let error: string | undefined;
  try { worlds = CONTENT_DB ? listWorlds({ liveDb: CONTENT_DB, dir: dirname(CONTENT_DB) }) : []; } catch (e) { error = (e as Error).message; }
  return { configured: true, worlds, ...(error ? { error } : {}), run: worldLiveRun(st, worldLiveAlive(st), worldLiveStarted, Date.now()) };
}
function startWorldLive(id: string, minutes: number, characters: "keep" | "fresh"): { ok: boolean; message: string } {
  if (worldLiveRunning()) return { ok: false, message: "A world is already being made live." };
  if (updateRunning()) return { ok: false, message: "An update is running. Wait for it to end." };
  if (restoreRunning()) return { ok: false, message: "A backup is being restored. Wait for it to end." };
  const name = CONTENT_DB ? listWorlds({ liveDb: CONTENT_DB, dir: dirname(CONTENT_DB) }).find((w) => w.id === id)?.name : undefined;
  worldLiveStarted = { id, name: name ?? id, at: Date.now() };
  spawnHostJob("world-live", WORLD_LIVE_SCRIPT, ["apply", id, "--minutes", String(minutes), "--characters", characters]);
  console.log(JSON.stringify({ event: "world_live_started", id, minutes, characters }));
  return { ok: true, message: "Making the world live has started. Its steps show here as they run." };
}
const worlds: ConsoleWorlds | undefined =
  TARGET === "container" && WATCHDOG_ENV && CONTENT_DB && existsSync(WORLD_LIVE_SCRIPT)
    ? { view: async () => worldsView(), makeLive: async (id, minutes, characters) => startWorldLive(id, minutes, characters) }
    : undefined;
const SESSION_SECRET = loadSecret(TOKEN_FILE.replace(/\.token$/, "") + ".session");
// The game's mail as engine.env sets it, read on each use (a saved setting applies at once): the editor's and add-ons' mail.
const consoleMailer = () => mailerFromEnv({ ...env, ...(env.LAZARUSMUD_ENV_FILE && existsSync(env.LAZARUSMUD_ENV_FILE) ? parseEnv(readFileSync(env.LAZARUSMUD_ENV_FILE, "utf8")) : {}) });
// SYS-platform-beta/addon-host-core H2: on unless ADDONS_ENABLED=0 (read once here). The add-ons that are on load now, once;
// the Add-ons page's changes take effect at the next console restart.
// editor-sandbox-play S2: the play area under the editor's mount (its sandboxes, tickets and client). The play client is the
// web client's embedded build (Stream P): $LAZARUSMUD_DATA/client-play on an install, packages/web-client/dist-play in a checkout.
const PLAY_DATA_DIR = env.LAZARUSMUD_DATA || (env.LAZARUSMUD_WATCHDOG_ENV_FILE ? dirname(resolve(env.LAZARUSMUD_WATCHDOG_ENV_FILE)) : "");
const PLAY_CLIENT_DIR = [PLAY_DATA_DIR ? join(PLAY_DATA_DIR, "client-play") : "", resolve(ENGINE_DIR, "../web-client/dist-play")]
  .find((d) => d && existsSync(join(d, "index.html")));
// Add-ons › Remote builders › Draft Playtests at Once (EDITOR_SANDBOXES_MAX, watchdog.env; read once here, Apply restarts the console)
const playHub = new PlayHub(new SandboxPool({ max: sandboxesMax(env.EDITOR_SANDBOXES_MAX) }), PLAY_CLIENT_DIR, undefined, GAME_DATA ? { dataDir: GAME_DATA } : {});
const consoleRestart = canRestartConsole()
  ? { restart: async () => { const r = restartConsole(); return { ok: r.code === 0, message: r.code === 0 ? "The console is restarting. This page reconnects in a moment." : r.stderr }; } }
  : {};
const addonsStart = await startAddons(env, {
  repoDir: resolve(ENGINE_DIR, "../.."), stateDir: STATE_DIR,
  // addon-api 1.16.0 ctx.content: the same world the server plays (and the editor's worlds folder), none without a content.db
  ...(CONTENT_DB ? { content: { home: { liveDb: CONTENT_DB, dir: dirname(CONTENT_DB), gameDataDir: GAME_DATA }, engine: TARGET === "local" ? localRunner : containerRunner, now: () => new Date(), writeWaitMs: 2000, play: playHub } } : {}),
  // addon-api 1.17.0: the game's mail, secrets made from the console's sign-in secret, and the address for links (the
  // builders' door when on, editor-remote-builders T10: invite links must not point behind the console's Access).
  mailer: consoleMailer, consoleSecret: SESSION_SECRET, ...(PUBLIC_ORIGIN ? { publicOrigin: PUBLIC_ORIGIN } : {}),
  // addon-api 2.14.0 ctx.game: named reads of the game options, through the same CLI runner (editor-runic-name-shown)
  game: addonGame((args) => (TARGET === "local" ? localRunner : containerRunner).cli(args), gossipHub.gossip),
  ...consoleRestart,
});
// SYS-platform-beta/addons-off-switch-in-console: the settings file this console starts from, on either target
const START_ENV_FILE = env.LAZARUSMUD_WATCHDOG_ENV_FILE ? resolve(env.LAZARUSMUD_WATCHDOG_ENV_FILE) : WATCHDOG_ENV;
const addons = addonsStart && "hook" in addonsStart ? addonsStart : undefined;
const server = createConsoleServer({
  port: PORT,
  token,
  runner: TARGET === "local" ? localRunner : containerRunner,
  assets: consoleAssets(),
  targetLabel: TARGET === "local" ? "dev DB (local)" : `compose project ${PROJECT}`,
  sessionSecret: SESSION_SECRET,
  guideDir: resolve(ENGINE_DIR, "../../deploy/guide"), // the sysop guide; deploy/ never enters the engine image
  // install: $LAZARUSMUD_DATA/game-data (console-gear-data-dir); items from $LAZARUSMUD_DATA/db/content.db when there is one
  gear: gearReview(GAME_DATA, CONTENT_DB),
  // SYS-platform-beta/editor-world-card-console: the installed world's anchors, from the same world the gear review reads
  world: () => readWorldCard(GAME_DATA, CONTENT_DB),
  push,
  issues: () => issuesReader()(),
  settings: consoleSettings,
  updates,
  restores,
  worlds,
  logFiles: { watchdog: join(STATE_DIR, "watchdog.log"), console: join(STATE_DIR, "admin-console.log") },
  ...(addons ? { addons: addons.hook } : {}),
  ...(addonsStart && "problem" in addonsStart ? { addonsProblem: addonsStart.problem } : {}),
  ...(START_ENV_FILE && existsSync(START_ENV_FILE) ? { addonsSwitch: addonsSwitch({ file: START_ENV_FILE, running: addonsEnabled(env), ...consoleRestart }) } : {}),
  play: playHub,
  onLive: (live) => { liveHub = live; live.publish("engine", { channel: channel ? channel.engineState : "off" }); },
});
if (restores && restoreRunning()) watchRestore(); // a console restarted mid-restore picks the steps up again
if (updates) {
  if (prepareRunning()) watchPrepare();
  if (updateRunning()) watchUpdate(); // resume after the update restarted this console
  setTimeout(() => void checkUpdates().catch(() => undefined), 60_000).unref();
  setInterval(() => void checkUpdates().catch(() => undefined), 30 * 60_000).unref();
}
// The phones' minute check: new requests, bugs, backup and mail trouble (one CLI call), and new tester issues.
const runner = TARGET === "local" ? localRunner : containerRunner;
setInterval(() => void push.pollOnce(() => runner.cli(["push", "poll"]), () => issuesReader()()).catch(() => undefined), 60_000).unref();
// addon-host-core H2b: with add-ons on, a stop (SIGTERM / Ctrl-C) stops each add-on first; off, nothing changes.
if (addons) stopAddonsOnSignal(addons.stop, { close: () => server.close() });
server.listen(PORT, "127.0.0.1", () => {
  console.log(JSON.stringify({ event: "admin_console_started", port: PORT, target: TARGET, tokenFile: TOKEN_FILE }));
  // audit gap 44: the sign-in URL carries the token, so it is printed only to a terminal (a hand-run), never to the
  // installed job's log file; the LazarusMUD Admin app reads the token file itself.
  if (process.stdout.isTTY) console.log(`Open: http://localhost:${PORT}/login?token=${token}`);
  else console.log(`Sign in with the LazarusMUD Admin launcher or \`lazarusmud-admin\` (the token is in ${TOKEN_FILE}).`);
});

/** Opens a door to the tunnel: its Unix socket in the data folder, or on Mac and Windows the `doors` container (doorsTarget). */
function openDoor(name: Door, srv: ReturnType<typeof createServer>, sock: string, target: Exclude<DoorsTarget, { via: "none" }>, opened: (where: { socket: string } | { port: number }) => void): void {
  if (target.via === "relay") {
    const client = new DoorsClient({ door: name, server: srv, port: target.port, secret: target.secret, onState: (state) => console.log(JSON.stringify({ event: "admin_console_doors", door: name, state })) });
    doorClients.set(name, client);
    client.start();
    opened({ port: target.port });
    return;
  }
  mkdirSync(dirname(sock), { recursive: true, mode: 0o755 });
  if (existsSync(sock) && statSync(sock).isSocket()) rmSync(sock); // a crashed console's leftover
  srv.listen(sock, () => {
    chmodSync(sock, 0o666);
    opened({ socket: sock });
  });
}

/**
 * SYS-platform-beta/console-on-phone (owner s410): the Cloudflare Access route. With the phone address and the three Access
 * settings saved, the console also listens on a Unix socket in the data folder, which compose.yaml mounts read-only into
 * the tunnel container (the tunnel's public hostname points at `unix:/run/lazarusmud-console/console.sock`). Every request
 * there needs a valid Access token (platform/accessJwt.ts); 127.0.0.1 is unchanged. A settings change needs a console restart.
 */
const ACCESS = accessConfig(env);
const DATA_DIR = env.LAZARUSMUD_DATA || (env.LAZARUSMUD_WATCHDOG_ENV_FILE ? dirname(resolve(env.LAZARUSMUD_WATCHDOG_ENV_FILE)) : "");
if (ACCESS && PHONE_HOST && DATA_DIR && DOORS_TARGET.via !== "none") {
  try {
    const check = createAccessVerifier(ACCESS);
    const refused = (why: string) => console.log(JSON.stringify({ event: "admin_console_phone_refused", why }));
    const phone = createServer(phoneRouteListener(server, check, PHONE_HOST, refused, (path) => !!push.publicFile(path)));
    phone.on("error", (e) => console.log(JSON.stringify({ event: "admin_console_phone_error", error: String(e) })));
    // the tunnel runs as another user (0666); every request still needs an Access token
    openDoor("console", phone, consoleSocketPath(DATA_DIR), DOORS_TARGET, (where) => console.log(JSON.stringify({ event: "admin_console_phone_route", ...where, host: PHONE_HOST, team: ACCESS.team })));
  } catch (e) {
    console.log(JSON.stringify({ event: "admin_console_phone_error", error: String(e) }));
  }
} else if (ACCESS || env.ADMIN_CONSOLE_ACCESS_TEAM || env.ADMIN_CONSOLE_ACCESS_AUD || env.ADMIN_CONSOLE_ACCESS_EMAILS) {
  console.log(JSON.stringify({ event: "admin_console_phone_off", why: !ACCESS ? "Access settings incomplete" : !PHONE_HOST ? "no phone address" : !DATA_DIR ? "no data folder" : DOORS_TARGET.via === "none" ? DOORS_TARGET.why : "" }));
}

/**
 * SYS-platform-beta/editor-remote-builders (dark): the builders' door. With `EDITOR_BUILDER_HOST` set (the builders'
 * address, e.g. `build.mygame.com`), the console also listens on `builders.sock` beside the phone route's socket, for a
 * tunnel route with no Cloudflare Access in front: the editor's builders sign in themselves (ADR-0038). The door reaches
 * only add-on mounts with their own sign-in (`createConsoleServer`'s `builderDoor`); 127.0.0.1 is unchanged. Its own public
 * address (ADR-0039 Amendment 2; threat list in editor-experience.md §16), checked above (BUILDER_HOST); set on Server ›
 * Add-ons › Remote builders (consoleSettings.ts EDITOR_BUILDER_HOST).
 */
if (BUILDER_HOST && DATA_DIR && DOORS_TARGET.via === "none") console.log(JSON.stringify({ event: "admin_console_builder_door_error", error: DOORS_TARGET.why }));
else if (BUILDER_HOST && DATA_DIR) {
  try {
    const door = createServer(server.builderDoor(BUILDER_HOST));
    door.on("upgrade", server.builderDoorUpgrade(BUILDER_HOST)); // editor-sandbox-play S2: the play socket only
    door.on("error", (e) => console.log(JSON.stringify({ event: "admin_console_builder_door_error", error: String(e) })));
    // the tunnel runs as another user (0666); the door holds only the builders' own sign-in
    openDoor("builders", door, builderSocketPath(DATA_DIR), DOORS_TARGET as Exclude<DoorsTarget, { via: "none" }>, (where) => console.log(JSON.stringify({ event: "admin_console_builder_door", ...where, host: BUILDER_HOST })));
  } catch (e) {
    console.log(JSON.stringify({ event: "admin_console_builder_door_error", error: String(e) }));
  }
}
