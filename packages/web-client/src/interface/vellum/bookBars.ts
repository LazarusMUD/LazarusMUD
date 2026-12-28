import { DEFAULT_BARS, retireShortBar, type Bars } from "../bars.js";
import { withStarter } from "./vellum.js";
import type { Capability } from "@lazarus/automation/model/actions/catalog";

/**
 * SYS-platform-beta/vellum-retire-15 slice 1: the one pass that makes a character's saved 1.5.x bars into the book's bars. The
 * bars, their pages, Bar Sets and share codes are already the book's own data (the book draws Lazarus's `useBars`), so nothing
 * else moves; keybinds stay with the 1.0 interface (the bars were made from them once, v15-bars-move-over). Two steps, in order:
 * 1. The short bar beside the command line retires (owner s781 pick 3 A): its keys move once to Bar 2 (`retireShortBar`).
 * 2. The starter keys (owner s765/s767) fill Bar 1 when it is empty, once per character (`withStarter`); `started` records it in
 *    the bars, which sync with the server, so another device or a later visit never seeds a Bar 1 the player emptied.
 *
 * One way and idempotent: `bookBars(bookBars(b).bars)` is null. Null also when the bars were never saved (DEFAULT_BARS: the
 * move-over has not run yet) or nothing needs to change. `seededBefore` is the old per-device marker (`starterKey`, local storage),
 * read once so a character seeded before slice 1 is not seeded again.
 */
export interface BookBars {
  bars: Bars;
  /** Names of the short bar's keys that moved to Bar 2 (for the one-time note). */
  moved: string[];
  /** Keys that found no room and wait under Unplaced Keys. */
  unplaced: number;
}

export function bookBars(saved: Bars, seededBefore = false, caps: readonly Capability[] | null = []): BookBars | null {
  if (saved === DEFAULT_BARS) return null;
  const retired = retireShortBar(saved);
  let bars = retired?.bars ?? saved;
  // the starter keys wait for the character's capabilities (owner s816: stealth keys only with stealth), so they're seeded once, right
  if (!bars.started && (seededBefore || caps !== null)) bars = { ...((seededBefore ? null : withStarter(bars, caps ?? [])) ?? bars), started: true };
  if (!retired && bars === saved) return null;
  return { bars, moved: retired?.moved ?? [], unplaced: retired?.unplaced ?? 0 };
}
