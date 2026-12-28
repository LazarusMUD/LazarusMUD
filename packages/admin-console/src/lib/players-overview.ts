// The Overview's tile facts as pure functions (ported from console.js paintOverview, paintHostTiles, renderWatchdog,
// paintTurnstileTile), so the page only lays them out.
import { fmtAge, fmtUptime, plural } from "./format";
import type { ContainerView } from "./types";
import type { IssuesReply } from "./players-reports";
import { isBool, isNum, isStr, opt, optNul, shape, type Guard } from "./reply";

export type TileTone = "ok" | "warn" | "bad" | undefined;

/** The `status` verb's `host` facts; an older game server sends none. */
export interface HostFacts {
  uptimeSec?: number;
  rssMb?: number;
  cpuPct?: number | null;
  lastCleanupAt?: string | null;
  cleanupAt?: string | null;
}

/** `backup status` (engine platform/backups.ts BackupHealth). */
export interface BackupHealth {
  configured: boolean;
  count?: number;
  newestAt?: string | null;
  oldestAt?: string | null;
  stale?: boolean;
  failure?: { at: string; error: string } | null;
  offhostStale?: boolean;
  /** null: never copied off this computer. */
  offhostAt?: string | null;
  [k: string]: unknown;
}
export const isBackupHealthTile: Guard<BackupHealth> = shape({
  configured: isBool, count: opt(isNum), newestAt: optNul(isStr), oldestAt: optNul(isStr), stale: opt(isBool),
  failure: optNul(shape({ at: isStr, error: isStr })), offhostStale: opt(isBool), offhostAt: optNul(isStr),
});

/** `turnstile`. */
export interface TurnstileState { setting: boolean; when: string; keysSet: boolean; on: boolean; failedOpen: number }
export const isTurnstileState: Guard<TurnstileState> = shape({ setting: isBool, when: isStr, keysSet: isBool, on: isBool, failedOpen: isNum });

export interface TileView { value: string; sub: string; tone?: TileTone; link?: string }

export function backupTile(h: BackupHealth | null): TileView {
  if (!h) return { value: "…", sub: "" };
  const bad = !h.configured || !!h.stale || !!h.failure;
  const value = !h.configured ? "Off" : h.newestAt ? `${fmtAge(h.newestAt)} ago` : "None";
  const sub = !h.configured ? "Automatic backups are off" : h.failure ? "The last backup failed" : !h.count ? "No backup yet"
    : h.stale ? "Late" : h.offhostStale ? (h.offhostAt === null ? "No off-site backup yet" : "Off-site backup is old") : `${plural(h.count, "backup")} kept`;
  return { value, sub, tone: bad ? "bad" : undefined };
}

export function turnstileTile(st: TurnstileState | null): TileView {
  if (!st) return { value: "…", sub: "" };
  return {
    value: st.on ? "On" : "Off",
    sub: !st.on ? (st.keysSet ? "Keys are set" : "Keys are not set")
      : st.failedOpen ? `${plural(st.failedOpen, "visitor")} let in without the check since the game server started` : "every visitor checked since the game server started",
    // s426 cold read: the count had no good/bad cue. Visitors let in unchecked mean Cloudflare could not be reached.
    tone: st.on ? (st.failedOpen ? "warn" : "ok") : undefined,
  };
}

export interface HostTiles { up: TileView; mem: TileView; cpu: TileView; cleanup: TileView }
/** The cleanup tile's small line. The game runs the cleanup 10 minutes after the Nightly cleanup time option (CLEANUP,
 *  sysopOptions.ts), so the tile names both times (s427 cold read: "next at 03:10" beside an option of 03:00). */
export function cleanupSub(at: string): string {
  const m = /^(\d\d):(\d\d)$/.exec(at);
  if (!m) return `next at ${at} server time`;
  const t = (Number(m[1]) * 60 + Number(m[2]) + 1440 - 10) % 1440;
  const opt = `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
  return `next at ${at} server time, 10 minutes after the Nightly Cleanup Time of ${opt}`;
}

export function hostTiles(h: HostFacts | undefined): HostTiles {
  const known = !!h && typeof h.uptimeSec === "number"; // an older game server sends no host facts
  const cpuPct = known ? h!.cpuPct : undefined;
  return {
    up: { value: known ? fmtUptime(h!.uptimeSec!) : "?", sub: "since the game server started" },
    mem: { value: known ? `${h!.rssMb} MB` : "?", sub: "used by the game server" },
    cpu: {
      value: !known ? "?" : cpuPct == null ? "…" : `${cpuPct}%`,
      sub: known && cpuPct == null ? "shows after the first minute" : "share of one core over the last minute",
      tone: known && cpuPct != null && cpuPct >= 80 ? "bad" : undefined,
    },
    cleanup: {
      value: !h ? "?" : h.lastCleanupAt ? `${fmtAge(h.lastCleanupAt)} ago` : "Not yet",
      sub: h?.cleanupAt ? cleanupSub(h.cleanupAt) : "",
    },
  };
}

/** No watchdog pass for this long = the tile says Not running (the guide gives the number too). */
// cap: engineering five missed passes, one a minute
export const WATCHDOG_STALE_MS = 5 * 60_000;

/** The Watchdog tile (SYS-platform-beta/watchdog-alert-reliability, audit gaps 32 and 34). `now` is injectable. */
export function watchdogTile(c: ContainerView | null, now: number = Date.now()): TileView {
  if (!c) return { value: "…", sub: "" };
  if (!c.available) return { value: "Not used", sub: "There is no watchdog on a local game server." };
  const wd = c.watchdog;
  if (!wd || !wd.lastPassAt) return { value: "Not set up", sub: "No watchdog has run on this computer yet.", tone: "warn" };
  if (now - Date.parse(wd.lastPassAt) > WATCHDOG_STALE_MS) {
    return { value: "Not running", sub: `Last ran ${fmtAge(wd.lastPassAt)} ago. Nothing is watching the game server.`, tone: "bad" };
  }
  if (c.maintenance) {
    const since = c.maintenanceSince ? ` for ${fmtAge(c.maintenanceSince)}` : "";
    if (c.maintenanceReason === "start") {
      return { value: "Resuming", sub: "You started the game server from here, and the watchdog takes over on its next pass.", tone: "warn" };
    }
    return { value: "Paused", sub: `Paused${since}. The watchdog sends no alerts and no uptime pings while it is paused. If you set up an uptime check, it emails you that the server is down: that is expected during a pause. Start the game server to resume.`, tone: "warn" };
  }
  if (wd.unsent) {
    return { value: "Alerts not sent", sub: `GitHub did not accept ${plural(wd.unsent, "alert")}: ${wd.unsentError ?? "no reason given"}. The watchdog tries again every 10 minutes.`, tone: "bad" };
  }
  const la = wd.lastAlert;
  const last = la ? `Last alert ${fmtAge(la.at)} ago: ${la.title}${la.error ? `. Error: ${la.error}` : ""}` : "No alerts yet";
  return { value: "Watching", sub: `Ran ${fmtAge(wd.lastPassAt)} ago. ${last}.`, link: la?.url };
}

/**
 * The Open alerts tile (SYS-platform-beta/console-github-one-repo, owner s416): watchdog alerts still open on GitHub, off the
 * tester list. The link opens the newest; with more than one it opens the repository's alert list.
 */
export function alertsTile(r: IssuesReply | null, failed: boolean): TileView {
  if (!r) return { value: failed ? "?" : "…", sub: failed ? "Could not ask the console." : "" };
  if (!r.configured) return { value: "Not set up", sub: "Set up GitHub to get alerts." };
  if (!r.ok) return { value: "?", sub: `GitHub did not answer: ${r.error ?? "no reason given"}.`, tone: "warn" };
  const open = r.alerts ?? [];
  if (!open.length) return { value: "0", sub: "No open alerts" };
  const link = open.length === 1 ? open[0]!.url : `https://github.com/${r.repo}/issues?q=is%3Aopen+label%3Aops-alert`;
  return { value: String(open.length), sub: `Newest: ${open[0]!.title}.`, tone: "bad", link };
}
