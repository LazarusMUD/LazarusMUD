/**
 * SYS-platform-beta/travel-search-words (owner 2026-12-15): hidden words the Travel search finds a loop or a spell shop by,
 * made from the world's data and never shown. A loop answers to the rooms it walks and the rooms that lead into its area
 * ("crater" finds the Gouged Tunnel); a shop to the classes that can learn a spell it sells ("bard" finds Orfeo's room).
 */

import type { EngineRoom } from "../model/stream/rooms-layout.js";
import { wayInRooms, type DestinationShop } from "./destinations.js";
import type { LoopEntry } from "./loops.js";

/** Item ability 42: using the item teaches the spell its value names (engine `commands/consume.ts` useNoTarget). */
const ITEM_TEACHES_SPELL = 42;

/** The `spells.json` and `classes.json` fields that say who can learn a spell. */
export interface LearnSpell { id: number; mageryA?: number; mageryB?: number }
export interface LearnClass { id: number; name: string; castingType?: number; spellMultiplier?: number }
type TeachingItem = { id?: number; abilities?: readonly { id: number; value?: number }[] };

/**
 * Each shop's classes (by shop id): those whose magic is the kind and at least the level of a spell the shop sells, as the
 * engine's `userCanUseSpell` judges. A spell of no kind (mageryA 0) is anyone's, so it names no class.
 */
export function shopClassWords(shops: readonly DestinationShop[], items: readonly TeachingItem[], spells: readonly LearnSpell[], classes: readonly LearnClass[]): Map<number, string[]> {
  const spellById = new Map(spells.map((s) => [s.id, s]));
  const taught = new Map(items.flatMap((i) => {
    const of = (i.abilities ?? []).flatMap((a) => (a.id === ITEM_TEACHES_SPELL ? spellById.get(a.value ?? 0) ?? [] : []));
    return i.id !== undefined && of.length ? [[i.id, of] as const] : [];
  }));
  const out = new Map<number, string[]>();
  for (const shop of shops) {
    const sold = (shop.items ?? []).flatMap((i) => taught.get(i.itemId) ?? []).filter((s) => s.mageryA);
    const names = classes.filter((c) => sold.some((s) => c.castingType === s.mageryA && (c.spellMultiplier ?? 0) >= (s.mageryB ?? 0))).map((c) => c.name);
    if (names.length) out.set(shop.id, names);
  }
  return out;
}

/** Gives each loop its `words`: the names of the rooms it walks, and of the rooms outside its area that lead to the area's way in. */
export function addLoopWords(loops: readonly LoopEntry[], rooms: readonly EngineRoom[], areas: ReadonlyMap<string, string>, start?: string): void {
  const name = new Map(rooms.map((r) => [`${r.mapNumber}:${r.roomNumber}`, r.name]));
  const areasOf = (l: LoopEntry) => new Set(l.steps.flatMap((s) => areas.get(s.from) ?? []));
  const doors = wayInRooms(rooms, areas, [...new Set(loops.map((l) => l.area).filter(Boolean))], start);
  const areaOfDoor = new Map([...doors].flatMap(([area, keys]) => keys.map((k) => [k, area] as const)));
  const outside = new Map<string, Set<string>>();
  for (const r of rooms) {
    const from = `${r.mapNumber}:${r.roomNumber}`;
    for (const e of r.exits) {
      const area = areaOfDoor.get(`${e.destination.map}:${e.destination.x}`);
      if (area !== undefined && areas.get(from) !== area) outside.set(area, (outside.get(area) ?? new Set()).add(r.name));
    }
  }
  for (const l of loops) {
    const shown = `${l.name} ${l.area}`.toLowerCase();
    const walked = l.steps.flatMap((s) => name.get(s.from) ?? []);
    const wayIn = areasOf(l).has(l.area) ? outside.get(l.area) ?? [] : [];
    const words = [...new Set([...walked, ...wayIn])].filter((w) => w.trim() && !shown.includes(w.toLowerCase()));
    if (words.length) l.words = words;
  }
}
