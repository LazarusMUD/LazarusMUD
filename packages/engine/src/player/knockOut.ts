import type { Player } from "../types/player.js";

/**
 * `knock_out_user` state: the pending move is cancelled, dragging stops (the 0x6e2 & 2 bit
 * and the +0x6e6 slot both), and resting and meditating end. The line is the caller's to send.
 */
export function knockOutUser(p: Player): void {
  p.pendingMove = null;
  p.dragging = null;
  p.dragBitOnly = false;
  p.resting = false;
  p.meditating = false;
}

/**
 * The "he just went down" test every `knock_out_user` caller makes (`plr->hp <= 0 && wasup`
 * `hp <= 0 && hp + amount > 0`,..): HP was above 0 before the blow and is 0 or below now. `_CHECK_KILL_USER` has already had its
 * turn (a victim at or under the death threshold is dead, not down). True = the state was cleared; the line is the caller's.
 */
export function knockOutIfDowned(p: Player, wasUp: boolean, deathThreshold: number): boolean {
  if (!wasUp || p.hp > 0 || p.hp <= deathThreshold) return false;
  knockOutUser(p);
  return true;
}
