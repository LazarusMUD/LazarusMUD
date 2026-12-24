/**
 * SYS-platform-beta/nav-planner-class-window (owner s541: "potentially fine ... may end up being a little aggressive. We can
 * tune down if needed"): the levels of monster a character takes on, around its own level. One table for the client's
 * Suggested loops (nav/overlay.ts `suggestedLoops`) and the soak's seeded bots (engine harness/soak/population.ts, which loads
 * this file from the working tree).
 *
 * The floor is `WINDOW_BELOW` under the character's level for every class. The ceiling follows the class's survivability,
 * from its classes.json record: Combat rating (`combatMultiplier`, 3-7) plus HP per level (`hpPerLevel`, 3-6), 6-13 in the
 * shipped data, set linearly from `WINDOW_OVER_RANGE.least` at the least (Mage, Priest: 6) to `.most` at the most
 * (Witchunter: 13) and rounded. Armour is left out: `armourType` is the heaviest armour the class may wear, not what the
 * character has on. To tune it down, lower `WINDOW_OVER_RANGE`.
 *
 * The full casters (the top magery in classes.json, `spellMultiplier` 3: Mage, Priest and Druid) take both ends
 * `CASTER_LOWER` levels lower (`SYS-platform-beta/nav-caster-lower-window`, owner s878: "should be targeting lower loops than
 * default"; 2 beat 0 and 4 in deaths, then experience an hour). The easiest loops (`EASIEST_LOOP`) stay in at any level, or a new
 * character's list would be empty.
 */
export const WINDOW_BELOW = 4;
export const WINDOW_OVER_RANGE = { least: -1, most: 2 } as const;

export const CASTER_LOWER = 2;
const FULL_MAGERY = 3;
const EASIEST_LOOP = 2;

export interface ClassSurvival { combatMultiplier: number; hpPerLevel: number }

/** The ceiling over the character's own level for a class, from the classes' own spread of survivability. */
export function classWindowOver(cls: ClassSurvival, classes: Iterable<ClassSurvival>): number {
  const s = (c: ClassSurvival) => c.combatMultiplier + c.hpPerLevel;
  const all = [...classes].map(s);
  const lo = Math.min(...all), hi = Math.max(...all);
  if (!(hi > lo)) return WINDOW_OVER_RANGE.most;
  const { least, most } = WINDOW_OVER_RANGE;
  return Math.round(least + ((most - least) * (s(cls) - lo)) / (hi - lo)) || 0;
}

/**
 * Each class's ceiling by world class id (the catalogue's `classWindows`), from classes.json records: by id, not name, so a class
 * the world renames keeps its window (SYS-platform-beta/client-class-gates-by-id).
 */
export function classWindows(classes: readonly (ClassSurvival & { id: number })[]): Record<string, number> {
  const ok = classes.filter((c) => Number.isInteger(c.id) && Number.isFinite(c.combatMultiplier) && Number.isFinite(c.hpPerLevel));
  return Object.fromEntries(ok.map((c) => [String(c.id), classWindowOver(c, ok)]));
}

/** The ceiling for a class id; an unknown class (or no class data) gets the old fixed +2. */
export function windowOverFor(windows: Readonly<Record<string, number>> | undefined, classId: number | undefined): number {
  return (classId === undefined ? undefined : windows?.[String(classId)]) ?? WINDOW_OVER_RANGE.most;
}

/** How many levels lower each full caster hunts, by world class id (the catalogue's `classLower`); every other class is left out. */
export function classLower(classes: readonly { id: number; spellMultiplier?: number }[]): Record<string, number> {
  return Object.fromEntries(classes.filter((c) => Number.isInteger(c.id) && (c.spellMultiplier ?? 0) >= FULL_MAGERY).map((c) => [String(c.id), CASTER_LOWER]));
}

/**
 * The loop levels a character hunts, as levels over and below its own: the class's ceiling and `WINDOW_BELOW`, both moved down by
 * `lower`. For the Suggested loops and the bots' areas; a key trip's droppers keep the class's ceiling (`Traveller.fightOver`).
 */
export function huntWindow(over: number, lower: number, level: number): { over: number; below: number } {
  if (!lower) return { over, below: WINDOW_BELOW };
  return { over: Math.max(over - lower, Math.min(level, EASIEST_LOOP) - level), below: WINDOW_BELOW + lower };
}
