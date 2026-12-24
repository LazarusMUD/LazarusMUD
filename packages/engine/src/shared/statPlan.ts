/**
 * The class stat plan: how a character's points are spent on `train stats`, one rule for the runner (automation nav/stats.ts,
 * the loop's auto-train), the bots, and the editor's real-build sandbox character (content/realBuild.ts). Each goal in order is
 * raised as far as its mark and the points left allow; a goal left short ends the plan, so a later goal never takes points an
 * earlier one is saving for. A stat with no goal stays. Here in shared/ (imports nothing) so the browser client runs the
 * engine's own copy (SYS-platform-beta/automation-stat-plan-from-engine).
 */

export type PlanStatKey = "str" | "int" | "wil" | "agi" | "hea" | "chr";
export const PLAN_STAT_KEYS: readonly PlanStatKey[] = ["str", "int", "wil", "agi", "hea", "chr"];

/**
 * Raise `stat` to `target` (0 = as far as the race allows). The list's order is the priority: earlier ones are paid for first.
 * A stat may come back later in the list with a higher mark (a bot's rotation, ADR-0031 `bots-stat-goals`).
 */
export interface PlanStatGoal {
  stat: PlanStatKey;
  target: number;
  /** In place of `target`: this many points above the race's base (a bot's rotation steps). */
  above?: number;
  /**
   * Strength only, in place of `target`: the carry floor, the least Strength whose capacity carries the kit (what is carried,
   * coins left out) within `CARRY_FLOOR_SHARE`; then at least this many more points, on to the next damage step past the
   * floor when that step is at most `CARRY_STEP_REACH` past it (owner s516; else just these points). The term
   * `(STR - 50) / 10`, truncated toward zero, is added to a weapon's top damage, backstabs included (
   * `move_player_to_fighter`; the steps fall at 31, 41, 60, 70 ...). Skipped when the carried weight isn't known.
   */
  carry?: number;
}

/** The stat editor's view the plan reads: the points banked and each stat's current value, racial base and cap. */
export interface PlanEditor {
  cpLeft: number;
  stats: Record<PlanStatKey, { current: number; base: number; max: number }>;
}

/** What the carry floor reads: the kit's weight (carried, less the coins) and the capacity scale (ability 96; 1 without). */
export interface PlanCarry {
  kitWeight: number;
  scale: number;
}

/**
 * The carry floor's share of capacity: the bots' kit share (engine platform/bots/kit.ts `BOT_KIT_MAX_WEIGHT_SHARE`). The
 * bot banks coins at 30%, so a loaded bot stays under 33%, where its dodge and sneak drop (owner s515: carry floor first).
 */
// cap: owner s515
export const CARRY_FLOOR_SHARE = 0.25;

/**
 * The furthest past the carry floor a carry goal goes to reach the next damage step (owner s516,
 * bots-stealth-str-extra-owner-check): from a floor of 42 the step is at 60, so the goal stays at floor + `carry`.
 */
// cap: owner s516
export const CARRY_STEP_REACH = 10;

/**
 * CP to raise a stat from `base` to `target`: 1 per point for the first ten above the racial base, 2 for the next ten, and so
 * on (DLL `_STAT_AMOUNT_USED`). The same as player/leveling.ts `cpCostForStat`; statPlan.test.ts holds them equal.
 */
export function statCpCost(base: number, target: number): number {
  let cost = 0;
  for (let above = target - base, tier = 1; above > 0; above -= 10, tier++) cost += Math.min(10, above) * tier;
  return cost;
}

/**
 * Carry capacity at Strength `str`: 48 a point, 36 more a point over 100, as an unsigned word (DLL `_CALCULATE_SECONDARY_STATS`).
 * The same as player/formulas.ts `maxEncumbrance`; statPlan.test.ts holds them equal over every word.
 */
export function carryCapacity(str: number): number {
  return (str * 48 + (str > 100 ? (str - 100) * 36 : 0)) & 0xffff;
}

/** Strength's weapon damage term, `(STR - 50) / 10` truncated toward zero (`move_player_to_fighter`). */
const strDamage = (str: number): number => Math.trunc((str - 50) / 10);

/** A goal's mark for this editor, or null to skip it (a carry goal with no weight known). */
function goalLimit(goal: PlanStatGoal, s: PlanEditor["stats"][PlanStatKey], carry?: PlanCarry): number | null {
  if (goal.carry !== undefined) {
    if (goal.stat !== "str" || !carry) return null;
    let floor = s.current;
    while (floor < s.max && carry.kitWeight > Math.trunc(carryCapacity(floor) * carry.scale) * CARRY_FLOOR_SHARE) floor++;
    let t = floor + goal.carry;
    if (goal.carry > 0) {
      let step = t;
      while (step < s.max && strDamage(step) <= strDamage(floor)) step++;
      if (step - floor <= CARRY_STEP_REACH) t = step;
    }
    return Math.min(t, s.max);
  }
  if (goal.above !== undefined) return Math.min(s.base + goal.above, s.max);
  return Math.min(goal.target > 0 ? goal.target : s.max, s.max);
}

/** The stats the plan trains to, and the points it spends. */
export function planStatSpend(editor: PlanEditor, goals: readonly PlanStatGoal[], carry?: PlanCarry): { stats: Record<PlanStatKey, number>; spent: number } {
  const stats = Object.fromEntries(PLAN_STAT_KEYS.map((k) => [k, editor.stats[k].current])) as Record<PlanStatKey, number>;
  let spent = 0;
  for (const goal of goals) {
    const s = editor.stats[goal.stat];
    if (!s) continue;
    const limit = goalLimit(goal, s, carry);
    if (limit === null) continue;
    const paid = statCpCost(s.base, stats[goal.stat]);
    let to = stats[goal.stat];
    while (to < limit && spent + statCpCost(s.base, to + 1) - paid <= editor.cpLeft) to++;
    spent += statCpCost(s.base, to) - paid;
    stats[goal.stat] = to;
    // Short of its target (the next point costs more than is left): the rest stays banked for it, the next goal gets nothing
    // (SYS-platform-beta/nav-auto-train-checks: each stat is paid up to its target before the next gets any).
    if (to < limit) break;
  }
  return { stats, spent };
}
