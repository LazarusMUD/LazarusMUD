/**
 * SYS-platform-beta/console-mode-switch (owner s857): Server › Settings › Domain & Tunnel switches the game between "just this
 * computer" and "the internet", the two answers to the installer's "Who will play?" (deploy/install.mjs step 5).
 *
 * The mode is CLIENT_ORIGIN in engine.env (install.mjs: "the mode follows the address in engine.env"): http://localhost:N is
 * just this computer, https://domain the internet. deploy/.env follows it (COMPOSE_FILE with compose.local.yaml and
 * LAZARUSMUD_LOCAL_PORT, the installer's `syncLocalDotenv`), and the watchdog's public check is `<origin>/healthz`. The plan
 * uses the installer's own functions, loaded from the deploy folder the console runs compose in, so a switch writes exactly
 * what a fresh install of that mode would, and a rerun of the installer (which leaves engine.env alone and re-derives
 * deploy/.env from it) keeps the switched mode.
 *
 * Nothing on the host changes but these three files and the containers: no firewall, Caddyfile, service job or sudo. The
 * console's own address is the same in both modes.
 */
import { pathToFileURL } from "node:url";
import path from "node:path";
import { parseEnv, updateEnvFile } from "./envFile.js";
import fs from "node:fs";
import { crossProblem, httpsOrigin, originOf, settingsValues, type SettingsFile, type SettingsPaths } from "./consoleSettings.js";

export type GameModeName = "local" | "internet";

/** The installer functions a switch needs (deploy/install.mjs exports them). */
export interface InstallerModeParts {
  localPort(origin: string): number | null;
  validateOrigin(s: string): string | null;
  syncLocalDotenv(text: string, port: number | null, opts: { win?: boolean; build?: boolean; desktop?: boolean }): string;
  checkPort(port: number): Promise<"free" | "ours" | "taken">;
}

/** deploy/install.mjs from the deploy folder the console runs compose in (importing it runs nothing: main() is guarded). */
export async function loadInstaller(composeDir: string): Promise<InstallerModeParts> {
  return (await import(pathToFileURL(path.join(composeDir, "install.mjs")).href)) as InstallerModeParts;
}

/** deploy/.env's record of the game domain while the game is on this computer, so the way back needs no retyping. */
export const REMEMBERED_DOMAIN = "LAZARUSMUD_INTERNET_ORIGIN";
/**
 * deploy/.env's record that a switch's restart has not finished (SYS-platform-beta/console-mode-switch-failed-restart-recovery):
 * set before the restart and cleared when it succeeds, so the card offers the retry after any failure, a closed page or a
 * console restart included. The web proxy is not an Apply target, so the restart bar cannot recover it.
 */
export const RESTART_OWED = "LAZARUSMUD_MODE_RESTART_OWED";
/** The installer's suggested port for "just this computer" (install.mjs step 5). */
export const DEFAULT_LOCAL_PORT = 8080;

/** What the Domain page shows of the mode. `domain`: the game domain (the remembered one while local), "" when none. */
export interface GameModeView {
  mode: GameModeName;
  /** The port while local. */
  port?: number;
  domain: string;
  tokenSaved: boolean;
  /** The last switch's restart did not finish: the card offers it again. */
  restartOwed?: true;
}

function readEnv(file: string): Record<string, string> {
  try { return parseEnv(fs.readFileSync(file, "utf8")); } catch { return {}; }
}

export function modeView(paths: SettingsPaths, installer: InstallerModeParts): GameModeView {
  const engine = readEnv(paths.engine);
  const origin = engine.CLIENT_ORIGIN ?? "";
  const port = origin ? installer.localPort(origin) : null;
  const dotenv = readEnv(paths.dotenv);
  const domain = port ? dotenv[REMEMBERED_DOMAIN] ?? "" : origin;
  return {
    mode: port ? "local" : "internet", ...(port ? { port } : {}), domain,
    tokenSaved: !!settingsValues(paths).TUNNEL_TOKEN,
    ...(dotenv[RESTART_OWED] ? { restartOwed: true as const } : {}),
  };
}

export type ModeRequest = { to: "local"; port?: unknown } | { to: "internet"; domain?: unknown };
export interface ModePlan {
  to: GameModeName;
  origin: string;
  writes: Record<SettingsFile, Record<string, string | null>>;
}

/** The deploy/.env keys that differ between two texts: set to the new value, or null when gone. */
function envDiff(before: string, after: string): Record<string, string | null> {
  const a = parseEnv(before), b = parseEnv(after), out: Record<string, string | null> = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (a[k] !== b[k]) out[k] = b[k] ?? null;
  return out;
}

/**
 * Check a switch and say what it writes, or refuse in plain words. The internet needs a domain (typed, else the remembered
 * one) and a saved tunnel token; this computer needs a free port (the installer's checkPort).
 */
export async function planModeSwitch(paths: SettingsPaths, req: ModeRequest, installer: InstallerModeParts): Promise<{ error: string } | ModePlan> {
  const view = modeView(paths, installer);
  const dotenvText = fs.existsSync(paths.dotenv) ? fs.readFileSync(paths.dotenv, "utf8") : "";
  // Keep the files this install already uses (built from a checkout, Docker Desktop, Windows' ";"), as a rerun would.
  const files = parseEnv(dotenvText).COMPOSE_FILE ?? "compose.yaml";
  const shape = { win: files.includes(";"), build: files.includes("compose.build.yaml"), desktop: files.includes("compose.desktop.yaml") };
  if (req.to === "local") {
    if (view.mode === "local") return { error: `The game is already only on this computer, at port ${view.port}.` };
    const port = req.port === undefined || req.port === "" ? DEFAULT_LOCAL_PORT : Number(req.port);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) return { error: "The port must be a number from 1024 to 65535." };
    const held = await installer.checkPort(port);
    if (held !== "free") return { error: `Port ${port} is in use by ${held === "ours" ? "this console" : "another program"}. Pick another port.` };
    const origin = `http://localhost:${port}`;
    const dotenv = envDiff(dotenvText, installer.syncLocalDotenv(dotenvText, port, shape));
    if (view.domain) dotenv[REMEMBERED_DOMAIN] = view.domain;
    return { to: "local", origin, writes: { engine: { CLIENT_ORIGIN: origin }, watchdog: { PUBLIC_HEALTH_URL: `${origin}/healthz` }, dotenv } };
  }
  if (view.mode === "internet") return { error: "The game is already on the internet." };
  const typed = typeof req.domain === "string" ? req.domain.trim() : "";
  const given = typed ? originOf(typed) : view.domain;
  if (!given) return { error: "Type the game domain first, like play.mygame.com." };
  const origin = httpsOrigin(given) && installer.validateOrigin(given);
  if (!origin) return { error: "Type the domain only, with no path, like play.mygame.com." };
  if (!view.tokenSaved) return { error: "Save the tunnel token first. Without it nobody can reach the game." };
  const cross = crossProblem({ ...settingsValues(paths), CLIENT_ORIGIN: origin }, ["CLIENT_ORIGIN"]);
  if (cross) return { error: cross };
  const dotenv = envDiff(dotenvText, installer.syncLocalDotenv(dotenvText, null, shape));
  dotenv[REMEMBERED_DOMAIN] = null;
  return { to: "internet", origin, writes: { engine: { CLIENT_ORIGIN: origin }, watchdog: { PUBLIC_HEALTH_URL: `${origin}/healthz` }, dotenv } };
}

/**
 * Write a plan. engine.env goes last: it is the mode's record, so a write cut short leaves the old mode in engine.env and a
 * rerun of the installer puts deploy/.env back in step with it.
 */
export function writeModePlan(paths: SettingsPaths, plan: ModePlan): void {
  for (const file of ["dotenv", "watchdog", "engine"] as const) {
    if (Object.keys(plan.writes[file]).length) updateEnvFile(paths[file], plan.writes[file]);
  }
}

/** Record that the mode's restart is owed, or that it finished. */
export function setRestartOwed(paths: SettingsPaths, owed: boolean): void {
  updateEnvFile(paths.dotenv, { [RESTART_OWED]: owed ? "1" : null });
}
