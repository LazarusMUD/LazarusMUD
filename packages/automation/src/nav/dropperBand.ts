/**
 * SYS-platform-beta/nav-loop-requirement-steps part 2 (owner s571 "only when the droppers suit the level"; rule main s783, inside
 * owner s677 and s769): which monsters a key trip fights for a key.
 *
 * - A dropper fits when its level (`monsterLevel`, the loops' own generic band: monster levels, no per-build model) is at most the
 *   character's level plus its class's small hidden ceiling (`Traveller.fightOver`, nav/classWindow.ts). A lower one fits too: a
 *   key from an easy monster is no risk.
 * - For each item, fighting offers that fit are kept and those that don't are dropped. When none fits, the key is never given up
 *   (owner s769 "find all keys"): the nearest level's offers stay, marked `above`, and the plan warns before Go (no numbers, s677).
 * - The player's own rules win: avoid / ignore / leave never make an offer (`lairOffers`), and a monster ruled attack carries no
 *   level, so it always fits.
 * Offers with no fight (a floor, a phrase alone, a shop) pass as they are; a fight with no known level counts as fitting.
 */
import type { SpawnTable } from "./catalog.js";
import { monsterLevel } from "./generate.js";
import type { KeyOffer } from "./keyDetour.js";
import type { Traveller } from "./route.js";
import { WINDOW_OVER_RANGE } from "./classWindow.js";

/** Each monster's level by lower-cased name (the lowest when several records share it); null-levelled ones are left out. */
export function dropperLevels(table: SpawnTable): ReadonlyMap<string, number> {
  const out = new Map<string, number>();
  table.monsters.forEach((m, i) => {
    const lv = monsterLevel(table, i);
    if (lv === null) return;
    const k = m.name.toLowerCase();
    const had = out.get(k);
    if (had === undefined || lv < had) out.set(k, lv);
  });
  return out;
}

/** A fight offer's level: its dropper's, or for a summoned one the higher of it and the monster fought first. */
export function offerLevel(levels: ReadonlyMap<string, number>, monster: string, by?: string): number | undefined {
  const a = levels.get(monster.toLowerCase());
  const b = by ? levels.get(by.toLowerCase()) : undefined;
  if (a === undefined) return b;
  return b === undefined ? a : Math.max(a, b);
}

/** The fight offers that suit the traveller's level (see the file header); the rest pass unchanged. */
export function bandDroppers(offers: readonly KeyOffer[], who: Pick<Traveller, "level" | "fightOver">): KeyOffer[] {
  if (!who.level || who.level <= 0) return [...offers];
  const ceiling = who.level + (who.fightOver ?? WINDOW_OVER_RANGE.most);
  const fight = (o: KeyOffer) => !!o.monster && o.copper === undefined;
  const fits = (o: KeyOffer) => o.level === undefined || o.level <= ceiling;
  const keep = new Map<string, { fit: boolean; least: number }>();
  for (const o of offers) {
    if (!fight(o)) continue;
    const k = keep.get(o.item) ?? { fit: false, least: Infinity };
    keep.set(o.item, { fit: k.fit || fits(o), least: Math.min(k.least, o.level ?? Infinity) });
  }
  const out: KeyOffer[] = [];
  for (const o of offers) {
    if (!fight(o)) { out.push(o); continue; }
    const k = keep.get(o.item)!;
    if (k.fit) { if (fits(o)) out.push(o); }
    else if (o.level === k.least) out.push({ ...o, above: true });
  }
  return out;
}

/**
 * Every offer, the fights above the band marked `above`: `keyFetchPlan`'s fallback when the banded offers give no way (a dropper
 * in band whose lair can't be reached), so a key is never given up for its droppers' level (owner s769).
 */
export function markAbove(offers: readonly KeyOffer[], who: Pick<Traveller, "level" | "fightOver">): KeyOffer[] {
  if (!who.level || who.level <= 0) return [...offers];
  const ceiling = who.level + (who.fightOver ?? WINDOW_OVER_RANGE.most);
  return offers.map((o) => (o.monster && o.copper === undefined && o.level !== undefined && o.level > ceiling ? { ...o, above: true as const } : o));
}
