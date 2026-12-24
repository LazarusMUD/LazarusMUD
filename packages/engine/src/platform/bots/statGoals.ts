/**
 * SYS-platform-beta/bots-stat-goals (ADR-0031, owner s515): how a bot spends its character points after it trains, as the
 * runner's `statGoals` (web-client nav/stats.ts `planStats`). Worked out from the class record, not its name, so a world
 * with other classes still gets a plan. What each stat feeds is the s515 census (recovered source, cited in ADR-0031):
 *   Strength: carry (48 a point), weapon damage +1 top per 10 over 50 (backstabs too), attack value;
 *   Agility: swings a round, dodge, attack value, crits, stealth and every thief skill;
 *   Health: max HP and regen; Charm: prices, dodge, stealth, thief skills, the bard's casting;
 *   Intellect / Willpower: casting by casting type, magic resistance, mana regen; Intellect also the thief skills.
 *
 * The owner's shape (s515): Strength to the carry floor first (stealth classes 5 past it, to a damage step within 10; owner s516); then the class's
 * stats in turn, ten points over the race's base each round, up to the race's cap; Health second for the classes with
 * little HP (casters and stealth classes), after the weapon stats for the fighters.
 */
import type { ClassTemplate } from "../../types/templates.js";

export type BotStatKey = "str" | "int" | "wil" | "agi" | "hea" | "chr";

/** The runner's goal (web-client nav/stats.ts `StatGoal`), as JSON settings. */
export interface BotStatGoal {
  stat: BotStatKey;
  target: number;
  above?: number;
  carry?: number;
}

/** Class abilities: 103 Class Stealth; 37 Picklocks, 39 Thievery, 40 Find Traps (the thief skills). */
const STEALTH = 103;
const THIEF_SKILLS = new Set([37, 39, 40]);

/** Points a stealth class takes past the carry floor (rounded up to a damage step within 10 by the runner; owner s515, s516). */
export const BOT_STEALTH_EXTRA_STR = 5;
/** Points over the race's base each round raises a stat. */
export const BOT_STAT_STEP = 10;
/** Rounds of steps: enough to reach any race's cap from its base (the widest span in the shipped data is 90). */
const ROUNDS = 10;

/**
 * The casting stats by casting type, the heavier first: spellcasting's term (player/formulas.ts `recalcNamedWords`):
 * 1 (3 Int + Wil), 2 (3 Wil + Int), 3 (Int + Wil), 4 (3 Chr + Wil); 5 (kai) and 0 use none.
 */
function castStats(castingType: number): BotStatKey[] {
  switch (castingType) {
    case 1: case 3: return ["int", "wil"];
    case 2: return ["wil", "int"];
    case 4: return ["chr", "wil"];
    default: return [];
  }
}

/** The class's stats in priority order (each once). */
export function botStatOrder(cls: Pick<ClassTemplate, "castingType" | "spellMultiplier" | "combatMultiplier" | "abilities">): BotStatKey[] {
  const ids = new Set(cls.abilities.map((a) => a.id));
  const cast = castStats(cls.castingType);
  const thief = [...ids].some((id) => THIEF_SKILLS.has(id));
  const caster = cast.length > 0 && cls.spellMultiplier >= 2;
  let order: BotStatKey[];
  if (cls.castingType === 5) order = ["agi", "hea", "chr", "int", "str"];
  else if (thief) order = [caster ? cast[0] : "agi", "hea", "agi", "int", "chr", ...cast];
  else if (caster) order = [cast[0], "hea", ...cast.slice(1)];
  else order = ["str", "agi", ...cast.slice(0, 1), "hea", ...cast.slice(1)];
  // The classes that fight well (combat 5 and up) also want the weapon stats.
  if (cls.combatMultiplier >= 5) order.push("str", "agi");
  return [...new Set(order)];
}

/** The goals for a bot of this class: the carry floor, then the rotation, then each stat to its cap. */
export function botStatGoals(cls: Pick<ClassTemplate, "castingType" | "spellMultiplier" | "combatMultiplier" | "abilities">): BotStatGoal[] {
  const stealth = cls.abilities.some((a) => a.id === STEALTH);
  const order = botStatOrder(cls);
  const goals: BotStatGoal[] = [{ stat: "str", target: 0, carry: stealth ? BOT_STEALTH_EXTRA_STR : 0 }];
  for (let r = 1; r <= ROUNDS; r++) for (const stat of order) goals.push({ stat, target: 0, above: r * BOT_STAT_STEP });
  for (const stat of order) goals.push({ stat, target: 0 });
  return goals;
}
