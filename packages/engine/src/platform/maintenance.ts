/**
 * SYS-platform-beta/maintenance-mode (owner s390, mmud/docs/ideas/platform-audit.md "Pre-VPS additions"): the console's
 * "Close the game" switch. While it is on, every character in the game is saved and logged off the way a timed restart
 * leaves them (no hang-up penalty), entering the game is refused, the account pages keep working, and the sign-in page and
 * character list show "The game is down for maintenance." plus the sysop's text. Accounts the sysop lists may still enter
 * (the engine has no sysop account of its own, D-016). Host operation, not game content (ADR-0021): no ADR.
 *
 * The state lives in `server_settings`, so it survives a restart and the CLI can set it with the engine down; a running engine
 * applies a change when the `maintenance` admin verb arrives (admin/cli.ts queues it).
 */
import type { SettingsStore } from "../data/db/stores/settings.js";

export const MAINTENANCE_ON_KEY = "maintenance.on";
export const MAINTENANCE_TEXT_KEY = "maintenance.text";
export const MAINTENANCE_ALLOW_KEY = "maintenance.allow";
export const MAINTENANCE_SINCE_KEY = "maintenance.since";
/** SYS-platform-beta/maintenance-countdown: when a timed close is due (ISO); the switch goes on then. Null = none pending. */
export const MAINTENANCE_CLOSE_AT_KEY = "maintenance.closeAt";
/** The longest countdown the console offers, in minutes (a day). */
// cap: input longest timed close, one day
export const MAX_CLOSE_MINUTES = 24 * 60;
/** Seconds left at which the countdown warns again, as the timed restart does (net/server.ts RESTART_WARN_AT). */
export const CLOSE_WARN_AT = [600, 300, 60] as const;
/** Seconds left at which offline runs walk out and quit, so none is cut off at the close (ADR-0027 decision 4). */
export const CLOSE_OFFLINE_END_AT = 60;
// cap: input maintenance message length
export const MAX_MAINTENANCE_TEXT = 200;
/** How many accounts may be let in: a short list of the sysop's own. */
// cap: input maintenance allow-list size
export const MAX_MAINTENANCE_ALLOW = 20;

import { MAINTENANCE_HEAD } from "@lazarus/protocol/maintenance";
export { MAINTENANCE_HEAD };

export interface MaintenanceState {
  on: boolean;
  /** The sysop's free text; "" = none. */
  text: string;
  /** Account names (lower case) that may still enter. */
  allow: string[];
  /** When it was switched on (ISO), or null. */
  since: string | null;
  /** When a timed close is due (ISO), or null. Only while the game is open. */
  closeAt: string | null;
}

/** One line, control bytes out, spaces collapsed; null = longer than `MAX_MAINTENANCE_TEXT`. */
export function cleanMaintenanceText(raw: string): string | null {
  // eslint-disable-next-line no-control-regex
  const t = raw.replace(/[\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim();
  return [...t].length > MAX_MAINTENANCE_TEXT ? null : t;
}

/** Names split on commas or spaces, lower case, no repeats; null = more than `MAX_MAINTENANCE_ALLOW`. */
export function parseAllowList(raw: string): string[] | null {
  const names = [...new Set(raw.split(/[\s,]+/).map((n) => n.trim().toLowerCase()).filter(Boolean))];
  return names.length > MAX_MAINTENANCE_ALLOW ? null : names;
}

export function maintenanceState(db: { settings: Pick<SettingsStore, "serverSettings"> }): MaintenanceState {
  const s = db.settings.serverSettings();
  return {
    on: s[MAINTENANCE_ON_KEY] === "1",
    text: s[MAINTENANCE_TEXT_KEY] ?? "",
    allow: s[MAINTENANCE_ALLOW_KEY] ? s[MAINTENANCE_ALLOW_KEY].split(",").filter(Boolean) : [],
    since: s[MAINTENANCE_SINCE_KEY] ?? null,
    closeAt: s[MAINTENANCE_CLOSE_AT_KEY] ?? null,
  };
}

/** The account may enter: the game is open, or the sysop listed it. */
export function maySignInDuringMaintenance(st: MaintenanceState, accountName: string | null | undefined): boolean {
  return !st.on || (!!accountName && st.allow.includes(accountName.toLowerCase()));
}

/** The line players read: the head, then the sysop's text. */
export function maintenanceLine(st: Pick<MaintenanceState, "text">): string {
  return st.text ? `${MAINTENANCE_HEAD} ${st.text}` : MAINTENANCE_HEAD;
}

/** What a character in the game reads as it is logged off. */
export function maintenanceLogoffLine(st: Pick<MaintenanceState, "text">): string {
  return `*** ${maintenanceLine(st)} Your character is saved. ***`;
}

/** What a listed account reads in the game while it is closed (on entry, and when the switch goes on). */
export const MAINTENANCE_STAY_LINE = "*** The game is closed for maintenance. Your account may stay in. ***";
export const MAINTENANCE_OPEN_LINE = "*** The game is open again. ***";

/** The countdown's warning: at once, then at 10, 5 and 1 minute left, and to a player entering during it. */
export function closingNotice(seconds: number, text: string): string {
  const min = Math.ceil(seconds / 60);
  const left = seconds >= 60 ? `${min} minute${min === 1 ? "" : "s"}` : `${seconds} second${seconds === 1 ? "" : "s"}`;
  return `*** The game closes for maintenance in ${left}.${text ? ` ${text}` : ""} ***`;
}
export const CLOSE_CANCELLED_LINE = "*** The scheduled maintenance close has been cancelled. ***";
/** Why an offline run ended at the countdown's last minute (its card's reason). */
export const CLOSE_OFFLINE_END = "The game was about to close for maintenance.";
