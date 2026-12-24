import { ljnsame } from "../commands/items.js";
import type { Player } from "../types/player.js";
import type { MonsterInstance } from "../types/world.js";
import type { WorldState } from "../world/state.js";
import { givenName } from "./names.js";
import { dllLine } from "../originals/text.js";

/**
 * `_IS_INSIDE_AUTOCOMBAT`: the player's own entry in the autocombat table, i.e. the player is fighting
 * something. A monster that is only swinging at the player (or locked on them) does not count: `_ATTACK_MONSTER_USER`
 * never engages the victim's autocombat. REST, MEDITATE, SEARCH, PICKLOCK, the ENERGY-tick cap and the hang-up branch
 * read this (re-analyst census 2026-10-16; live lockchase: `rest` and `search` while a locked rat swung at the player,
 * no autocombat, both went through with no *Combat Off*).
 */
export function insideAutocombat(player: Player): boolean {
  return player.combatTarget !== null || player.autocombatMonster != null || player.autocombatPlayer != null;
}

/**
 * The break every command that ends a fight runs: `_IS_INSIDE_AUTOCOMBAT` -> `_DISPLAY_AUTOCOMBAT_BROKEN(usr, 0)` (*Combat Off*,
 * then `_PRF_PROMPT` + `_TELL_USER`: the prompt mid-command, no room line at mode 0), then `_KILL_AUTOCOMBAT(usr, 1)`
 * (the targets cleared, energy clamped to its max; the autocombat record survives). Bare ATTACK (F-162) and `_CMD_CAST` (
 * and its target arms). Driven: cast-cmd.json (`castGates.drivenTrace.test.ts` compares the prompt).
 */
export function breakAutocombat(player: Player, send: (text: string) => void, prompt?: () => void): void {
  if (insideAutocombat(player)) {
    send(`\x1b[0;33m${dllLine("1188:484")}`);
    prompt?.();
  }
  killAutocombat(player);
}

/** `_KILL_AUTOCOMBAT(usr, 1)`: the targets cleared, energy clamped to its max. */
export function killAutocombat(player: Player): void {
  player.combatTarget = null;
  player.autocombatMonster = null;
  player.autocombatPlayer = null;
  if (player.energy > player.maxEnergy) player.energy = player.maxEnergy;
}

/**
 * `match_combat_target`: `name` against the autocombat target only, a player target first (its first name
 * `ljnsame`); with a player target the monster one is never tried. Null = no match (`*type` 0). Callers test
 * `_IS_INSIDE_AUTOCOMBAT` first.
 */
export function matchCombatTarget(
  player: Player,
  name: string,
  world: Pick<WorldState, "getPlayer" | "getMonster">,
): { player: Player } | { monster: MonsterInstance } | null {
  if (player.autocombatPlayer != null) {
    const q = world.getPlayer(player.autocombatPlayer);
    return q && ljnsame(name, givenName(q)) ? { player: q } : null;
  }
  const id = player.combatTarget ?? player.autocombatMonster;
  const m = id != null ? world.getMonster(id) : undefined;
  return m && ljnsame(name, m.name) ? { monster: m } : null;
}

/**
 * `combatTarget` / `combatRecord.monster` of a no-target spell record (`_ENGAGE_AUTOCOMBAT(usr, -1, -1, 1, spell)`): no monster
 * and no player. The tick re-casts it through `_CAST_NO_TARGET` (`_DO_AUTOCOMBAT_FOR_USER`). SYS-spells/autocombat-cast-no-target.
 */
export const NO_TARGET_RECORD = -1;
