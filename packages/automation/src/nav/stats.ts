/**
 * Spending character points on a loop (`train stats`, owner ask 2026-10-27). The server opens the stat editor (web modal,
 * D-002) with the points banked (`cpLeft`) and each stat's current value, racial base and cap; the runner answers it with
 * the stats it wants. The server validates the same way for a human (`net/creation.ts` handleStatEditorSubmit).
 */
import { carryCapacity, type PlanCarry, type PlanEditor, type PlanStatGoal } from "@lazarus/engine/src/shared/statPlan.js";

export const STAT_KEYS = ["str", "int", "wil", "agi", "hea", "chr"] as const;
export type StatKey = (typeof STAT_KEYS)[number];

/**
 * The plan itself is the engine's (engine shared/statPlan.ts, SYS-platform-beta/automation-stat-plan-from-engine): the runner,
 * the bots and the editor's real-build character spend points by one rule. Goals, the carry floor and the costs are documented there.
 */
export {
  CARRY_FLOOR_SHARE, CARRY_STEP_REACH, carryCapacity, planStatSpend as planStats, statCpCost as cpCost,
} from "@lazarus/engine/src/shared/statPlan.js";
export type StatGoal = PlanStatGoal;
/** The part of the editor's message the plan reads. */
export type StatEditorView = PlanEditor;
/** What the carry floor reads: the kit's weight and the capacity scale (ability 96). */
export type StatPlanContext = PlanCarry;

/** The kit and capacity scale from the `self` and `purse` pushes: coins weigh a third each, per denomination, rounded down. */
export function statPlanContext(weight: { carried: number; max: number } | null, purse: Record<string, number> | null, str: number): StatPlanContext | undefined {
  if (!weight || weight.max <= 0 || str <= 0) return undefined;
  const coins = Object.values(purse ?? {}).reduce((n, c) => n + Math.trunc(c / 3), 0);
  return { kitWeight: Math.max(0, weight.carried - coins), scale: weight.max / carryCapacity(str) };
}
