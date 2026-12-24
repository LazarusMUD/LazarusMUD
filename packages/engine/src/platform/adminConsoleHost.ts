import type { IssuesResult } from "./githubIssues.js";
import type { ConsolePush } from "./consolePush.js";
import type { GearReview } from "../admin/gearReview.js";
import type { WorldCard } from "../admin/worldCard.js";
import type { PlayHub } from "../content/sandboxPlay.js";
import type { Readable } from "node:stream";
import type { GameModeName, InstallerModeParts } from "./gameMode.js";
import type { ApplyTarget, SettingsGroupId, SettingsPaths } from "./consoleSettings.js";
import type { ConsoleLive } from "./consoleLive.js";

export interface CliResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** One compose service's container, from `docker inspect`. */
export interface ServiceState {
  running: boolean;
  health: string;
  startedAt?: string;
  image?: string;
  restartCount: number;
}

export interface ContainerStatus {
  available: boolean;
  exists?: boolean;
  running?: boolean;
  health?: string;
  startedAt?: string;
  image?: string;
  restartCount?: number;
  /** SYS-platform-beta/edge-deploy (C4 e): the edge container (players' connections); absent before the edge or unreadable. */
  edge?: ServiceState;
  maintenance?: boolean;
  /** When the maintenance flag was set (ISO), and by what: a console Stop, a console Start waiting for the watchdog, or by hand. */
  maintenanceSince?: string;
  maintenanceReason?: "stop" | "start" | "other";
  /** A timed Stop engine is counting down: when the console stops the container (ISO). */
  pendingStopAt?: string;
  /** The countdown ends in a settings Apply (the engine restarts with the saved settings), not a stop. */
  pendingStopApply?: boolean;
  /** The watchdog's own state file (SYS-platform-beta/watchdog-alert-reliability, gap 32); absent = no file found. */
  watchdog?: WatchdogSummary;
  detail?: string;
}

export interface ConsoleAssets {
  html: string;
  files?: Record<string, { type: string; body: string | Buffer }>;
}

export interface WatchdogSummary {
  lastPassAt?: string;
  lastAlert?: { title: string; at: string; url?: string; error?: string };
  /** Alerts or closes GitHub has not accepted yet; the watchdog re-sends them every 10 minutes. */
  unsent: number;
  unsentError?: string;
  /** Condition alerts (down, unhealthy) filed and still open; closed by the watchdog on recovery. */
  open: number;
}

/** What the console drives. `admin/console.ts` wires it to docker; tests inject a fake. */
export interface ConsoleRunner {
  /** `stdin` is piped to the CLI (only `mail notice`, `notice-preview` and `notice-copy` take any: the body). */
  cli(args: string[], stdin?: string): Promise<CliResult>;
  container(): Promise<ContainerStatus>;
  /** `minutes` > 0: a timed stop (the engine counts down with shutdown notices, then the console stops it). */
  stop(minutes?: number): Promise<CliResult>;
  start(): Promise<CliResult>;
  /** `until`: only lines written before it (the Logs card's "Earlier" fold, SYS-platform-beta/console-logs-grouped). */
  logs(tail: number, until?: Date): Promise<CliResult>;
  /**
   * SYS-platform-beta/console-logs-server-range: the game's whole log in a range, as a stream (per-day counts and the
   * download read it a line at a time). A failure is the plain-language result. Absent: the counts and the download
   * fall back to the last 5000 lines from `logs`.
   */
  logStream?(since?: Date, until?: Date): Promise<Readable | CliResult>;
}

/** What a mount answers (the editor hook, an add-on); sent with the console's own security headers. */
export interface EditorResponse {
  status: number;
  type: string;
  body: string | Buffer;
  headers?: Record<string, string>;
}

/**
 * A request under a loaded add-on's mount, as the console hands it to the add-on host (addon-api 1.17.0: the host turns it
 * into the add-on's `AddonRequest`). `owner` = the console's own sign-in; false only on a mount whose manifest has `signIn`.
 */
export interface AddonMountRequest {
  method: string;
  pathname: string;
  query: URLSearchParams;
  body?: string;
  owner: boolean;
  /** The raw request headers (the host drops cookie and authorization). */
  headers: Readonly<Record<string, string | string[] | undefined>>;
  /** The parsed Cookie header (the host keeps the add-on's own, by this site's naming). */
  cookies: Record<string, string>;
  /** Cookie naming: the loopback port the browser asked for (absent by the phone name), and https. */
  site: { port?: number; https: boolean; door?: true };
  client: { address?: string; https: boolean; host?: string };
  key?: { secret: string; via: "api" | "mcp" };
}

/**
 * A mount's server as the console asks it: the largest body a write may send (asked before a byte is read), and the request;
 * undefined = the console's 404 (401 signed out). `cookies` = Set-Cookie lines core made.
 */
export interface ConsoleMount {
  bodyMax(req: Omit<AddonMountRequest, "body">): number;
  serve(req: AddonMountRequest): Promise<(EditorResponse & { cookies?: string[] }) | undefined>;
}

/**
 * The mounts the console routes (addon-host-core H2): the loaded add-ons' (the editor among them once installed;
 * editor-addon-move part 5b-ii). One path for all: signed-out requests and API keys by
 * the mount's `signIn`, writes by the console's POST checks.
 */
export interface ConsoleMounts {
  /** Whether a loaded add-on's mount holds this path, and its own sign-in (addon-api 1.17.0): `signIn` present = signed-out
   * requests reach it; `signIn.keys` = the full path prefix where an API key is handed over. */
  holds(pathname: string): { signIn?: { keys?: string } } | undefined;
  /** The mounts of the loaded add-ons with their own sign-in: what the builders' door opens (its Check probes the first). */
  signInMounts?(): string[];
  /** The largest body a write to this path may send (the add-on's `bodyMax`, capped). */
  bodyMax(req: Omit<AddonMountRequest, "body">): number;
  /** A request under a mount; undefined = the console's 404 (401 signed out). `cookies` = Set-Cookie lines core made. */
  serve(req: AddonMountRequest): Promise<(EditorResponse & { cookies?: string[] }) | undefined>;
}

/** What the console asks of the add-on host (addon-host-core H2): the Add-ons page's routes, and its mounts. */
export interface ConsoleAddonsHook extends ConsoleMounts {
  api(method: string, pathname: string, body?: string): Promise<{ status: number; body: unknown }>;
}

/** The switch for all add-ons (`addons/addonsSwitch.ts`), there whether or not the add-on host runs. */
export interface ConsoleAddonsSwitch {
  view(): { on: boolean; restartDue: boolean; canRestart: boolean };
  /** Answers its own POST routes; undefined = not one of them. */
  api(pathname: string, body: string): Promise<{ status: number; body: unknown } | undefined>;
}

export interface ConsoleOptions {
  port: number;
  token: string;
  runner: ConsoleRunner;
  /**
   * The page (SYS-platform-beta/console-react-port): `html` is the built index.html (packages/admin-console/dist) and
   * `files` its hashed script and style files by path ("/assets/index-1a2b.js"), served as-is. The Banner card's glyph
   * renderer is one of those files (SYS-platform-beta/banner-allow-list-one-module).
   */
  assets: ConsoleAssets;
  /** Shown in the page header: which engine the console drives. */
  targetLabel: string;
  /** The sign-in cookie's secret. Kept on disk by `admin/console.ts` so a restart keeps the owner signed in; random when absent. */
  sessionSecret?: string;
  /** The tester issues list (SYS-platform-beta/admin-console-issues-list, `platform/githubIssues.ts`); absent = not configured. */
  issues?: () => Promise<IssuesResult>;
  /** Game › Avatar gear (SYS-platform-beta/avatar-gear-review, `admin/gearReview.ts`); absent = the page says so. */
  gear?: GearReview;
  /** Game › Game options, World card (SYS-platform-beta/editor-world-card-console, `admin/worldCard.ts`): read on each request; absent = not set up. */
  world?: () => WorldCard | { configured: false };
  /** The sysop guide (SYS-platform-beta/sysop-guide): `deploy/guide/`, read on each request; absent = /guide is 404. */
  guideDir?: string;
  /** SYS-platform-beta/console-pwa-push (`platform/consolePush.ts`): the phone install files, pairing, and pushes. */
  push?: ConsolePush;
  /** SYS-platform-beta/console-settings (`platform/consoleSettings.ts`): Server › Settings; absent = not configured. */
  settings?: ConsoleSettings;
  /**
   * SYS-platform-beta/addon-host-core H2 (`addons/consoleAddons.ts`, `addons/loader.ts`): the Add-ons page's routes
   * (`/api/addons*`, signed in; a POST after the console's POST checks) and the loaded add-ons' mounts: a signed-in request
   * under a mount, any method (a write after the same POST checks), goes to `serve`. Absent = no add-on host (404s).
   */
  addons?: ConsoleAddonsHook;
  /** Add-ons are on but the host could not start: why, in plain words, for the Add-ons page (`addons` is absent then). */
  addonsProblem?: string;
  /** SYS-platform-beta/addons-off-switch-in-console; absent = no settings file to save it in. */
  addonsSwitch?: ConsoleAddonsSwitch;
  /**
   * The mounts to route in place of the add-ons' (tests: one add-on's mount alone); absent = `addons`. A path no mount
   * holds is the console's own (404 when unknown).
   */
  mounts?: ConsoleMounts;
  /** SYS-platform-beta/console-live-view: hands the caller the live stream's hub (to publish update progress). */
  onLive?: (live: ConsoleLive) => void;
  /** SYS-platform-beta/update-command (`deploy/update.mjs`): the Updates card; absent = not a release install. */
  updates?: ConsoleUpdates;
  /** SYS-platform-beta/console-backup-restore (`deploy/restore.mjs`): Restore on the Backup list; absent = not an installed game. */
  restores?: ConsoleRestores;
  /** SYS-platform-beta/console-make-world-live (`deploy/world-live.mjs`): the Worlds card's Make live; absent = not an installed game. */
  worlds?: ConsoleWorlds;
  /**
   * SYS-platform-beta/console-logs-findable: the host's own log files, shown on the Logs card beside the game server's.
   * Both sit in the console's state folder (`consoleStateDir`), where the installers point the services' output.
   */
  logFiles?: { watchdog: string; console: string };
  /** SYS-platform-beta/console-time-zone: this computer's own zone (the console's default); absent = read from the host. */
  hostZone?: string;
  /** editor-remote-builders T8: the builders' door's per-address limit (tests pass their own clock); default DOOR_LIMIT. */
  doorLimiter?: { take(address: string | undefined): boolean };
  /** editor-sandbox-play S2: the play area under a `signIn` mount (`<mount>/play/`): its files, its socket, its page's tickets. */
  play?: PlayHub;
}

/**
 * SYS-platform-beta/console-time-zone: the zone every console time shows in (`zone`), the one saved in the game's
 * settings (`saved`, "" = none) and this computer's own (`server`, the default). `unknown`: the game's settings could
 * not be read yet, so `zone` is this computer's for now.
 */
export interface ZoneView { zone: string; saved: string; server: string; unknown?: true }

/** A backup's file name as the Backup list shows it (platform/backups.ts NAME and the before-restore copy). */
export const RESTORE_NAME = /^players-\d{8}T\d{6}Z(?:\.db(?:\.age)?|-before-restore\.db)$/;

/** editor-restore-content-pairing: which world a restore keeps (restore.mjs `--world`); absent = keep. */
export const RESTORE_WORLDS = ["keep", "backup"] as const;
export type RestoreWorld = (typeof RESTORE_WORLDS)[number];

/** Restore on the Backup list, host side. `admin/console.ts` runs deploy/restore.mjs; tests inject a fake. */
export interface ConsoleRestores {
  /** The last (or running) restore's steps. */
  view(): Promise<unknown>;
  /**
   * Start the restore in its own process; `minutes` = the players' warning before the game closes. `key` = the backup key
   * for an encrypted backup (backup-identity-off-engine): handed to the job in memory, never stored. `world`
   * (editor-restore-content-pairing): keep the live world (content.db) or take the one the backup was made with.
   */
  apply(name: string, minutes: number, key: string | undefined, world: RestoreWorld): Promise<{ ok: boolean; message: string }>;
}

/** A world's folder name under worlds/ (content/worlds.ts WORLD_ID); the make-live route takes only these. */
export const WORLD_ID_ARG = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;

/** The Worlds card, host side (console-make-world-live). `admin/console.ts` lists the worlds and runs deploy/world-live.mjs. */
export interface ConsoleWorlds {
  /** { configured: true, worlds, run }: every world on the server (live first) and the last (or running) make-live's steps. */
  view(): Promise<unknown>;
  /**
   * Start making world `id` live in its own process; `minutes` = the players' warning before the game closes; `characters` =
   * what the Worlds card's confirm said (the world's `characters` in view()): the job refuses if the world now says the other.
   */
  makeLive(id: string, minutes: number, characters: "keep" | "fresh"): Promise<{ ok: boolean; message: string }>;
}

/** The Updates card's host side. `admin/console.ts` runs deploy/update.mjs; tests inject a fake. */
/** How going back undoes the last update (deploy/update.mjs `rollbackInfo`). */
export const ROLLBACK_MODES = ["code", "restore", "world"] as const;
export type RollbackMode = (typeof ROLLBACK_MODES)[number];

export interface ConsoleUpdates {
  /** The last check and the last (or running) update's steps. */
  view(): Promise<unknown>;
  /** Look for a newer release now (fetches tags when the install has a remote). */
  check(): Promise<unknown>;
  /** Start the update in its own process; `minutes` = the players' warning before an engine release stops the game. */
  apply(tag: string, minutes: number): Promise<{ ok: boolean; message: string }>;
  /**
   * SYS-platform-beta/update-rollback-button: go back to the release before the last update. `expect` = the case the confirm
   * showed ("code": players keep their progress; "restore": play since the update is lost; "world": players keep their
   * progress, world edits since the update are lost, SYS-platform-beta/editor-content-undo-schema); the job refuses if it changed.
   */
  rollback(minutes: number, expect: RollbackMode): Promise<{ ok: boolean; message: string }>;
}

/** The host side of Server › Settings. `admin/console.ts` wires it to the files and docker; tests inject a fake. */
export interface ConsoleSettings {
  paths: SettingsPaths;
  /** The target container's env as it was started (`docker inspect` Config.Env); null = no such container. */
  running(target: ApplyTarget): Promise<Record<string, string> | null>;
  /** Try a group's outside service with these values (saved, with any unsaved change over them). `to`: Email's test address. */
  test(group: SettingsGroupId, values: Record<string, string>, to?: string): Promise<{ ok: boolean; message: string; save?: Record<string, string> }>;
  /**
   * Restart the target so it reads the files: the engine after `minutes` of shutdown warnings (Stop's choice), the tunnel
   * at once, the console a moment after it answers (its own process restarts it; the page reloads).
   */
  apply(target: ApplyTarget, minutes: number): Promise<CliResult>;
  /**
   * SYS-platform-beta/console-mode-switch (`platform/gameMode.ts`): the installer's mode functions and the restart a switch
   * needs (the web proxy for its port, the game server for its address, the tunnel up or away). Absent = no switch.
   */
  mode?: { installer: InstallerModeParts; restart(to: GameModeName): Promise<CliResult> };
}
