import type { Encumbrance, GameState } from "@lazarus/automation/model/stream/game-state";

/**
 * The Pack burden readout (SYS-platform-beta/client-burden-readout-coins). The engine's `self` push carries the carried
 * weight, coins included, and the most the player can carry (`net/selfView.ts`: the figures `i` prints), and is sent
 * whenever they change, so the bar tracks pickups, drops and coin grants without waiting for `i`. Percent and tier are
 * the `i` line's: trunc(carried*100/max) (`player/formulas.ts` encumbrancePercent) and None/Light/Medium/Heavy at
 * 17/34/67 (`commands/inventory.ts` encumbranceTier, F-049). Without a push (or max 0) the last `i` line stands.
 */
export function burdenOf(state: Pick<GameState, "weight" | "encumbrance">): Encumbrance | null {
  const w = state.weight;
  if (!w || w.max <= 0) return state.encumbrance;
  const percent = Math.trunc((w.carried * 100) / w.max);
  const label = percent >= 67 ? "Heavy" : percent >= 34 ? "Medium" : percent >= 17 ? "Light" : "None";
  return { current: w.carried, max: w.max, label, percent };
}
