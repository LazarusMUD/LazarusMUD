import { needsCard } from "@lazarus/automation/nav/offlineCard";
import type { CharacterList } from "../hooks/useGameConnection.js";

/**
 * Re-entry after a reload (SYS-platform-beta/companions-reentry-party-lost). A reload hangs up every character in the tab;
 * the engine holds each for its reconnect grace (`RECONNECT`, 30 ticks by default) with its party, and a login inside the
 * grace re-attaches to it (`net/server.ts` takeOverHeld). Only the picked character came back, so the others ran out their
 * grace and the vanilla hang-up disbanded the party. The tab now notes its mounted characters as the page goes, and the
 * first pick after the reload enters the rest as alts at once.
 */
export const remountKey = (account: string) => `lazarusmud.companions.mounted.${account}`;

/** Only a reload this recent restores the others: past the grace they would come in as fresh entries the player didn't ask for. */
// cap: safety window to remount after a drop
export const REMOUNT_WINDOW_MS = 30_000;

interface Saved {
  slots: number[];
  at: number;
  /** The slot on screen, in the game, as the page went (SYS-platform-beta/client-reload-lands-in-list); absent = none. */
  playing?: number;
}

/**
 * Note the mounted slots, and the one being played on screen, as the page goes (pagehide). Tab-scoped storage: another tab
 * never picks them up, and a duplicated tab copies none (the note is only there between the page going and the next load).
 */
export function saveMounted(account: string | null, slots: readonly number[], now: number, storage: () => Storage = () => sessionStorage, playing?: number): void {
  if (!account) return;
  try {
    if (slots.length < 2 && playing === undefined) storage().removeItem(remountKey(account));
    else storage().setItem(remountKey(account), JSON.stringify({ slots: [...slots], at: now, ...(playing !== undefined ? { playing } : {}) } satisfies Saved));
  } catch {
    // storage blocked: a reload re-enters only the picked character
  }
}

/** The slots to enter as alts with `picked`: the others mounted at the reload, when `picked` was one of them. Read once. */
export function takeMounted(account: string | null, picked: number | undefined, now: number, storage: () => Storage = () => sessionStorage): number[] {
  if (!account) return [];
  try {
    const raw: unknown = JSON.parse(storage().getItem(remountKey(account)) ?? "null");
    storage().removeItem(remountKey(account));
    if (!raw || typeof raw !== "object") return [];
    const { slots, at } = raw as Partial<Saved>;
    if (!Array.isArray(slots) || typeof at !== "number" || now - at > REMOUNT_WINDOW_MS || now < at) return [];
    if (picked === undefined || !slots.includes(picked)) return [];
    return slots.filter((s): s is number => Number.isInteger(s) && s !== picked);
  } catch {
    return [];
  }
}

/** How the browser says this page was loaded (`PerformanceNavigationTiming.type`): "reload", "navigate", "back_forward". */
export function pageLoadType(): string | null {
  try {
    return (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type ?? null;
  } catch {
    return null;
  }
}

/** The character a reload goes straight back to, and when its page went. */
export interface Returning {
  slot: number;
  at: number;
}

/** Whether a reload's way back is still open: past the reconnect grace the character is logged off, so the player picks. */
export function returnOpen(at: number, now: number): boolean {
  return now >= at && now - at <= REMOUNT_WINDOW_MS;
}

/**
 * SYS-platform-beta/client-reload-lands-in-list (owner s833: straight back into the Realm): the character this page was playing
 * when it was reloaded, or null: any other way of loading the page (a duplicated tab, one the browser brings back, a link), a
 * tab that had left to the list, and a reload older than the grace all go to the character list. Reading changes nothing;
 * `dropPlaying` uses it up.
 */
export function reloadedPlaying(account: string | null, loadType: string | null, now: number, storage: () => Storage = () => sessionStorage): Returning | null {
  if (!account || loadType !== "reload") return null;
  try {
    const raw = JSON.parse(storage().getItem(remountKey(account)) ?? "null") as Partial<Saved> | null;
    if (!raw || typeof raw.playing !== "number" || !Number.isInteger(raw.playing) || typeof raw.at !== "number" || !returnOpen(raw.at, now)) return null;
    return { slot: raw.playing, at: raw.at };
  } catch {
    return null;
  }
}

/** The page has loaded: the slot that was played is used up, so one reload enters by itself once. The others' slots stay for the first pick. */
export function dropPlaying(account: string | null, storage: () => Storage = () => sessionStorage): void {
  if (!account) return;
  try {
    const raw = JSON.parse(storage().getItem(remountKey(account)) ?? "null") as Partial<Saved> | null;
    if (raw && Array.isArray(raw.slots) && typeof raw.at === "number") saveMounted(account, raw.slots, raw.at, storage);
  } catch {
    // unreadable: nothing to use up
  }
}

/**
 * Whether the character list, as it has just come, lets the reload enter `slot` with no word from the player: the same rules as
 * its Enter the Realm button. A notice to accept, a password to change, a deletion under way, an autopilot report to read or a
 * character gone all stay on the list.
 */
export function mayReturn(list: CharacterList, slot: number): boolean {
  if (list.privacyRequired !== undefined || list.mustChangePassword || list.deletingAt) return false;
  const c = list.characters.find((x) => x.slot === slot);
  return !!c?.name && !needsCard(c.offline);
}
