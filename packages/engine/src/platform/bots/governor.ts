/**
 * SYS-platform-beta/bots-governor (ADR-0031 d4, d9): a bot's level cap. An addition that was never in the game, so every
 * number here is a host choice (owner decisions in the ADR), not vanilla.
 *
 * The cap is 2 levels above the median level of the humans who played in the last 7 days. With no recent humans a bot
 * keeps the cap it has. A bot with no cap yet and no humans to measure gets its own level + 2: the same "two above"
 * margin, measured against itself, so a fresh bot on an empty server still grows a little before it holds.
 * The cap is never under BOT_CAP_FLOOR (owner s509, SYS-platform-beta/bots-cap-empty-server): on an empty server, or one
 * whose recent humans are all level 1 or 2, a bot still reaches the level that takes the Newhaven skiff.
 * A capped bot never trains past its cap (the runner's `trainCap`); at the cap it hunts gold on loops well below its
 * level (`atCapBand`). Shorter sessions and town travel at the cap wait on SYS-platform-beta/bots-schedule
 * (SYS-platform-beta/bots-cap-short-sessions, SYS-platform-beta/bots-cap-town-travel).
 */

/** Levels above the recent humans' median (ADR-0031 d4). */
// cap: internal bot governor tuning
export const BOT_CAP_OVER_MEDIAN = 2;
/** The window that counts a human as recent (ADR-0031 d4). */
// cap: internal bot governor tuning
export const BOT_CAP_WINDOW_DAYS = 7;
/**
 * The lowest cap a bot ever has (owner s509, SYS-platform-beta/bots-cap-empty-server): level 4 opens the Newhaven skiff
 * (the arena pocket shuts at 4), so with this floor bots on an empty server don't hold in the arena at 3 forever.
 */
// cap: owner s509 level 4 opens the Newhaven skiff (ADR-0031)
export const BOT_CAP_FLOOR = 4;
/** A bot at its cap plays a band centred this many levels under its own (ADR-0031 d9 "well below"; a host choice). */
// cap: internal bot governor tuning
export const BOT_AT_CAP_DROP = 5;

/** The median of `levels`; an even count takes the lower of the two middle values (a level is whole). Null when empty. */
export function medianLevel(levels: readonly number[]): number | null {
  if (levels.length === 0) return null;
  const sorted = [...levels].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)]!;
}

/**
 * The bot's cap now: the recent humans' median + 2; with none, the cap it has; with neither, its own level + 2. Never under
 * BOT_CAP_FLOOR (a stored cap from before the floor rises to it).
 */
export function botCap(humanLevels: readonly number[], stored: number | null, ownLevel: number): number {
  const median = medianLevel(humanLevels);
  const cap = median !== null ? median + BOT_CAP_OVER_MEDIAN : (stored ?? Math.max(1, ownLevel) + BOT_CAP_OVER_MEDIAN);
  return Math.max(BOT_CAP_FLOOR, cap);
}

/** The ISO time that starts the recent-humans window, from the clock's now (ms). */
export function capWindowStart(nowMs: number): string {
  return new Date(nowMs - BOT_CAP_WINDOW_DAYS * 86_400_000).toISOString();
}

/**
 * A capped bot's planner band: the planner's default band (two either side, `nav/generate.ts` `defaultBand`) around a
 * level BOT_AT_CAP_DROP under its own, from 1.
 */
export function atCapBand(level: number): { min: number; max: number } {
  const centre = Math.max(1, level - BOT_AT_CAP_DROP);
  return { min: Math.max(1, centre - 2), max: centre + 2 };
}

/**
 * Under this level a bot hunts no monster above its own level (SYS-platform-beta/bots-l1-deaths, s498): the planner's
 * default band (two over) killed 5 of 10 bare-handed level-1 bots in an hour (live pass s494).
 */
export const BOT_START_BAND_UNDER = 3;

/** A bot run's planned pick. `bot` (every pick of `botPicks`): the run goes round rooms whose own spell hurts this character. */
export type BotPick = { kind: "planned"; bot?: true; band?: { min: number; max: number }; pocket?: true; maxHit?: number; returnToPocket?: true };

/**
 * A bot plans no lap with a monster whose hardest blow (the monster data's top attack damage, as the loop maker reads it)
 * is over this share of its most HP (owner s514, `SYS-platform-beta/bots-class-aware-loops`): class-aware by itself, since
 * HP is the class's. A 31-HP level-2 priest (cap 12) skips the Newhaven cave bear (18); kobolds (9) and rats (10) stay.
 * The data is what vanilla players read in MMUD Explorer and what the loop maker already rates from (owner s514).
 */
export const BOT_HIT_SHARE = 0.4;

/**
 * Under this level a bot plays only the start pocket (the Newhaven arena, levels 1-3) and never falls back to a lap outside
 * it (owner s516, `SYS-platform-beta/bots-l1-stone-passage-deaths`: "No one should leave New Haven before level four").
 * Live pass s515: a level-1 Mage with no pocket lap fell back to Stone Passage, 88 steps out past Main Road and Darkwood
 * Forest, and died there; walk rooms are not rated against the blow cap, only lap rooms.
 */
export const BOT_POCKET_UNTIL = 4;

/**
 * The most bots under `BOT_POCKET_UNTIL` in the game at once (SYS-platform-beta/bots-arena-attack-stall): they share the few
 * monsters the start pocket makes. Measured in s874 with 1, 3, 5 and 10 new bots: together 50, 88, 104 and 120 exp a minute, so past
 * three each one more mostly takes from the others (mmud/docs/ideas/bots-livepass-s823.md).
 */
// cap: measured 3 bots earn most of what the Newhaven arena gives ten
export const NEW_BOT_LIMIT = 3;

/**
 * The limit for this world. A pocket with more hunting rooms than Newhaven's takes a bot for each room; a world with no
 * level-gated pocket (`startRooms` null) has no limit, as its new bots hunt anywhere. `NEW_BOT_LIMIT` until the map is known.
 */
export const newBotLimit = (startRooms: number | null | undefined): number => (startRooms === null ? Infinity : Math.max(NEW_BOT_LIMIT, startRooms ?? 0));

/**
 * A bot under `BOT_POCKET_UNTIL` that has gained no level for this long gives its place to one that waits, so a bot that can't
 * pass level 3 doesn't hold it for ever. It rests and queues again. With nobody waiting it plays on.
 */
// cap: measured the slowest new bot needs about 100 min a level at the 29 exp a minute three earn (s874); 3 hours leaves room for deaths
export const NEW_BOT_TURN_MS = 3 * 60 * 60_000;

/**
 * The start pocket's blow share (owner s516): a 26-HP level-1 Mage caps at 13, so the arena's acid slime (12) stays on its
 * lap; at 40% (10) no arena set was left. Outside the start pocket `BOT_HIT_SHARE` holds.
 */
export const BOT_POCKET_HIT_SHARE = 0.5;

/** The hardest blow a bot with this most HP plans round; undefined while its HP isn't known. */
export const botMaxHit = (maxHp: number, share = BOT_HIT_SHARE): number | undefined => (maxHp > 0 ? Math.floor(maxHp * share) : undefined);

/**
 * A bot run's planned pick: at or past the cap, the low band (`atCapBand`); under BOT_START_BAND_UNDER, levels 1 to its own;
 * otherwise the planner's default band. Every pick stays in the level-gated pocket the bot stands in while the gate lets
 * it in (`pocket`, web-client nav/planLoops.ts `inPocket`): a new character levels in the Newhaven arena, levels 1-3, and
 * takes the skiff at 4 (SYS-platform-beta/bots-newhaven-arena-first, owner s504).
 */
export function botPick(level: number, cap: number): BotPick {
  if (level >= cap) return { kind: "planned", band: atCapBand(level), pocket: true };
  if (level < BOT_START_BAND_UNDER) return { kind: "planned", band: { min: 1, max: Math.max(1, level) }, pocket: true };
  return { kind: "planned", pocket: true };
}

/**
 * The picks a bot run tries, in order: `botPick`, then the planner's default band anywhere (the pocket or the band may
 * hold no loop; the bot then plays its own band rather than not playing). Under `BOT_POCKET_UNTIL` only the pocket pick,
 * with the start pocket's blow share: no lap there, and the run stops (the bot leaves) rather than walk out (owner s516).
 */
export function botPicks(level: number, cap: number, maxHp = 0): BotPick[] {
  if (level < BOT_POCKET_UNTIL) {
    const maxHit = botMaxHit(maxHp, BOT_POCKET_HIT_SHARE);
    // Outside the pocket (a death can leave the bot at the Silvermere temple) the run first walks back in, round every
    // room hard at this blow cap, or refuses (SYS-platform-beta/bots-under-4-outside-pocket, owner 2026-11-21).
    return [{ ...botPick(level, cap), bot: true, returnToPocket: true, ...(maxHit !== undefined ? { maxHit } : {}) }];
  }
  // Both picks carry the blow cap: a pocket with no safe loop never falls back to a plan without it.
  const maxHit = botMaxHit(maxHp);
  const hit = maxHit !== undefined ? { maxHit } : {};
  return [{ ...botPick(level, cap), bot: true, ...hit }, { kind: "planned", bot: true, ...hit }];
}

/** The top monster level a bot with no weapon in hand hunts (SYS-platform-beta/bots-death-recovery). */
// cap: internal bot governor tuning: the levels a new character fights
export const BOT_UNARMED_BAND_MAX = 3;

/**
 * The picks of a bot with no weapon in hand (kit.ts `botUnarmed`), whatever its level: levels 1 to BOT_UNARMED_BAND_MAX
 * with its blow cap, and no other; the run sees to its kit on the way there. With no such loop in reach it waits and asks again; it never meets its own level's monsters
 * bare. Under BOT_POCKET_UNTIL the pocket pick stands: Newhaven's gear is free.
 */
export function botUnarmedPicks(level: number, cap: number, maxHp = 0): BotPick[] {
  if (level < BOT_POCKET_UNTIL) return botPicks(level, cap, maxHp);
  const maxHit = botMaxHit(maxHp);
  return [{ kind: "planned", bot: true, band: { min: 1, max: BOT_UNARMED_BAND_MAX }, ...(maxHit !== undefined ? { maxHit } : {}) }];
}

/**
 * SYS-platform-beta/bots-planner-errands: a bot's run settings, the runner's own errands (web-client nav/travel.ts) as a
 * player would set them. It banks its coins at 30% encumbrance (s504; was 25%) (under the 32% pickup limit, so it never walks past coins),
 * and trains as soon as a level is in, at the nearest trainer for its class (the planned loop's target carries the
 * trainers, fees and banks). Rest is the runner's HP marks in a room it last saw empty. Character points are spent by
 * the class's plan (`statGoals`, platform/bots/statGoals.ts; SYS-platform-beta/bots-stat-goals); selling is SYS-platform-beta/bots-sell-trip. The level cap
 * (SYS-platform-beta/bots-governor) rides on top per session as `trainCap` (`startBotSession`).
 */
// runBeforeHardestHit (owner s510, SYS-platform-beta/bots-l2-cave-bear-deaths): a bot also runs once one more of a hostile
// monster's hardest blows could put it down (web-client automation/combat.ts mustRun).
// heavyStart (SYS-platform-beta/bots-monster-round-damage-bound): it starts a fight only over 2 heavy rounds of the room and leaves
// at 1 (automation nav/heavyRound.ts `HEAVY_START`, `HEAVY_LEAVE`).
// settingsV (SYS-platform-beta/bots-arena-attack-stall, s874): the run reader takes a settings object without the current version
// for an old saved one and plays the defaults (automation profile.ts `SETTINGS_V`). Without it, from s621 to s874 no bot trained,
// banked, spent its points or kept its cap. governor.test.ts reads these settings through the runner's own reader.
export const BOT_RUN_SETTINGS: Readonly<Record<string, unknown>> = Object.freeze({ settingsV: 3, bankAt: 30, trainOnLevel: true, trainAfter: 1, runBeforeHardestHit: true, heavyStart: 2 });
