/**
 * SYS-platform-beta/console-time-zone (owner s433, mmud/docs/ideas/platform-audit.md "time zone pick in the admin
 * console"): the one time zone every admin console time shows in, for every sysop. Saved in the server settings (kept in
 * backups, set from Server › Settings › General). Empty = not set: the console uses the server's own zone. The game's wall
 * clock reads in it too (SYS-platform-beta/server-zone-wall-clock, platform/serverZone.ts): the nightly cleanup time,
 * time-of-day monsters and restock dates, as the DLL read the BBS machine's local clock.
 */
import type { SettingsStore } from "../data/db/stores/settings.js";

export const CONSOLE_ZONE_KEY = "console.timeZone";

/** The zone names this host knows (IANA, canonical), plus UTC. */
export function zoneNames(): string[] {
  const list = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
  return list.includes("UTC") ? list : [...list, "UTC"];
}

/** A typed zone name as the host spells it ("america/new_york" -> "America/New_York"), or null when it is not one. */
export function cleanZone(raw: string): string | null {
  const t = raw.trim();
  if (!t || t.length > 64 || !/^[A-Za-z][A-Za-z0-9_+\-/]*$/.test(t)) return null;
  let name: string;
  try {
    name = new Intl.DateTimeFormat("en-US", { timeZone: t }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
  const names = zoneNames();
  if (names.includes(name)) return name;
  // An old name the host keeps as its own spelling ("Asia/Calcutta"): accept the name from the list that matches it.
  return names.find((n) => n.toLowerCase() === t.toLowerCase()) ?? null;
}

/** The saved zone, or "" when none is set. */
export function consoleZone(db: { settings: Pick<SettingsStore, "serverSettings"> }): string {
  return db.settings.serverSettings()[CONSOLE_ZONE_KEY] ?? "";
}

/** This computer's own zone (the console's default). */
export function hostZone(): string {
  try {
    return new Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}
