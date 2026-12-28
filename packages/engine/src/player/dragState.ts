import type { Player } from "../types/player.js";

/** The DLL's dragging bit `0x6e2 & 2`: a partner in the slot (+0x6e6), or the bit a teleport left behind. */
export function dragBitSet(p: Player): boolean {
  return p.dragging != null || p.dragBitOnly === true;
}

/** A teleport's `+0x6e6 = -1`: the slot is cleared, the bit is not (live draglife). */
export function clearDragSlotOnly(p: Player): void {
  if (p.dragging != null) p.dragBitOnly = true;
  p.dragging = null;
}
