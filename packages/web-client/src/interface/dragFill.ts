import { useEffect, useSyncExternalStore } from "react";
import { ITEM_VERBS } from "@lazarus/automation/model/actions/catalog";
import { setList, setSlot, type Bars, type BarSlot, type SlotAt } from "./bars.js";
import { autoLabel } from "./slotKinds.js";

/**
 * SYS-platform-beta/v15-bar-drag-to-fill (owner picks 3a B, 3b a, s758): a Spell Book row or a carried Pack item dragged onto a
 * key fills it, locked bar or not. Over a key: an outline and a faded copy of what would land. A drop on a filled key replaces
 * it and an Undo line shows under the bars until the next bar change or the screen it came from closes (no timer).
 * Moves between slots keep their own DRAG_TYPE; this is a new data type, so neither reads the other's drag.
 */
export const FILL_TYPE = "application/x-lazarus-fill";

/** Where a fill came from: its screen's id (closing that screen ends the Undo). */
export type FillSource = "spells" | "pack";
/** A screen whose rows fill keys (its id is its FillSource): on a phone it keeps the thumb bar under it to slide onto. */
export const isFillScreen = (id: string): id is FillSource => id === "spells" || id === "pack";

export const spellFill = (short: string): BarSlot => ({ kind: "spell", label: short, spell: short });
export const itemFill = (item: string): BarSlot => ({ kind: "item", label: "", verb: ITEM_VERBS[0].command, item });

/** The key a fill makes: its own filled-in label (a replace is a new key, not the old one's label or icon). */
export const filled = (pick: BarSlot, bars: Bars): BarSlot => ({ ...pick, label: autoLabel(pick, setList(bars)) || pick.label });

/** The bars after `pick` lands on `at` (lock kept), and the key it replaced (null on an empty slot). Null = it can't land. */
export function dropFill(bars: Bars, at: SlotAt, pick: BarSlot): { bars: Bars; replaced: BarSlot | null } | null {
  const bar = bars.bars.find((b) => b.id === at.bar);
  if (!bar || at.index < 0 || at.index >= bar.slots.length) return null;
  const before = bar.slots[at.index] ?? null;
  const next = setSlot({ ...bars, locked: false }, at, filled(pick, bars));
  if (next.bars === bars.bars) return null;
  return { bars: { ...next, locked: bars.locked }, replaced: before };
}

/** The Undo line's words: "Replaced Bless on Bar 1, key 3." */
export const replacedWords = (replaced: BarSlot, barName: string, index: number): string => `Replaced ${replaced.label} on ${barName}, key ${index + 1}.`;

// --- the drag in flight and the last replace, per character (owner) ---

interface Drag { slot: BarSlot; source: FillSource }
interface LastFill { owner: string; source: FillSource; before: Bars; after: Bars; words: string }

let drag: Drag | null = null;
let over: string | null = null;
let last: LastFill | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((f) => f());
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

export function startFill(slot: BarSlot, source: FillSource): void { drag = { slot, source }; over = null; notify(); }
export function endFill(): void { if (drag || over) { drag = null; over = null; notify(); } }
export function overFill(key: string | null): void { if (over !== key) { over = key; notify(); } }
export const fillInFlight = (): Drag | null => drag;
export const useFillDrag = (): Drag | null => useSyncExternalStore(subscribe, () => drag, () => null);
export const useFillOver = (): string | null => useSyncExternalStore(subscribe, () => over, () => null);

export function noteReplace(r: LastFill): void { last = r; notify(); }
/** Ends the Undo: any bar change (`owner`), or the source screen closing (`source`). */
export function clearReplace(owner: string, source?: FillSource): void {
  if (last && last.owner === owner && (!source || last.source === source)) { last = null; notify(); }
}
/** The Undo line for these bars, while they are still the bars the replace left. */
export const replaceFor = (owner: string, bars: Bars): LastFill | null => (last && last.owner === owner && sameBars(last.after, bars) ? last : null);
export const useReplace = (owner: string, bars: Bars): LastFill | null => useSyncExternalStore(subscribe, () => replaceFor(owner, bars), () => null);

const sameBars = (a: Bars, b: Bars): boolean => a === b || JSON.stringify(a.bars) === JSON.stringify(b.bars);

/** Each key element's drop (ActionBars.tsx registers them as it draws), for a touch drag that ends over it. */
export const fillTargets = new WeakMap<Element, () => void>();

// cap: the phone's hold before a drag starts, the same as a key's hold for its card (ActionBars PEEK_MS)
// cap: internal same hold as PEEK_MS in ActionBars
const HOLD_MS = 500;
// cap: a finger that moves this far before the hold ends is scrolling the list, not starting a drag
const SLOP_PX = 10;

const keyAt = (x: number, y: number): Element | null => document.elementFromPoint(x, y)?.closest("[data-fill]") ?? null;

/** The source's drag props: HTML5 drag on a desktop; on a phone, hold the row, then slide onto a key (pick: thumb bar). */
export function fillSource(slot: BarSlot, source: FillSource) {
  return {
    draggable: true,
    onDragStart(e: React.DragEvent) { e.dataTransfer.setData(FILL_TYPE, JSON.stringify(slot)); e.dataTransfer.effectAllowed = "copy"; startFill(slot, source); },
    onDragEnd() { endFill(); },
    onTouchStart(e: React.TouchEvent) {
      const t0 = e.touches[0];
      if (!t0 || e.touches.length > 1) return;
      const x0 = t0.clientX, y0 = t0.clientY;
      let armed = false;
      const timer = setTimeout(() => { armed = true; startFill(slot, source); }, HOLD_MS);
      const move = (ev: TouchEvent) => {
        const t = ev.touches[0];
        if (!t) return;
        if (!armed) { if (Math.hypot(t.clientX - x0, t.clientY - y0) > SLOP_PX) done(); return; }
        ev.preventDefault(); // the drag owns the finger now: no scroll
        overFill(keyAt(t.clientX, t.clientY)?.getAttribute("data-fill") ?? null);
      };
      const end = (ev: TouchEvent) => {
        const t = ev.changedTouches[0];
        const el = armed && t ? keyAt(t.clientX, t.clientY) : null;
        const land = el ? fillTargets.get(el) : undefined;
        if (armed) ev.preventDefault(); // no click on the row after a drag
        done();
        if (land) land();
        else endFill();
      };
      function done() {
        clearTimeout(timer);
        window.removeEventListener("touchmove", move);
        window.removeEventListener("touchend", end);
        window.removeEventListener("touchcancel", end);
      }
      window.addEventListener("touchmove", move, { passive: false });
      window.addEventListener("touchend", end, { passive: false });
      window.addEventListener("touchcancel", end);
    },
    onContextMenu(e: React.MouseEvent) { e.preventDefault(); },
  };
}

/** A source screen closing ends its Undo (pick 3b a: "until the source screen closes"). */
export function useEndsUndoOnClose(owner: string, source: FillSource): void {
  useEffect(() => () => clearReplace(owner, source), [owner, source]);
}
