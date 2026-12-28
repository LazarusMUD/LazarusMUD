/**
 * SYS-platform-beta/admin-console-cross-platform: what the admin console needs from its host, per OS, as pure tables.
 * `console.ts` (the server) and `consoleCtl.ts` (open / start / stop) share the token lookup, so a sign-in link always
 * names the token the running console made. The service itself is installed per OS (deploy/guide/index.html#console-install):
 *   macOS   launchd job `com.lazarusmud.admin-console`  deploy/install-admin-console.sh
 *   Linux   systemd user unit `lazarusmud-admin-console` deploy/linux/install-admin-console.sh
 *   Windows scheduled task "LazarusMUD Admin Console"  deploy/windows/install-admin-console.ps1
 */
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

export const DEFAULT_PORT = 3600;
export const MAC_LABEL = "com.lazarusmud.admin-console";
export const LINUX_UNIT = "lazarusmud-admin-console";
export const WINDOWS_TASK = "LazarusMUD Admin Console";

type Env = Record<string, string | undefined>;

export function consolePort(env: Env): number {
  return Number(env.ADMIN_CONSOLE_PORT) || DEFAULT_PORT;
}

/** The folder of the watchdog state file, else ~/.lazarusmud: the console's token, session secret and log live here. */
export function consoleStateDir(env: Env, home = homedir()): string {
  return env.WATCHDOG_STATE ? dirname(resolve(env.WATCHDOG_STATE)) : join(home, ".lazarusmud");
}

/** The sign-in token: ADMIN_CONSOLE_TOKEN_FILE, else admin-console.token in the state folder. */
export function consoleTokenFile(env: Env, home = homedir()): string {
  return resolve(env.ADMIN_CONSOLE_TOKEN_FILE || join(consoleStateDir(env, home), "admin-console.token"));
}

export interface HostCommand {
  cmd: string;
  args: string[];
  /** A step whose failure is expected sometimes (launchd: bootstrap of a job already loaded). */
  mayFail?: boolean;
  /** A stop step that has to work, or the service comes back by itself (Windows: disabling the task). */
  stopNeeds?: boolean;
}

/** How to show a URL in the desktop's browser. Tokens are base64url, so no shell ever sees them (execFile, no shell). */
export function openerFor(platform: NodeJS.Platform, url: string): HostCommand {
  if (platform === "darwin") return { cmd: "open", args: [url] };
  if (platform === "win32") return { cmd: "rundll32.exe", args: ["url.dll,FileProtocolHandler", url] };
  return { cmd: "xdg-open", args: [url] };
}

/** A Linux box with no desktop session (a VPS over ssh): print the link instead of opening a browser. */
export function hasDesktop(platform: NodeJS.Platform, env: Env): boolean {
  if (platform !== "linux" && platform !== "freebsd" && platform !== "openbsd") return true;
  return Boolean(env.DISPLAY || env.WAYLAND_DISPLAY);
}

export type ServiceVerb = "start" | "stop" | "restart";

/**
 * The installed service's start / stop / restart, run in order. Windows: ending the task stops the hidden PowerShell
 * wrapper, then the listener on the port is stopped too (a child the wrapper started can outlive it). The task starts itself
 * again within a minute unless it is disabled (deploy/windows/keep-running.ps1), so a stop disables it and a start or restart
 * enables it. A restart does not disable it first: one cut off halfway would leave the console off.
 */
export function serviceCommands(platform: NodeJS.Platform, verb: ServiceVerb, opts: { uid?: number; home?: string; port?: number } = {}): HostCommand[] {
  const port = opts.port ?? DEFAULT_PORT;
  if (platform === "darwin") {
    const target = `gui/${opts.uid ?? 0}/${MAC_LABEL}`;
    const plist = join(opts.home ?? homedir(), "Library", "LaunchAgents", `${MAC_LABEL}.plist`);
    const load: HostCommand = { cmd: "launchctl", args: ["bootstrap", `gui/${opts.uid ?? 0}`, plist], mayFail: true };
    const stop: HostCommand = { cmd: "launchctl", args: ["bootout", target] };
    if (verb === "start") return [load, { cmd: "launchctl", args: ["kickstart", target] }];
    if (verb === "stop") return [stop];
    return [{ cmd: "launchctl", args: ["kickstart", "-k", target] }];
  }
  if (platform === "win32") {
    const run: HostCommand = { cmd: "schtasks.exe", args: ["/Run", "/TN", WINDOWS_TASK] };
    const end: HostCommand = { cmd: "schtasks.exe", args: ["/End", "/TN", WINDOWS_TASK], mayFail: true };
    const enable: HostCommand = { cmd: "schtasks.exe", args: ["/Change", "/TN", WINDOWS_TASK, "/ENABLE"], mayFail: true };
    const disable: HostCommand = { cmd: "schtasks.exe", args: ["/Change", "/TN", WINDOWS_TASK, "/DISABLE"], stopNeeds: true };
    const kill: HostCommand = {
      cmd: "powershell.exe",
      mayFail: true,
      args: ["-NoProfile", "-Command",
        `Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }`],
    };
    if (verb === "start") return [enable, run];
    if (verb === "stop") return [disable, end, kill];
    return [end, kill, enable, run];
  }
  return [{ cmd: "systemctl", args: ["--user", verb, LINUX_UNIT] }];
}

/** The console's answer to a bare GET: 401 (signed out) or 200 means it is up. */
export const consoleAnswers = (status: number | undefined) => status === 401 || status === 200;

/**
 * SYS-platform-beta/update-command: how the console starts `deploy/update.mjs apply` so it outlives the console's own
 * service (the update restarts the console at its end). Linux with systemd: a transient user unit (`systemd-run --user`),
 * outside the console unit's cgroup, which a `systemctl restart` would otherwise kill whole; its output is appended to the
 * log. Elsewhere (`detached`): a new session (Mac: outside the launchd job's process group) with stdio on the log file.
 */
export function updaterCommand(
  platform: NodeJS.Platform,
  o: { node: string; script: string; args: string[]; cwd: string; log: string; systemdRun: boolean; unit: string },
): HostCommand & { detached: boolean } {
  if (platform === "linux" && o.systemdRun) {
    return {
      cmd: "systemd-run",
      args: ["--user", "--collect", "--quiet", `--unit=${o.unit}`, `--working-directory=${o.cwd}`, "-E", "PATH", "-E", "HOME",
        "-p", `StandardOutput=append:${o.log}`, "-p", `StandardError=append:${o.log}`, o.node, o.script, ...o.args],
      detached: false,
    };
  }
  return { cmd: o.node, args: [o.script, ...o.args], detached: true };
}
