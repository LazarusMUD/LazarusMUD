import { coinName, type Denomination } from "@lazarus/automation/model/currency";
import { classIdOf, isClass } from "@lazarus/automation/nav/classId";
import type { NavCatalog } from "@lazarus/automation/nav/catalog";
import { trainCost, type TrainerRoom } from "@lazarus/automation/nav/destinations";

/**
 * SYS-platform-beta/lazarus-training-panel (owner s863, study `mmud/docs/ideas/lazarus-training-panel-s905.md` option A): what the
 * Shop tab's Training page shows in a training hall, as plain data. Level, Exp, coins and CP are figures the game already
 * printed. Two things are told ahead of the game (ADR-0021, sixth amendment, and nothing past it): the price of the next level,
 * by Travel's `trainCost` (the engine's `player/leveling.ts` `trainingCost`), and one line when this hall does not train the
 * character's class or level (the hall's class and level range, the data Travel's trainer list reads).
 */
export const TRAIN_LINE = "train";
export const TRAIN_STATS_LINE = "train stats";
export const NOT_YOUR_CLASS = "Does not train your class";
export const NOT_YOUR_LEVEL = "Does not train your level";

/** The training hall in this room, or null: outside a hall the Shop tab is unchanged. */
export function hallAt(trainers: readonly TrainerRoom[] | undefined, roomId: string | null): TrainerRoom | null {
  return (roomId && trainers?.find((t) => t.room === roomId)) || null;
}

/** A copper price in whole coins by the world's coin names, largest first; the world's fifth currency is never used. */
export function priceWords(copper: number): string {
  const kinds: [Denomination, number][] = [["platinum", 10_000], ["gold", 100], ["silver", 10], ["copper", 1]];
  const parts: string[] = [];
  let left = Math.max(0, Math.floor(copper));
  for (const [key, worth] of kinds) {
    const n = Math.floor(left / worth);
    left -= n * worth;
    if (n > 0) parts.push(`${n} ${coinName(n, key) || key}`);
  }
  return parts.length ? parts.join(", ") : `0 ${coinName(0, "copper") || "copper"}`;
}

export interface TrainingPage {
  level: number;
  /** The level `train` buys. */
  next: number;
  /** What `train` charges here, in copper and in words; null when the hall does not take the character (nothing is charged). */
  copper: number | null;
  price: string | null;
  /** The one line said ahead when the hall will not train this character: class first, then level. */
  refusal: string | null;
}

/** The page for a character standing in `hall`. The class check runs before the level check, as the game's own do. */
export function trainingPage(hall: TrainerRoom, who: { className: string; level: number }, classes?: NavCatalog["classes"]): TrainingPage {
  const next = who.level + 1;
  const classOk = !hall.forClass || isClass({ className: who.className, classId: classIdOf(classes, who.className) }, hall.forClassId, hall.forClass);
  const refusal = !classOk ? NOT_YOUR_CLASS : next < hall.min || next > hall.max ? NOT_YOUR_LEVEL : null;
  const copper = refusal ? null : trainCost(who.level, hall.markup);
  return { level: who.level, next, copper, price: copper === null ? null : priceWords(copper), refusal };
}

/** The question the Train button asks before it sends (as Shop's Buy asks, owner s862). */
export const trainQuestion = (page: Pick<TrainingPage, "next" | "price">): string =>
  `Train to level ${page.next}${page.price ? ` for ${page.price}` : ""}?`;
