import { allPages, type Bar, type Bars, type BarSlot } from "./bars.js";

/**
 * SYS-platform-beta/v15-phone-thumb-bar (owner s699 AB5 A): on a phone under Lazarus the action row carries the player's bars,
 * in thumb reach, one bar at a time; only the player switches bars (AB4 A). Bars are set up in Settings' Action Bars place
 * (AB7); the phone row only presses. Original keeps today's actions row.
 */

/** The phone grid gives the row two action rows: exits and the Bar key above, the bar's keys below (owner pick B, s722). */
export const THUMB_ROWS = 2;

/**
 * The bars the phone can show: every bar with at least one filled slot on any page (v15-bar-sets-pages), below-the-line bars
 * first, then the short bar.
 */
export function thumbBars(bars: Bars): Bar[] {
  const filled = (b: Bar) => allPages(b).some((pg) => pg.some((s) => s !== null));
  return [...bars.bars.filter((b) => b.place === "below"), ...bars.bars.filter((b) => b.place !== "below")].filter(filled);
}

/** A bar's filled slots with their place in the bar (empty slots take no room on a phone). */
export function thumbSlots(bar: Bar): { index: number; slot: BarSlot }[] {
  return bar.slots.flatMap((slot, index) => (slot ? [{ index, slot }] : []));
}

/** The bar shown after a press of the switch key: the next one, round to the first. */
export const nextThumbBar = (shown: number, count: number): number => (count === 0 ? 0 : (shown + 1) % count);

/** The switch key's words: the bar shown now. */
export const thumbBarName = (bars: Bars, bar: Bar): string => `Bar ${bars.bars.indexOf(bar) + 1}`;
