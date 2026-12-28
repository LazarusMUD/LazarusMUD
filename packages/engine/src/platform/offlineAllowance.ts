/**
 * Offline play's allowance (SYS-platform-beta/offline-play; owner decisions 2026-10-25 and s286, mmud/docs/ideas/server-side-play.md).
 * A platform addition, never in the game: it decides how long the server may play a character for an absent player, never
 * what the character can do. An account earns OFFEARN minutes per hour it has at least one character online (however many,
 * ADR-0024), banked up to OFFBANK minutes; an offline run spends one second per second per character. OFFPLAY no = no
 * offline play and no earning; OFFUNLIM yes = no limit, so nothing is earned or spent.
 */
import type { SysopOptions } from "../data/sysopOptions.js";

type AllowanceOptions = Pick<SysopOptions, "OFFPLAY" | "OFFUNLIM" | "OFFEARN" | "OFFBANK">;

/** The bank's ceiling in seconds. */
export const offlineCapSec = (o: AllowanceOptions): number => o.OFFBANK * 60;

/** Seconds banked for one online minute (OFFEARN minutes per 60 online = OFFEARN seconds per online minute); 0 when nothing is earned. */
export function offlineEarnPerMinuteSec(o: AllowanceOptions): number {
  return o.OFFPLAY && !o.OFFUNLIM ? o.OFFEARN : 0;
}

export type OfflineStatus =
  | { allowed: false }
  | { allowed: true; unlimited: true }
  | { allowed: true; unlimited: false; bankSec: number; capSec: number };

/** What an account may do now: no offline play, unlimited, or a bank to spend (allowed even at 0; the runner stops at once). */
export function offlineStatus(bankSec: number, o: AllowanceOptions): OfflineStatus {
  if (!o.OFFPLAY) return { allowed: false };
  if (o.OFFUNLIM) return { allowed: true, unlimited: true };
  const capSec = offlineCapSec(o);
  return { allowed: true, unlimited: false, bankSec: Math.min(Math.max(0, bankSec), capSec), capSec };
}
