import type { MonsterTemplate } from "../types/templates.js";
import type { Player } from "../types/player.js";

// F-126 / F-070 — idle aggro and target re-selection are one routine, run on the ENERGY tick
// (its only callers are `_BACKGROUND_ENERGY`): the monster pass in combat/autocombat.ts, its choice
// in combat/targetSelect.ts. This module keeps the gates they share. The per-player counter +0x6de/0x6e0
// (`Player.idleAggroCount`) is zeroed every MEDIUM tick (world/playerTicks.ts) and shared with the
// departure parting shot (combat/departureFreeAttack.ts) and `_CAN_SNEAK`.

// Monster alignments excluded from DEFAULT-branch idle aggro (passive/companion/special).
// The numeric alignment→name mapping is otherwise unknown (F-126 residual, not guessed).
export const AGGRO_ALIGN_SKIP: ReadonlySet<number> = new Set([0, 3, 4]);

// Ability id 0x39 (57) — the hide/sneak DETECTION ability consulted by
// only for stealthed players. (Display-name is ambiguous: the 1168 name table shows an
// off-by-one collision "See Hidden" (idx 56, 0 carriers) vs
// (idx 57, 181 carriers); the numeric arg passed to `_MONSTER_HAS_ABILITY` is 0x39 and
// 181 templates carry ability-id 57 — the functional gate is what's Confirmed. F-126.)
export const SEE_HIDDEN_ABILITY_ID = 0x39;

export function monsterCanPerceive(template: MonsterTemplate, player: Player): boolean {
  if (!player.hidden && !player.sneaking) return true;
  return template.abilities.some((a) => a.id === SEE_HIDDEN_ABILITY_ID);
}
