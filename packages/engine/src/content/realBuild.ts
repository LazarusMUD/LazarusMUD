/**
 * A real build for a class (SYS-platform-beta/editor-sandbox-real-build-gear; ideas/editor-experience.md §17.1 step 2): what a
 * player of that race, class and level would have, read from the world being built, for the editor's New Character form to
 * fill. The same rules the live runner scenarios' characters are built by (harness/scenario/character.ts `buildOnto`): each
 * level trained (`applyTrainedLevel`), the class stat plan with every point it can spend (`botStatGoals` through
 * player/statPlan.ts), the level kit from the world's own shops (platform/bots/levelKit.ts `scenarioKit`: a weapon, a light
 * and the main armour slots, each usable by `_USER_CAN_USE`), and the class's spells up to the level. Host tooling: it adds
 * no game behaviour; the sandbox puts the build on by the game's own rules (content/preview.ts `applyCharacterSetup`).
 */
import type { GameData } from "../types/templates.js";
import type { BotStatKey } from "../platform/bots/statGoals.js";
import { botStatGoals } from "../platform/bots/statGoals.js";
import { createPlayer } from "../player/factory.js";
import { applyTrainedLevel } from "../commands/train.js";
import { calculateSecondaryStats } from "../player/stats.js";
import { updateKaiPowers } from "../player/kaiPowers.js";
import { CastingType } from "../types/common.js";
import { classSpells, levelKitWealth, scenarioKit } from "../platform/bots/levelKit.js";
import { PLAN_STAT_KEYS, planStatSpend } from "../player/statPlan.js";
import { mulberry32 } from "../util/rng.js";

export interface RealBuildAsk {
  raceId: number;
  classId: number;
  level: number;
}

/** The build: stats as trained (each stat's natural value), the gear to put on (in order), carried items, spells, coins. */
export interface RealBuild {
  raceId: number;
  classId: number;
  level: number;
  stats: Record<BotStatKey, number>;
  /** Character points the plan left unspent (a tier step can cost more than is left). */
  cpLeft: number;
  /** Item ids to wield or wear, in the order they go on (the weapon first). */
  worn: number[];
  /** Item ids carried, not worn (the kit's light). */
  items: number[];
  spells: number[];
  copper: number;
}

/** cap: input  the highest level the editor's test characters take (ops/testCharacters.ts LEVEL_MAX) */
export const REAL_BUILD_LEVEL_MAX = 9999;
/** cap: standing  the scenario purse (harness/soak/population.ts purseCopper): 200 copper a level */
const purseCopper = (level: number): number => 200 * level;

/** The real build, or why there is none (a race or class the world lacks, a level out of range). */
export function realBuild(gd: GameData, ask: RealBuildAsk): RealBuild | string {
  const race = gd.races.get(ask.raceId);
  const cls = gd.classes.get(ask.classId);
  if (!race) return `There is no races record ${ask.raceId}.`;
  if (!cls) return `There is no classes record ${ask.classId}.`;
  if (!Number.isSafeInteger(ask.level) || ask.level < 1 || ask.level > REAL_BUILD_LEVEL_MAX) return `A level is 1 to ${REAL_BUILD_LEVEL_MAX}.`;
  const p = createPlayer(gd, null, "Real Build", 0, race.id, cls.id, false, 0);
  for (const k of PLAN_STAT_KEYS) { p.naturalStats[k] = race.baseStats[k]; p.stats[k] = race.baseStats[k]; }
  p.statPointsRemaining = race.statPointPool;
  calculateSecondaryStats(p, race, cls, gd);
  // The HP rolls do not reach the build (the sandbox trains its own levels); a fixed seed keeps the answer the same each time.
  const rng = mulberry32(1);
  for (let lv = p.level + 1; lv <= ask.level; lv++) applyTrainedLevel(p, lv, race, cls, gd, rng);
  if (cls.castingType === CastingType.Kai) updateKaiPowers(p, gd);
  const wealth = levelKitWealth(ask.level);
  const draft = scenarioKit(p, gd, wealth);
  const editor = {
    cpLeft: p.statPointsRemaining,
    stats: Object.fromEntries(PLAN_STAT_KEYS.map((k) => [k, { current: p.naturalStats[k], base: race.baseStats[k], max: race.maxStats[k] }])) as Record<BotStatKey, { current: number; base: number; max: number }>,
  };
  const plan = planStatSpend(editor, botStatGoals(cls), { kitWeight: draft.reduce((a, k) => a + k.weight, 0), scale: 1 });
  for (const k of PLAN_STAT_KEYS) { p.naturalStats[k] = plan.stats[k]; p.stats[k] = plan.stats[k]; }
  p.statPointsRemaining -= plan.spent;
  calculateSecondaryStats(p, race, cls, gd);
  const kit = scenarioKit(p, gd, wealth);
  return {
    raceId: race.id, classId: cls.id, level: ask.level, stats: { ...plan.stats }, cpLeft: p.statPointsRemaining,
    worn: kit.filter((k) => k.verb === "wield" || k.verb === "wear").map((k) => k.item),
    items: kit.filter((k) => k.verb === "light" || k.verb === "carry").map((k) => k.item),
    spells: classSpells(gd, p).slice(0, p.spellbook.length).map((s) => s.id),
    copper: purseCopper(ask.level),
  };
}
