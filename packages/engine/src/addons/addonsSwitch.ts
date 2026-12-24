/**
 * SYS-platform-beta/addons-off-switch-in-console: the Add-ons page's own switch for all add-ons. It saves ADDONS_ENABLED in
 * the settings file the console starts from (watchdog.env): off writes "0", on takes the line out (on is the default,
 * consoleStart.ts `addonsEnabled`). The console reads it once at its start, so a change waits for a console restart. The
 * switch answers whether or not the add-on host runs: with add-ons off it is the way back on.
 *
 *   GET  /api/addons          `switch`: {on (saved), restartDue (saved is not what this console started with), canRestart}
 *   POST /api/addons/enabled  {on}
 *   POST /api/addons/restart  with no host running (off, or it could not start); with one, the host's own route answers
 */
import fs from "node:fs";
import type { ConsoleAddonsSwitch } from "../platform/adminConsole.js";
import { parseEnv, updateEnvFile } from "../platform/envFile.js";
import { addonsEnabled } from "./consoleStart.js";

export interface AddonsSwitchOptions {
  /** The settings file the console starts from. */
  file: string;
  /** Whether this console started with add-ons on. */
  running: boolean;
  /** Restart the console (absent: it cannot restart itself here). */
  restart?: () => Promise<{ ok: boolean; message: string }>;
  log?: (line: Record<string, unknown>) => void;
}

export function addonsSwitch(o: AddonsSwitchOptions): ConsoleAddonsSwitch {
  const log = o.log ?? ((line) => console.log(JSON.stringify(line)));
  const refused = (error: string) => ({ status: 400, body: { error } });
  const saved = () => addonsEnabled(parseEnv(fs.readFileSync(o.file, "utf8")));
  return {
    view() {
      let on = o.running;
      try {
        on = saved();
      } catch {
        /* unreadable: as this console started (a change is refused below with the reason) */
      }
      return { on, restartDue: on !== o.running, canRestart: !!o.restart };
    },
    async api(pathname, body) {
      if (pathname === "/api/addons/restart") {
        if (!o.restart) return refused("This console cannot restart itself here. Run lazarusmud-admin restart on the server.");
        const r = await o.restart();
        return r.ok ? { status: 200, body: { message: r.message } } : refused(r.message);
      }
      if (pathname !== "/api/addons/enabled") return undefined;
      let on: unknown;
      try {
        on = (JSON.parse(body || "{}") as { on?: unknown } | null)?.on;
      } catch {
        /* refused below */
      }
      if (typeof on !== "boolean") return refused("bad body");
      try {
        fs.accessSync(o.file, fs.constants.R_OK); // never start a new settings file that holds only this line
        updateEnvFile(o.file, { ADDONS_ENABLED: on ? null : "0" });
      } catch (e) {
        return refused(`The setting could not be saved (${(e as NodeJS.ErrnoException).code ?? (e as Error).message}).`);
      }
      log({ event: "addons_switched", on });
      const now = on === o.running;
      return {
        status: 200,
        body: { message: on ? `Add-ons are on.${now ? "" : " They start when the console restarts."}` : `Add-ons are off.${now ? "" : " They stop when the console restarts."}`, restart: !now },
      };
    },
  };
}
