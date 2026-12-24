import { useMemo } from "react";
import { casterDefaults, type CasterDefaults } from "@lazarus/automation/automation/casterDefaults";
import type { GameState } from "@lazarus/automation/model/stream/game-state";

/** The pool the character casts from; null before one is seen. */
export const poolOf = (state: Pick<GameState, "maxMa" | "poolLabel">): "mana" | "kai" | null =>
  state.maxMa !== null && state.maxMa > 0 ? (state.poolLabel === "KAI" ? "kai" : "mana") : null;

/**
 * SYS-platform-beta/nav-caster-safe-defaults: this character's `casterDefaults`, the same object until their content changes. Every
 * `self` push renews `state.spells`, and a new object here would reconfigure a run each time.
 */
export function useCasterDefaults(state: Pick<GameState, "spells" | "maxMa" | "poolLabel">): CasterDefaults | null {
  const pool = poolOf(state);
  const json = useMemo(() => JSON.stringify(casterDefaults(state.spells, pool)), [state.spells, pool]);
  return useMemo(() => JSON.parse(json) as CasterDefaults | null, [json]);
}
