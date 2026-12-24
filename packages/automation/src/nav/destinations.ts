/**
 * The built-in destination list (`SYS-platform-beta/nav-destinations`, spec
 * `mmud/docs/systems/client-navigation.md` §3.2), built at build time from the operator's BYO data:
 * every shop room, bank, trainer, temple, guild and town square, each arena, the lair of each monster fixed to one room, each room where carried items are handed over for another (`tradeRooms`), and a "Way in" to each region with none of the kinds before that. One entry per name and area: same-named rooms (the Junkyard's
 * recyclers) merge into one entry, and the route goes to the nearest of them. Trainer rooms never merge
 * (`SYS-platform-beta/nav-class-trainers`): each trains its own class and levels (the fifteen level-11 class
 * trainers all sit in rooms named "Large Tomb"), so each is its own entry, named by its NPC and level range.
 */

import type { EngineRoom, EngineShop, LayoutRoom } from "../model/stream/rooms-layout.js";
import { isFabric, REGION_MIN_ROOMS } from "./areas.js";
import { isClass, type ClassOf } from "./classId.js";

export type DestinationKind = "bank" | "shop" | "trainer" | "temple" | "guild" | "square" | "other";

export interface Destination {
  id: string;
  name: string;
  area: string;
  kind: DestinationKind;
  /** The trainer's class (`shops.json` classLimit), for the Nearest "Trainer (your class)" pick; `forClassId` its world id. */
  forClass?: string;
  forClassId?: number;
  /** A trainer's level range: `train` takes the player to level L only when `min <= L <= max`. */
  min?: number;
  max?: number;
  /** Other words the search finds the entry by, never shown: a shop's or trainer's own name, its NPC, the classes a spell shop teaches; a renamed place's old label. */
  aka?: string[];
  /** Every room (`map:room`) the entry stands for; the route goes to the nearest. */
  rooms: string[];
  /** Rooms the route must not pass through (the room of a body: the walk ends one room short of it). */
  avoid?: string[];
  /** Step Back's own trip (`trail.ts` stepBackEntry): the move out of the room it starts in comes before everything else. */
  leaveNow?: true;
}

/** The `shops.json` fields this reads, beyond the minimap's. */
export interface DestinationShop extends EngineShop {
  classLimit?: number;
  name?: string;
  minLevel?: number;
  maxLevel?: number;
  markup?: number;
  items?: readonly { itemId: number }[];
}

/**
 * One training room, for the loop runner's trainer-on-level option (`trainOnLevel`). Per room, not
 * per destination: same-named rooms hold different trainers (the fifteen "Large Tomb" class trainers).
 */
export interface TrainerRoom {
  room: string;
  /** The class it trains (`classLimit`, `forClassId`; client-class-gates-by-id) and its name; every class when absent. */
  forClass?: string;
  forClassId?: number;
  /** `train` takes the player to level L only when `min <= L <= max` (engine `commands/train.ts`). */
  min: number;
  max: number;
  /** The shop's markup, which prices `train` (`trainCost`). */
  markup: number;
}

/**
 * What `train` charges in copper at a trainer with this markup, for a character of this level: the engine's `trainingCost`
 * (`player/leveling.ts`, DLL `_CMD_TRAIN`), `floor(level*(100+markup)/20)*10`.
 */
export const trainCost = (level: number, markup: number): number => Math.floor((level * (100 + markup)) / 20) * 10;

/** Shop types (`commands/shop.ts`): 7 bank, 8 trainer, 5 healer; the rest sell or buy something. */
const BANK = 7;
const TRAINER = 8;
const HEALER = 5;

/** Rooms for the sysop and module testing, and filler rooms: not places to send a player. */
const NOT_A_PLACE = /sysop|test room|intentionally blank|^blank\b|^[-\s]*$/i;

const key = (map: number, room: number) => `${map}:${room}`;

/**
 * The room's kind, from its own fields as the engine reads them: a shop counts only in a shop room
 * (roomType 1, as LIST/BUY/DEPOSIT/TRAIN require), except the healer, which BUY reaches in a roomType 3
 * room (`rooms-layout.ts` landmarkOf). The vanilla data has no field for the town square or a guild hall, so their name says
 * so; a world's `rooms.json` may carry `townSquare` / `guildHall` and then the flag decides (SYS-platform-beta/editor-world-anchors-build).
 */
export function destinationKind(room: EngineRoom, shopTypes: ReadonlyMap<number, number>): DestinationKind | null {
  if (room.townSquare ?? room.name === "Town Square") return "square";
  const type = room.shopNum > 0 ? shopTypes.get(room.shopNum) : undefined;
  if (type === HEALER) return "temple";
  if (type !== undefined && room.roomType === 1) {
    if (type === BANK) return "bank";
    if (type === TRAINER) return "trainer";
    return "shop";
  }
  const prefix = room.name.split(",")[0];
  if (room.guildHall ?? (/\bguild\b/i.test(prefix) && !isFabric(prefix))) return "guild";
  return null;
}

/** Every room where `train` can work: a shop room (roomType 1) whose shop is a trainer (type 8), sysop trainers left out. */
export function buildTrainers(rooms: readonly EngineRoom[], shops: readonly DestinationShop[], classNames: ReadonlyMap<number, string> = new Map()): TrainerRoom[] {
  const shopById = new Map(shops.map((s) => [s.id, s]));
  const out: TrainerRoom[] = [];
  for (const r of rooms) {
    const shop = r.roomType === 1 && r.shopNum > 0 ? shopById.get(r.shopNum) : undefined;
    if (!shop || shop.shopType !== TRAINER || NOT_A_PLACE.test(r.name) || (shop.name && NOT_A_PLACE.test(shop.name))) continue;
    const forClass = shop.classLimit ? classNames.get(shop.classLimit) : undefined;
    out.push({ room: key(r.mapNumber, r.roomNumber), ...(forClass ? { forClass, forClassId: shop.classLimit } : {}), min: shop.minLevel ?? 1, max: shop.maxLevel ?? 999, markup: shop.markup ?? 0 });
  }
  return out;
}

/** The training rooms that can take this character to its next level (its class by id when known: `classId.ts`). */
export function trainersFor(trainers: readonly TrainerRoom[], who: ClassOf, level: number): string[] {
  return trainers.filter((t) => (!t.forClass || isClass(who, t.forClassId, t.forClass)) && t.min <= level + 1 && level + 1 <= t.max).map((t) => t.room);
}

/**
 * The rooms where the player hands over carried items and gets another (SYS-platform-beta/travel-trade-rooms, owner s838): a
 * `scriptItems` entry (a room phrase or the resident NPC's answer) with a carried need its line takes. The Room Of Change
 * 7:1281 is one. A room that only gives an item is not.
 *
 * | the trade is made by                         | listed                                                      |
 * |----------------------------------------------|-------------------------------------------------------------|
 * | the room's own script (no resident NPC)      | yes                                                         |
 * | an NPC that lives in this room only          | yes                                                         |
 * | an NPC with several homes (the gnome         | no: it stands in one of them at a time, so none of them is  |
 * | merchant's eight jungle trail rooms)         | the place, and their name is every other trail room's too   |
 */
export function tradeRooms(layout: readonly Pick<LayoutRoom, "map" | "room" | "scriptItems">[], rooms: readonly EngineRoom[]): Set<string> {
  const homes = npcHomes(rooms);
  const npcAt = new Map(rooms.map((r) => [key(r.mapNumber, r.roomNumber), r.permNpc ?? 0]));
  const out = new Set<string>();
  for (const l of layout) {
    const at = key(l.map, l.room);
    if ((homes.get(npcAt.get(at) ?? 0) ?? 0) > 1) continue;
    if (l.scriptItems?.some((s) => s.needs.some((n) => n.k === "carry" && n.has && n.taken))) out.add(at);
  }
  return out;
}

/** How many rooms each resident monster (`permNpc`) lives in. */
function npcHomes(rooms: readonly EngineRoom[]): Map<number, number> {
  const homes = new Map<number, number>();
  for (const r of rooms) if (r.permNpc) homes.set(r.permNpc, (homes.get(r.permNpc) ?? 0) + 1);
  return homes;
}

export function buildDestinations(
  rooms: readonly EngineRoom[],
  shops: readonly DestinationShop[],
  areas: ReadonlyMap<string, string>,
  classNames: ReadonlyMap<number, string> = new Map(),
  /** Monster names by id, for a trainer room's `permNpc` (the spirit, the guildmaster). */
  npcNames: ReadonlyMap<number, string> = new Map(),
  /** Monsters worth experience, by id (name): a room fixed to one that lives in no other room is its lair. */
  lairNpcs: ReadonlyMap<number, string> = new Map(),
  /** The world's start room (`map:room`), from which a region's way in is found (`wayInRooms`). */
  start?: string,
  /** The classes each shop teaches a spell to, by shop id (`searchWords.ts` shopClassWords). */
  shopClasses: ReadonlyMap<number, readonly string[]> = new Map(),
  /** The rooms where carried items are handed over for another (`tradeRooms`). */
  trades: ReadonlySet<string> = new Set(),
): Destination[] {
  const shopById = new Map(shops.map((s) => [s.id, s]));
  const shopTypes = new Map(shops.map((s) => [s.id, s.shopType]));
  const entries = new Map<string, Destination>();

  // travel-find-shop-by-goods (owner s618/s619): a shop's own name (`shops.json`) is a search word, never shown (the game
  // prints it nowhere): "druid" finds the Druid Spell Shop in the room "Hollow Tree". Its stock is not searched (owner s619:
  // only `list` in the shop shows that). Its keeper's name and the classes it teaches spells to are search words too
  // (travel-search-words, owner 2026-12-15): "bard" and "orfeo" find Orfeo Talespinner's "Common Room".
  const add = (roomKey: string, name: string, kind: DestinationKind, shopWords: readonly (string | undefined)[] = []) => {
    if (NOT_A_PLACE.test(name)) return;
    const area = areas.get(roomKey) ?? "";
    const id = `${name.toLowerCase()}|${area.toLowerCase()}`;
    const words = shopWords.filter((w): w is string => !!w && !NOT_A_PLACE.test(w) && w.toLowerCase() !== name.toLowerCase());
    const entry = entries.get(id);
    if (entry) {
      if (!entry.rooms.includes(roomKey)) entry.rooms.push(roomKey);
      if (entry.kind === "other" && kind !== "other") entry.kind = kind;
      if (words.length) entry.aka = [...new Set([...(entry.aka ?? []), ...words])];
      return;
    }
    entries.set(id, { id, name, area, kind, ...(words.length ? { aka: [...new Set(words)] } : {}), rooms: [roomKey] });
  };

  const addTrainer = (r: EngineRoom, roomKey: string) => {
    const shop = shopById.get(r.shopNum);
    if (NOT_A_PLACE.test(r.name) || (shop?.name && NOT_A_PLACE.test(shop.name))) return;
    const area = areas.get(roomKey) ?? "";
    const forClass = shop?.classLimit ? classNames.get(shop.classLimit) : undefined;
    const npc = r.permNpc ? npcNames.get(r.permNpc) : undefined;
    const min = shop?.minLevel ?? 1;
    const max = shop?.maxLevel ?? 999;
    const name = trainerLabel(r.name, npc, min, max);
    const aka = [npc, shop?.name].filter((w): w is string => !!w);
    const id = `${name.toLowerCase()}|${area.toLowerCase()}|${roomKey}`;
    entries.set(id, { id, name, area, kind: "trainer", ...(forClass ? { forClass, forClassId: shop!.classLimit } : {}), min, max, ...(aka.length ? { aka } : {}), rooms: [roomKey] });
  };

  for (const r of rooms) {
    const kind = destinationKind(r, shopTypes);
    if (!kind) continue;
    const roomKey = key(r.mapNumber, r.roomNumber);
    if (kind === "trainer") addTrainer(r, roomKey);
    else if (r.shopNum > 0 && kind !== "guild" && kind !== "square")
      add(roomKey, r.name, kind, [shopById.get(r.shopNum)?.name, npcNames.get(r.permNpc ?? 0), ...(shopClasses.get(r.shopNum) ?? [])]);
    else add(roomKey, r.name, kind);
  }
  // Arenas (SYS-platform-beta/nav-arena-destination, owner s429): a roomType 2 room is a place of its own (room 1/2150,
  // its two rooms one entry). The level cap that keeps a higher character out is the route's (rooms-layout.ts roomLevelCaps).
  for (const r of rooms) if (r.roomType === 2 && !destinationKind(r, shopTypes)) add(key(r.mapNumber, r.roomNumber), r.name, "other");
  // Lairs (nav-corpus-removal, owner s455): a room whose specific monster (`permNpc`) is worth experience and lives in no other
  // room is where that monster is found (room 6/834 with "(kobold king)" after its name). Made from the map data alone; the monster's name is
  // also a search word.
  const homes = npcHomes(rooms);
  for (const r of rooms) {
    const roomKey = key(r.mapNumber, r.roomNumber);
    const npc = r.permNpc ? lairNpcs.get(r.permNpc) : undefined;
    if (!npc || homes.get(r.permNpc!) !== 1 || destinationKind(r, shopTypes) || NOT_A_PLACE.test(r.name)) continue;
    add(roomKey, `${r.name} (${npc})`, "other");
    const entry = entries.get(`${r.name} (${npc})`.toLowerCase() + `|${(areas.get(roomKey) ?? "").toLowerCase()}`);
    if (entry && !(entry.aka ?? []).includes(npc)) entry.aka = [...(entry.aka ?? []), npc];
  }
  // Ways in (nav-landmark-destinations, s456): a region (REGION_MIN_ROOMS+ rooms) with no entry of its own gets one, named
  // WAY_IN, whose rooms are its doorsteps (`wayInRooms`); the route goes to the nearest. The Scorching Desert, or Copperwood
  // Forest round the Faerie Ring, is then a place to travel to. A region no exit leads into (behind a portal) gets none.
  const covered = new Set([...entries.values()].map((e) => e.area));
  const size = new Map<string, number>();
  for (const a of areas.values()) size.set(a, (size.get(a) ?? 0) + 1);
  const regions = [...new Set(areas.values())].filter((a) => !covered.has(a) && (size.get(a) ?? 0) >= REGION_MIN_ROOMS && !NOT_A_PLACE.test(a));
  const doorsteps = wayInRooms(rooms, areas, regions, start);
  for (const area of regions) {
    const keys = doorsteps.get(area);
    if (keys?.length) entries.set(`${WAY_IN.toLowerCase()}|${area.toLowerCase()}`, { id: `${WAY_IN.toLowerCase()}|${area.toLowerCase()}`, name: WAY_IN, area, kind: "other", rooms: keys });
  }
  // Trade rooms, by room name only: what is made, what is taken and the phrase stay for the game to tell (ADR-0021). After the
  // ways in, so that an area whose only place is a trade room keeps its way in; a room with an entry of its own gets no second.
  const listed = new Set([...entries.values()].filter((e) => e.name !== WAY_IN).flatMap((e) => e.rooms));
  for (const r of rooms) {
    const roomKey = key(r.mapNumber, r.roomNumber);
    if (trades.has(roomKey) && !listed.has(roomKey)) add(roomKey, r.name, "other");
  }
  return [...entries.values()].sort((a, b) => a.area.localeCompare(b.area) || a.name.localeCompare(b.name));
}

/**
 * Each region's doorsteps (nav-way-in-from-outside, owner report s755): the rooms of the region an exit leads INTO from a
 * room outside it that the start room reaches without passing through the region. A room that only leads out (the
 * Labyrinth's inner rooms, whose doors open into the Wooden Passage) is no way in, nor one entered only from a part of the
 * world that lies inside the region (the Wooden Passage is reached through the Labyrinth). No start, or none of that kind:
 * every room an exit from another area leads into. No exit leads in at all (the Temple of the Rising Sun, reached by a
 * script or a teleport, not an exit): the rooms with an exit out, as before. A pocket with neither: no way in. In room order.
 *
 * | the room                                                          | way in                        |
 * |-------------------------------------------------------------------|-------------------------------|
 * | entered from outside, that outside reached from start without it  | yes                           |
 * | entered from outside, that outside reached only through the region| only when no room is the above|
 * | leads out only (no exit from another area comes in)               | no                            |
 * | leads out, and no room of the region is entered by an exit        | yes (reached by other means)  |
 * | the region has no exit in or out                                  | no way in                     |
 */
export function wayInRooms(rooms: readonly EngineRoom[], areas: ReadonlyMap<string, string>, regions: readonly string[], start?: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const want = new Set(regions);
  const order = new Map<string, number>();
  const next = new Map<string, string[]>();
  rooms.forEach((r, i) => {
    const from = key(r.mapNumber, r.roomNumber);
    order.set(from, i);
    next.set(from, r.exits.map((e) => key(e.destination.map, e.destination.x)));
  });
  // Rooms entered from another area, and from which rooms; rooms with an exit out to another area.
  const entered = new Map<string, Map<string, string[]>>();
  const leaving = new Map<string, Set<string>>();
  for (const [from, tos] of next) {
    const fromArea = areas.get(from);
    for (const to of tos) {
      const area = areas.get(to);
      if (area === undefined || area === fromArea) continue;
      if (fromArea !== undefined && want.has(fromArea)) leaving.set(fromArea, (leaving.get(fromArea) ?? new Set()).add(from));
      if (!want.has(area)) continue;
      const byRoom = entered.get(area) ?? new Map<string, string[]>();
      byRoom.set(to, [...(byRoom.get(to) ?? []), from]);
      entered.set(area, byRoom);
    }
  }
  const sorted = (keys: Iterable<string>) => [...keys].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
  for (const area of regions) {
    const byRoom = entered.get(area);
    if (!byRoom) {
      const exits = leaving.get(area);
      if (exits) out.set(area, sorted(exits));
      continue;
    }
    const reached = start && areas.get(start) !== area && next.has(start) ? reachedAround(next, areas, start, area) : undefined;
    const outer = reached ? [...byRoom].filter(([, froms]) => froms.some((f) => reached.has(f))).map(([to]) => to) : [];
    out.set(area, sorted(outer.length ? outer : byRoom.keys()));
  }
  return out;
}

/** Every room the start reaches by exits without entering `area`. */
function reachedAround(next: ReadonlyMap<string, readonly string[]>, areas: ReadonlyMap<string, string>, start: string, area: string): Set<string> {
  const seen = new Set([start]);
  const queue = [start];
  for (let i = 0; i < queue.length; i++) {
    for (const to of next.get(queue[i]!) ?? []) {
      if (seen.has(to) || areas.get(to) === area || !next.has(to)) continue;
      seen.add(to);
      queue.push(to);
    }
  }
  return seen;
}

/** The name of a region's way-in entry: the area's name is beside it in every list. */
export const WAY_IN = "Way in";

/** "Ninja spirit · Large Tomb, level 11": the trainer's NPC (when the room has one), its room, and the levels it trains to. */
export function trainerLabel(roomName: string, npc: string | undefined, min: number, max: number): string {
  const who = npc ? `${npc.charAt(0).toUpperCase()}${npc.slice(1)} · ` : "";
  const levels = max >= 999 ? `levels ${min}+` : min === max ? `level ${min}` : `levels ${min}–${max}`;
  return `${who}${roomName}, ${levels}`;
}
