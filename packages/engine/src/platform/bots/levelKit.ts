/**
 * The level kit (SYS-platform-beta/editor-sandbox-real-build-gear; moved unchanged from harness/scenario/character.ts, where the
 * live runner scenarios' characters are built, so the editor's sandbox characters get the same gear at runtime,
 * content/realBuild.ts): a weapon, a light and every main armour slot, from the world's own shops (botGearOffers,
 * `_USER_CAN_USE`), within the level's coins and a share of the carry capacity.
 */
import type { GameData, ItemTemplate, SpellTemplate } from "../../types/templates.js";
import { userCanUseSpell } from "../../quests/script.js";
import type { Player } from "../../types/player.js";
import { botGearOffers, BOT_KIT_ARMOUR_SLOT, BOT_KIT_WEAPON_SHARE } from "./kit.js";
import { isMartialArtsClass } from "../../combat/fighter.js";
import type { ClassTemplate } from "../../types/templates.js";
import { botStatOrder } from "./statGoals.js";
import { ABL_BS_TOHIT, ABL_GENLIGHT } from "@lazarus/game-model";

/** cap: standing  the soak and scenario kit's coins for a level (harness/soak/population.ts kitWealth): 2000 copper x level squared */
export const levelKitWealth = (level: number): number => 2000 * level * level;

/** The kit's weight stays under this share of the carry capacity, clear of the 33% mark that costs a dodge bonus. */
export const KIT_WEIGHT_SHARE = 0.3;
/** Armour slots every fighter's kit fills (owner s652): torso, head, hands, legs, feet (wornOn; commands/inventory.ts labels). */
export const REQUIRED_SLOTS: readonly number[] = [BOT_KIT_ARMOUR_SLOT, 2, 3, 9, 5];
/** The other armour slots, filled when coins and weight allow: arms, off-hand (a shield), back, neck, waist, wrist, ears, worn, two fingers. */
export const OPTIONAL_SLOTS: readonly number[] = [6, 12, 7, 8, 10, 14, 15, 16, 4, 13];
/** A ring offer is worn on slot 4; the game puts a second one on 13. */
const FINGER = 4, FINGER2 = 13;

const T_ARMOUR = 0, T_WEAPON = 1, T_LIGHT = 6;
/** `rooms`: the shop rooms (`map:x`) that sell it (botGearOffers); absent for a spec's own gear list and carried items. */
export interface KitPick { item: number; name: string; verb: "wield" | "wear" | "carry" | "light"; slot: number; weight: number; copper: number; rooms?: string[] }
/** The share of the weight left after the weapon and light that the required armour slots may take; the rest is for the others (a shield, arms). */
export const REQUIRED_WEIGHT_SHARE = 0.8;

/**
 * The kit for a level-`level` character (decision 3: the soak kit's buying rule, every main slot filled): the best one-handed
 * weapon (top + bottom damage) half the coins buy (botGearOffers: any shop, usable now by `_USER_CAN_USE` and its strength);
 * a light, the lightest (unless `light: false`, a spec that carries its own); then the required armour slots together, the
 * most AC that fits REQUIRED_WEIGHT_SHARE of the weight left (so no single heavy piece crowds out a slot: medium armour), each
 * slot inside an even share of the coins; then the other slots by AC with half the coins left. The whole kit stays under
 * KIT_WEIGHT_SHARE of capacity. A martial-arts class fights unarmed. The weapon is rated by `classWeaponScore` unless `weapon`
 * names another scorer.
 */
export function scenarioKit(p: Player, data: GameData, wealth: number, opts: { weapon?: (t: ItemTemplate) => number; light?: boolean; reserve?: number } = {}): KitPick[] {
  const weapon = opts.weapon ?? classWeaponScore(data.classes.get(p.classId) ?? null);
  const offers = botGearOffers(p, data);
  let left = wealth;
  let lift = Math.floor(p.maxEncumbrance * KIT_WEIGHT_SHARE) - (opts.reserve ?? 0);
  const out: KitPick[] = [];
  type O = { template: ItemTemplate; copper: number; rooms: string[] };
  const take = (o: O, verb: KitPick["verb"], slot: number) => {
    out.push({ item: o.template.id, name: o.template.name, verb, slot, weight: o.template.weight, copper: o.copper, rooms: [...o.rooms] });
    left -= Math.min(left, o.copper);
    lift -= o.template.weight;
  };
  /** The best by `score` that `budget` covers (cheaper on a tie); none covered and `fallback`, the cheapest that fits the weight. */
  const best = (xs: O[], budget: number, score: (t: ItemTemplate) => number, fallback: boolean): O | undefined => {
    const fit = xs.filter((o) => o.template.weight <= lift);
    return fit.filter((o) => o.copper <= budget).sort((a, b) => score(b.template) - score(a.template) || a.copper - b.copper)[0]
      ?? (fallback ? fit.sort((a, b) => a.copper - b.copper || score(b.template) - score(a.template))[0] : undefined);
  };
  if (!isMartialArtsClass(data.classes.get(p.classId) ?? null)) {
    // One-handed (weaponType 1 and 3 are two-handed): the off-hand stays free for a shield.
    const w = best(offers.filter((o) => o.template.type === T_WEAPON && o.template.weaponType !== 1 && o.template.weaponType !== 3), wealth * BOT_KIT_WEAPON_SHARE, weapon, true);
    if (w) take(w, "wield", 1);
  }
  if (opts.light !== false) {
    const lights = offers.filter((o) => o.template.type === T_LIGHT && o.template.abilities.some((x) => x.id === ABL_GENLIGHT && x.value > 0) && o.template.weight <= lift)
      .sort((a, b) => a.template.weight - b.template.weight || a.copper - b.copper);
    const light = lights.find((o) => o.copper <= left) ?? lights[0];
    if (light) take(light, "light", 0);
  }
  const armour = offers.filter((o) => o.template.type === T_ARMOUR && o.template.wornOn > 0 && o.template.acValue > 0);
  // The required slots: a knapsack over weight (most slots filled, then most AC, then fewest coins), each slot's item inside
  // an even share of the coins (the cheapest when none is).
  const share = left / REQUIRED_SLOTS.length;
  const cap = Math.max(0, Math.floor(lift * REQUIRED_WEIGHT_SHARE));
  type Cell = { filled: number; ac: number; copper: number; picks: O[] } | null;
  let dp: Cell[] = Array.from({ length: cap + 1 }, (_, w) => (w === 0 ? { filled: 0, ac: 0, copper: 0, picks: [] } : null));
  const better = (a: Cell, b: Cell) => !!a && (!b || a.filled > b.filled || (a.filled === b.filled && (a.ac > b.ac || (a.ac === b.ac && a.copper < b.copper))));
  for (const slot of REQUIRED_SLOTS) {
    const here = armour.filter((o) => o.template.wornOn === slot);
    const covered = here.filter((o) => o.copper <= share);
    const cands = covered.length ? covered : here.sort((a, b) => a.copper - b.copper).slice(0, 1);
    const next: Cell[] = [...dp];
    for (let w = 0; w <= cap; w++) {
      const c = dp[w];
      if (!c) continue;
      for (const o of cands) {
        const nw = w + o.template.weight;
        if (nw > cap) continue;
        const cell: Cell = { filled: c.filled + 1, ac: c.ac + o.template.acValue, copper: c.copper + o.copper, picks: [...c.picks, o] };
        if (better(cell, next[nw]!)) next[nw] = cell;
      }
    }
    dp = next;
  }
  let top: Cell = null;
  for (const c of dp) if (better(c, top)) top = c;
  for (const o of top?.picks ?? []) take(o, "wear", o.template.wornOn);
  for (const slot of OPTIONAL_SLOTS) {
    const on = slot === FINGER2 ? FINGER : slot;
    // Never a second copy of a picked item: WEAR's unworn lookup counts every copy of a worn id as worn (commands/items.ts
    // `admits`, `_FIND_ITEM_IN_INVENTORY`), so the game refuses it (SYS-platform-beta/reference-build-kit-duplicate-ring).
    const a = best(armour.filter((o) => o.template.wornOn === on && !out.some((k) => k.item === o.template.id)), left / 2, (t) => t.acValue, false);
    if (a) take(a, "wear", slot);
  }
  return out;
}

/** Class abilities 37 Picklocks, 39 Thievery, 40 Find Traps: the thief skills (statGoals.ts THIEF_SKILLS). */
const THIEF_SKILLS = new Set([37, 39, 40]);
/** A weapon's damage per swing cost: both ends of its damage over its speed (the energy one swing spends, autocombat `swingCount`). */
export const weaponPace = (t: ItemTemplate): number => ((t.minDamage + t.maxDamage) * 1000) / Math.max(1, t.speed);

/**
 * The class weapon (SYS-platform-beta/scenario-class-weapon-kit, s653 decision 3; our test rule, not game advice). A class with
 * the thief skills swings light, fast weapons, so a tie on damage went to the cheaper slow one (the Halfling Thief's sling 2-9 at
 * speed 1200 over the shortsword 2-9 at 1000): it rates damage per swing cost, then the backstab to-hit term (116). Every other
 * class keeps the soak kit's rule, both ends of the damage.
 */
export function classWeaponScore(cls: Pick<ClassTemplate, "abilities"> | null): (t: ItemTemplate) => number {
  if (!cls?.abilities.some((a) => THIEF_SKILLS.has(a.id))) return (t) => t.minDamage + t.maxDamage;
  return (t) => weaponPace(t) + (t.abilities.find((a) => a.id === ABL_BS_TOHIT)?.value ?? 0) / 1000;
}

/**
 * The Strength a weapon-only class buys before its plan (SYS-platform-beta/scenario-class-weapon-kit, decision 2): a class with no
 * magic (castingType 0) whose stat order never names Strength (the Thief: combat 4, botStatOrder adds the weapon stats from 5)
 * stayed at the carry floor, Str 25-31 on a Halfling, where only a sickle or a sling fits (build C lost to the owlbear). The
 * floor is the Strength the best one-handed class weapon (`classWeaponScore`) asks for, among those the kit's weapon coins buy
 * at the race's top Strength: from a Halfling's 60 that is the short-spear (4-10, speed 1100) at 40. Null for every other class.
 */
export function weaponFloorStr(p: Player, data: GameData, wealth: number, raceMaxStr: number): number | null {
  const cls = data.classes.get(p.classId);
  if (!cls || cls.castingType !== 0 || isMartialArtsClass(cls) || botStatOrder(cls).includes("str")) return null;
  const score = classWeaponScore(cls);
  const had = p.stats.str;
  p.stats.str = raceMaxStr;
  try {
    const w = botGearOffers(p, data)
      .filter((o) => o.template.type === T_WEAPON && o.template.weaponType !== 1 && o.template.weaponType !== 3 && o.copper <= wealth * BOT_KIT_WEAPON_SHARE)
      .sort((a, b) => score(b.template) - score(a.template) || a.template.reqStr - b.template.reqStr || a.copper - b.copper)[0];
    return w ? w.template.reqStr : null;
  } finally {
    p.stats.str = had;
  }
}

/** Every spell of the class's magic up to its level (`userCanUseSpell`), lowest level first, as far as the spellbook holds. */
export function classSpells(data: GameData, p: Player): SpellTemplate[] {
  return [...data.spells.values()]
    .filter((s) => s.level > 0 && s.mageryA !== 0 && s.shortName.trim() !== "" && userCanUseSpell(data, p, s) === true)
    .sort((a, b) => a.level - b.level || a.id - b.id);
}
