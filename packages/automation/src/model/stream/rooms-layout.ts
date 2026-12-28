/**
 * Owner decision 2026-10-11 (systems/platform-beta.md): this ships to every player, so it holds only
 * what the minimap and the route search (`nav/route.ts`, exit gates) read. Don't add a field without a
 * reader (no descriptions, items or monsters).
 *
 * Builds the minimap's room graph (`/data/rooms-layout.json`) from the operator's own extracted
 * `packages/engine/data/rooms.json` and `shops.json` (BYO data, never committed). Run by the game server's
 * game-data worker (`headless/navDataWorker.ts`, SYS-platform-beta/client-runtime-data) and by `vite dev`.
 *
 * The layout is the seamless 3D map (`SYS-platform-beta/client-map-layout3d`, `stream/layout3d.ts`): one
 * `x, y, z` cell per room over the whole world, computed once here, so the map only pans as the player moves.
 */

import { concealedOpeners, exitGate, remoteOpeners, type CommandNeed, type ExitGate, type GateLookups } from "../../nav/gates.js";
import { roomBurns } from "../../nav/roomHurts.js";
import { roomCommands, roomHarm, roomScriptItems, roomScriptLevers, roomScriptSummons, type CommandLookups, type CommandRoom, type LayoutCommand, type RoomHarm, type ScriptItem, type ScriptSummon } from "../../nav/specialCommands.js";
import { roomDrift, spellBranches, type RoomDrift, type SpellBranch } from "../../nav/roomDrift.js";
import { layout3d, type LayoutEdge, type LayoutReport } from "./layout3d.js";

/** The fields of an engine `rooms.json` entry this reads (`scripts/extract-dat.py`). */
export interface EngineRoom {
  mapNumber: number;
  roomNumber: number;
  name: string;
  roomType: number;
  shopNum: number;
  /** A level-capped room's (roomType 2) top level (`nav-room-level-gate`); other rooms use the field for spawns. */
  maxIndex?: number;
  /** The random spawn's monster group and lowest index (`rooms.json`), read with `maxIndex` as the room's spawn set (`nav/areas.ts`). */
  monsterType?: number;
  minIndex?: number;
  /**
   * The room's own light (`rooms.json`); under `DARK_BELOW` a character with no sight (race, gear) sees nothing in it without
   * a light (`nav/catalog.ts` `darkRooms`).
   */
  lightLevel?: number;
  /** The map screen shown in the room (an `.ANS` file name); read by the area build (`nav/areas.ts`). */
  ansiMap?: string;
  /** The spell the room casts on its occupants (`spells.json` id; 0 none), for the runner's resting (`nav/travel.ts`). */
  roomSpell?: number;
  /** The room's resident monster (`monsters.json` id; 0 none): a trainer room's spirit or guildmaster, for its destination label. */
  permNpc?: number;
  exits: { direction: number; destination: { map: number; x: number }; type: number; para1?: number; para2?: number; para3?: number; para4?: number }[];
  /** The room's special command and its items, for the special-command moves (`nav/specialCommands.ts`). */
  specialCommand?: CommandRoom["specialCommand"];
  placed?: CommandRoom["placed"];
  roomItems?: CommandRoom["roomItems"];
  hiddenItems?: CommandRoom["hiddenItems"];
  /**
   * A flag a world's `rooms.json` may carry (SYS-platform-beta/editor-world-anchors-build): this room is the town square, and a
   * guild hall. Absent = vanilla's rule, the room's name (`nav/destinations.ts` destinationKind).
   */
  townSquare?: boolean;
  guildHall?: boolean;
}

/** The fields of an engine `shops.json` entry this reads. */
export interface EngineShop {
  id: number;
  shopType: number;
  /** The shop's price rise in percent (`commands/shop.ts` buy price); 0 when absent. */
  markup?: number;
  /**
   * What the shop sells (`shops.json` items): read only for the key items an exit asks for (`keySales`). `quantity` is the
   * stock (ShopNow); `maxQuantity`, `restockAmount` and `restockChance` the restock (engine `world/shopRestock.ts`).
   */
  items?: readonly { itemId: number; quantity?: number; maxQuantity?: number; restockAmount?: number; restockChance?: number }[];
}

/**
 * Whether a shop's line ever has one to sell (SYS-platform-beta/travel-door-key-shop-buy): stock now, or a restock that
 * adds some (engine `world/shopRestock.ts` tryRestock: `genrnd(1,100) < chance` adds `amount` up to `max`, so a chance of 1
 * or less, no amount or no room never restocks). The gold signet ring (shop 33) and the king crab claw (shop 122) are listed
 * at stock 0 with no restock: no one buys them there. A line with no stock field counts as stocked.
 */
export function everStocked(it: { quantity?: number; maxQuantity?: number; restockAmount?: number; restockChance?: number }): boolean {
  if (it.quantity === undefined || it.quantity > 0) return true;
  return (it.maxQuantity ?? 0) > 0 && (it.restockAmount ?? 0) > 0 && (it.restockChance ?? 0) > 1;
}

/** A key item a shop room sells (`LayoutRoom.sells`), and the most it can cost there, in copper. */
export interface KeySale {
  item: string;
  copper: number;
  /** The item's uses when they run out (`items.json` uses, the room ticket's 1); absent for a lasting key (-1). */
  uses?: number;
}

/**
 * A light a shop room sells (`LayoutRoom.lights`, `SYS-platform-beta/nav-light-buy-on-way`): its name, the most it can cost
 * there in copper, and its light (item type 6, ability 54: what `light <item>` adds to the room's light, engine
 * `commands/light.ts`).
 */
export interface LightSale {
  item: string;
  copper: number;
  light: number;
}

/** Item prices, for the key items shops sell (`keySales`): `items.json` cost and costType. `itemLight`: a light's ability 54. */
export interface ShopLookups {
  itemCost?: (id: number) => { cost: number; costType: number; uses?: number } | undefined;
  itemLight?: (id: number) => number | undefined;
}

/** Copper per unit of each cost type: copper, silver, gold, platinum, runic (engine `commands/currency.ts` MULTIPLIERS). */
const COPPER_PER = [1, 10, 100, 10_000, 1_000_000];

/**
 * The most a shop asks for an item, in copper: the engine's buy price (`commands/currency.ts` shopBuyPrice: the base, plus
 * the markup, times the charm factor 110 - CHR/5 in 100) at CHR 0, its dearest. The runner buys only with that much in
 * hand, so a buy is never short (SYS-platform-beta/key-item-auto-buy).
 */
export function mostShopPrice(baseCopper: number, markup: number): number {
  const over = baseCopper > 100_000;
  const base = over ? Math.floor(baseCopper / 100) : baseCopper;
  const p = Math.floor((Math.floor((base * ((markup & 0xffff) + 100)) / 100) * 110) / 100);
  return over ? p * 100 : p;
}

/**
 * The items exits ask for by id (`keySales`): a type 3's item (`para1`); a door's key, a type 2's `para1` or a 7 / 0xb's
 * `para4` when it is a key (item type 7, `gates.ts` exitGate `key`, SYS-platform-beta/travel-door-key-shop-buy: the skeleton
 * key 976 for the 9:873 doors, the Thieves' Guild 2:2561 sells it); a type 0xc lever's item (`para4`, `openerOf`).
 */
function exitItemIds(rooms: readonly EngineRoom[], lookups: GateLookups): Set<number> {
  const out = new Set<number>();
  for (const r of rooms) {
    for (const e of r.exits) {
      const id = e.type === 3 || e.type === 2 ? e.para1 ?? 0 : e.type === 7 || e.type === 0xb || e.type === 0xc ? e.para4 ?? 0 : 0;
      if (id <= 0) continue;
      if ((e.type === 2 || e.type === 7 || e.type === 0xb) && !lookups.keyName?.(id)) continue;
      out.add(id);
    }
  }
  return out;
}

/**
 * Each shop room's key items for sale (SYS-platform-beta/key-item-auto-buy): an item an exit asks for (`exitItemIds`) or
 * a room script's phrase must carry (`carry`), in the room's shop list while it is ever stocked (`everStocked`), with its
 * dearest price. The runner buys one there when a route needs it (`nav/travel.ts` buy leg).
 */
function keySales(rooms: readonly EngineRoom[], shops: readonly EngineShop[], lookups: GateLookups & ShopLookups, carry: ReadonlySet<string> = new Set()): Map<number, KeySale[]> {
  const keys = exitItemIds(rooms, lookups);
  const out = new Map<number, KeySale[]>();
  for (const shop of shops) {
    const sales = (shop.items ?? []).flatMap((it) => {
      if (!everStocked(it)) return [];
      // A key an exit asks for, or an item a phrase or a moving room's spell tests for (`carry`: the Warehouse Door's
      // crowbar 1:1104; the raft, nav-sweep-map17-start-no-way-out).
      const named = lookups.itemName?.(it.itemId);
      const name = keys.has(it.itemId) || (named && carry.has(named.toLowerCase())) ? named : undefined;
      const cost = name ? lookups.itemCost?.(it.itemId) : undefined;
      if (!name || !cost) return [];
      const uses = cost.uses !== undefined && cost.uses > 0 ? { uses: cost.uses } : {};
      return [{ item: name, copper: mostShopPrice(cost.cost * (COPPER_PER[cost.costType] ?? 1), shop.markup ?? 0), ...uses }];
    });
    if (sales.length) out.set(shop.id, sales);
  }
  return out;
}

/**
 * A line of a shop's stock list (SYS-platform-beta/automation-item-economy, `LayoutRoom.trades`): the item's name, its dearest
 * price in copper (as `KeySale`), and `never` when the line never has one to sell (`everStocked`): the shop still buys it
 * (engine `commands/shop.ts` shopBuysItem matches the stock list, not the count), but a restock can't buy one there.
 */
export interface TradeLine {
  item: string;
  copper: number;
  never?: true;
}

/**
 * Every shop's stock list by name (`TradeLine`): where a loop sells and restocks. A gang shop (type 11) is left out: it trades
 * only with its gang (engine `commands/shop.ts` GANG_SHOP). An item with no name or price in the catalogue is left out.
 */
function tradeLines(shops: readonly EngineShop[], lookups: GateLookups & ShopLookups): Map<number, TradeLine[]> {
  const out = new Map<number, TradeLine[]>();
  for (const shop of shops) {
    if (shop.shopType === 11) continue;
    const lines = (shop.items ?? []).flatMap((it) => {
      const name = lookups.itemName?.(it.itemId);
      const cost = name ? lookups.itemCost?.(it.itemId) : undefined;
      if (!name || !cost) return [];
      const copper = mostShopPrice(cost.cost * (COPPER_PER[cost.costType] ?? 1), shop.markup ?? 0);
      return [{ item: name, copper, ...(everStocked(it) ? {} : { never: true as const }) }];
    });
    if (lines.length) out.set(shop.id, lines);
  }
  return out;
}

/**
 * Each shop room's lights for sale (`LightSale`), with their dearest price; a light of no strength is left out, and so is
 * a gang shop (type 11: engine `commands/shop.ts` GANG_SHOP sells only to its gang).
 */
function lightSales(shops: readonly EngineShop[], lookups: GateLookups & ShopLookups): Map<number, LightSale[]> {
  const out = new Map<number, LightSale[]>();
  for (const shop of shops) {
    if (shop.shopType === 11) continue;
    const sales = (shop.items ?? []).flatMap((it) => {
      const light = lookups.itemLight?.(it.itemId);
      const name = light !== undefined && light > 0 ? lookups.itemName?.(it.itemId) : undefined;
      const cost = name ? lookups.itemCost?.(it.itemId) : undefined;
      if (!name || !cost || light === undefined) return [];
      return [{ item: name, copper: mostShopPrice(cost.cost * (COPPER_PER[cost.costType] ?? 1), shop.markup ?? 0), light }];
    });
    if (sales.length) out.set(shop.id, sales);
  }
  return out;
}

/** A room the minimap marks with a glyph (`Minimap.tsx` LANDMARKS). */
export type Landmark = "bank" | "shop" | "trainer" | "temple" | "square";

export interface LayoutRoom {
  map: number;
  room: number;
  name: string;
  /**
   * `destMap` is 0 for an exit within the same map. `gate`: what it takes to go through, for the route
   * search (`nav/gates.ts`); absent on an exit anyone may walk. `hidden`: the game leaves it off the room's exits line
   * until it is found (`hiddenByDefault`); the map draws it only after that (`nav/secrets.ts`). `roomMax`: the exit leads
   * into a level-capped room (roomType 2, the arenas) that refuses anyone above this level (`roomLevelCaps`).
   */
  exits: { direction: string; destRoom: number; destMap: number; exitType: number; gate?: ExitGate; hidden?: true; roomMax?: number }[];
  /** Special-command teleports out of the room (`nav/specialCommands.ts`), for the route search; absent when none. */
  commands?: LayoutCommand[];
  /** The room's own spell can hurt whoever is in it (`roomHarm`): the runner never rests here. Absent when it can't. */
  harm?: RoomHarm;
  /**
   * The room burns whoever is in it without one of these items, by a spell `harm` doesn't follow (`roomBurns`: the desert, and
   * the sunstone wristband). A player's rest reads it (SYS-platform-beta/travel-desert-rest). Absent when it doesn't.
   */
  burns?: string[];
  /** The room's own spell can move whoever is in it (`nav/roomDrift.ts`): judged per character on the way in. Absent when it can't. */
  drift?: RoomDrift;
  /** Key items the room's shop sells (`keySales`), for the runner's buy leg; absent when none. */
  sells?: KeySale[];
  /** Lights the room's shop sells (`lightSales`), for a run that buys one on the way (nav-light-buy-on-way); absent when none. */
  lights?: LightSale[];
  /**
   * Every item the room's shop stocks, by name, at its dearest (SYS-platform-beta/automation-item-economy): a shop buys only
   * what it stocks (engine `commands/shop.ts` shopBuysItem), so a loop's sell and restock trips go here. Absent when none.
   */
  trades?: TradeLine[];
  /**
   * The room's resident monster (`permNpc`) by name, only where the room has a door a key opens (travel-guarded-door-keys,
   * owner s651): the guard a key fetch fights there (`nav/keyDetour.ts` guardOffers). Absent otherwise.
   */
  guard?: string;
  /**
   * Items the room's resident monster drops (any chance above 0) that a phrase typed here needs (travel-resident-opener-drop,
   * owner s652: the king crab's claw opens `dig sand` at the Sandbar 16:287). `guard` names that monster. Absent when none.
   */
  guardItems?: string[];
  /**
   * Items a phrase typed here puts in the pack (`nav/specialCommands.ts` roomScriptItems, travel-room-script-item-source,
   * owner s652): the golden idol's `lift latch` at 16:1517. Absent when none.
   */
  scriptItems?: ScriptItem[];
  /**
   * Moves an item used up here would make (`CommandLookups.useTeleports`; SYS-platform-beta/nav-no-way-other-teleports): the potion
   * of levitation at Mossy Cave's waterfall 3:1 floats you up to 9:1009, the only way into the Catacombs past it. Owner s796
   * (`nav-levitation-potion-route`: "Travel may drink a carried potion"): a command move, `use <item>`, taken when the item is
   * carried; it uses the item up (`spends`), so the route takes it only where no walk does. Absent when none.
   */
  useMoves?: LayoutCommand[];
  /** Monsters a phrase typed here brings (`nav/specialCommands.ts` roomScriptSummons, nav-gated-loop-level-way): the Black Steel Gate 8:461's obsidian statue. Absent when none. */
  scriptSummons?: ScriptSummon[];
  /** The room's cell on the one world map (`layout3d.ts`): x east, y south, z the floor (up is +1). */
  x: number;
  y: number;
  z: number;
  mark?: Landmark;
}

/**
 * The items a room's resident monster drops (`drops`, chance above 0) that a phrase typed in the room needs carried, by name:
 * a concealed exit's opener item or its tests (`hidden` gate `open`: a type-0xc lever's para4, a script line's checkitem),
 * or a `command` gate's `carry` need.
 */
function residentOpenerItems(exits: readonly { gate?: ExitGate }[], drops: readonly { itemId: number; chance: number }[] | undefined, itemName: ((id: number) => string | undefined) | undefined): string[] {
  if (!drops?.length || !itemName) return [];
  const dropped = new Set(drops.filter((d) => d.chance > 0).map((d) => itemName(d.itemId)?.toLowerCase()).filter((n): n is string => !!n));
  const out = new Set<string>();
  const need = (item: string) => dropped.has(item.toLowerCase()) && out.add(item);
  for (const e of exits) {
    const g = e.gate;
    const needs = g?.k === "command" ? g.needs : g?.k === "hidden" ? (g.open ?? []).flatMap((o) => [...(o.item ? [{ k: "carry" as const, item: o.item, has: true }] : []), ...(o.needs ?? [])]) : [];
    for (const n of needs) if (n.k === "carry" && n.has) need(n.item);
  }
  return [...out];
}

/**
 * Engine exit direction index → name: the order of the DAT's exit slots, as the engine reads them
 * (`types/common.ts` DIRECTION_NAMES; Town Square's slot 9 leads down into the sewer).
 */
export const DIRECTIONS = ["North", "South", "East", "West", "NorthEast", "NorthWest", "SouthEast", "SouthWest", "Up", "Down"];

/** Exit types the minimap never follows (`room-tracker.ts` SKIP_EXIT_TYPES). */
export const SKIP_EXIT_TYPES = new Set([10, 12]);

/**
 * Whether the game leaves the exit off the obvious-exits line in its DAT state (engine `commands/look.ts`
 * isExitVisible / isSecretExitVisible): a hidden exit (6) until searched (para1 & 0x0c), a trap exit (9) whose para2 is
 * 2, a message guard (0x10) whose para3 isn't 0. Their live state can change in play (a search, the trap verbs, the
 * relock kick); the map follows what this character was shown (`nav/secrets.ts`).
 */
export function hiddenByDefault(exit: EngineRoom["exits"][number]): boolean {
  if (exit.type === 6) return ((exit.para1 ?? 0) & 0x0c) === 0;
  if (exit.type === 9) return exit.para2 === 2;
  if (exit.type === 0x10) return (exit.para3 ?? 0) !== 0;
  return false;
}

/** Goods shop types (`commands/shop.ts`); 7 bank, 8 trainer, 5 healer, 11/12 gang and deed shops. */
const GOODS_SHOP_TYPES = new Set([0, 1, 2, 3, 4, 10]);

/**
 * The room's landmark, from its own fields. A shop counts only in a shop room (roomType 1), as the
 * engine's LIST/BUY/DEPOSIT/TRAIN do; the Temple Healer is roomType 3, and BUY still reaches its healer.
 */
export function landmarkOf(room: EngineRoom, shopTypes: ReadonlyMap<number, number>): Landmark | undefined {
  if (room.name === "Town Square") return "square";
  const type = room.shopNum > 0 ? shopTypes.get(room.shopNum) : undefined;
  if (type === 5) return "temple";
  if (type === undefined || room.roomType !== 1) return undefined;
  if (type === 7) return "bank";
  if (type === 8) return "trainer";
  if (GOODS_SHOP_TYPES.has(type)) return "shop";
  return undefined;
}

const key = (map: number, room: number) => `${map}:${room}`;

/** What the layout build can be told and tells back. */
export interface LayoutOptions {
  /** `map:room` → area name (`nav/areas.ts` assignAreas): pieces of one area are stitched together first. */
  areas?: ReadonlyMap<string, string>;
  /** The build report (client-map.md §4.5): pieces, connectors, stretch, invariant violations. */
  onReport?: (report: LayoutReport) => void;
}

/**
 * Cells for every room (`layout3d.ts`): compass and up/down exits, cross-map ones included, minus the
 * exit types no one walks (SKIP_EXIT_TYPES). Town squares seed first.
 */
function placeRooms(rooms: readonly EngineRoom[], options: LayoutOptions): Map<string, { x: number; y: number; z: number }> {
  const keys = rooms.map((r) => key(r.mapNumber, r.roomNumber));
  const index = new Map(keys.map((k, i) => [k, i]));
  const edges: LayoutEdge[] = [];
  const seedFirst = new Set<number>();
  rooms.forEach((r, i) => {
    if (r.name === "Town Square") seedFirst.add(i);
    for (const e of r.exits) {
      if (SKIP_EXIT_TYPES.has(e.type)) continue;
      const to = index.get(key(e.destination.map, e.destination.x));
      if (to !== undefined) edges.push({ from: i, to, direction: e.direction });
    }
  });
  const out = layout3d({ keys, edges, seedFirst, area: options.areas && ((i) => options.areas!.get(keys[i])) });
  options.onReport?.(out.report);
  return new Map(keys.map((k, i) => [k, { x: out.x[i], y: out.y[i], z: out.z[i] }]));
}

/**
 * `SYS-platform-beta/nav-room-level-gate`: the rooms that refuse a mover by level, and the top level each lets in. The
 * engine's room-entry check (`commands/move.ts` checkRoomEntry, DLL `_USER_ALLOWED_IN_ROOM`) refuses a move into a
 * roomType 2 room when the mover's level is above its `maxIndex`, with no zero guard (the too-advanced refusal). Every exit move runs it, whatever the exit's type, but for a sprung trap, which ignores the answer.
 */
export function roomLevelCaps(rooms: readonly EngineRoom[]): Map<string, number> {
  return new Map(rooms.filter((r) => r.roomType === 2).map((r) => [key(r.mapNumber, r.roomNumber), r.maxIndex ?? 0]));
}

/**
 * A text exit whose phrase an earlier exit of the room takes first: the game's exit loop (`commands/textExits.ts`
 * tryTextExit, `_EXECUTE_INPUT`) walks the exits in direction order and moves through the first whose message matches,
 * so the later one is never reached by its words (Rhudaur 2:2519: "go alley" east and west, always east; the s747
 * navLoopWalk wander). Only the phrase the client types (line 1) is compared: no other room shares any line.
 */
function shadowedText(exits: readonly EngineRoom["exits"][number][], e: EngineRoom["exits"][number], look: GateLookups): ExitGate | undefined {
  if (e.type !== 0xa) return undefined;
  const phrase = look.phrase?.(e.para1 ?? 0)?.trim().toLowerCase();
  if (!phrase) return undefined;
  const first = exits.some((o) => o.type === 0xa && o.direction < e.direction && look.phrase?.(o.para1 ?? 0)?.trim().toLowerCase() === phrase);
  return first ? { k: "never", why: "another exit here answers to the same words" } : undefined;
}

export function buildRoomsLayout(
  rooms: readonly EngineRoom[],
  shops: readonly EngineShop[] = [],
  lookups: GateLookups & CommandLookups & ShopLookups = {},
  options: LayoutOptions = {},
): LayoutRoom[] {
  const shopTypes = new Map(shops.map((s) => [s.id, s.shopType]));
  const drifts = new Map(rooms.map((r) => [key(r.mapNumber, r.roomNumber), roomDrift(r.roomSpell ?? 0, lookups, r)]));
  // Room scripts' phrases that open an exit with `remoteaction` (nav-sweep-hidden-exit-not-openable), as type-0xc levers do.
  const levers = new Map(rooms.map((r) => [key(r.mapNumber, r.roomNumber), roomScriptLevers(r, lookups)]));
  const commandsOf = new Map(rooms.map((r) => [key(r.mapNumber, r.roomNumber), roomCommands(r, lookups)]));
  // What a moving room's spell, a phrase that opens an exit or a room command tests the character carries
  // (travel-door-key-shop-buy: the Warehouse Door's `use crowbar`, which the General Store 1:334 sells).
  // A cast exit whose block only tests carried items: one edge per outcome (travel-checkitem-teleport-edge, the 16:2273 idol).
  const branchesOf = new Map<string, SpellBranch[]>();
  for (const r of rooms) {
    for (const e of r.exits) {
      if (e.type !== 0x16 || !e.para2 || (e.para1 && lookups.spellMoves?.(e.para1)) || lookups.spellMoves?.(e.para2) !== "maybe") continue;
      const b = spellBranches(e.para2, lookups);
      if (b) branchesOf.set(`${r.mapNumber}:${r.roomNumber}:${e.direction}`, b);
    }
  }
  const carried = (needs: readonly CommandNeed[]) => needs.flatMap((n) => (n.k === "carry" && n.has ? [n.item.toLowerCase()] : []));
  const carry = new Set([
    ...[...drifts.values()].flatMap((d) => (d?.stay?.carry ?? []).flat().map((n) => n.toLowerCase())),
    ...[...levers.values()].flatMap((ls) => ls.flatMap((l) => carried(l.needs))),
    ...[...commandsOf.values()].flatMap((cs) => cs.flatMap((c) => carried(c.gate.needs))),
    ...[...branchesOf.values()].flatMap((bs) => bs.flatMap((b) => carried(b.needs))),
  ]);
  const sales = keySales(rooms, shops, lookups, carry);
  const lightsFor = lightSales(shops, lookups);
  const tradesFor = tradeLines(shops, lookups);
  const cells = placeRooms(rooms, options);
  const caps = roomLevelCaps(rooms);
  const remote = remoteOpeners(rooms.map((r) => ({ ...r, levers: levers.get(key(r.mapNumber, r.roomNumber)) })), lookups);
  const burnsBy = new Map<number, string[] | undefined>(); // 902 desert rooms share one spell
  const burnsOf = (spell: number) => {
    if (!burnsBy.has(spell)) burnsBy.set(spell, roomBurns(spell, lookups));
    return burnsBy.get(spell);
  };
  return rooms.map((r) => {
    const { x, y, z } = cells.get(key(r.mapNumber, r.roomNumber))!;
    const mark = landmarkOf(r, shopTypes);
    const commands = commandsOf.get(key(r.mapNumber, r.roomNumber))!;
    const harm = roomHarm(r.roomSpell ?? 0, lookups);
    const burns = harm ? undefined : burnsOf(r.roomSpell ?? 0);
    const drift = drifts.get(key(r.mapNumber, r.roomNumber));
    const sells = r.shopNum > 0 ? sales.get(r.shopNum) : undefined;
    const lights = r.shopNum > 0 ? lightsFor.get(r.shopNum) : undefined;
    const trades = r.shopNum > 0 ? tradesFor.get(r.shopNum) : undefined;
    const openers = concealedOpeners(r.mapNumber, r.roomNumber, r.exits, lookups, levers.get(key(r.mapNumber, r.roomNumber)));
    const exits = r.exits.flatMap((e) => {
      const found = shadowedText(r.exits, e, lookups) ?? exitGate(e, lookups, openers.get(e.direction), remote.get(`${r.mapNumber}:${r.roomNumber}:${e.direction}`));
      // Searching an always-dark room needs a light (nav-route-dark-search-exit).
      // The room's light on a search exit in a dark room: the route adds the traveller's sight (nav-dark-search-race-sight).
      const gate = found?.k === "hidden" && found.search && (r.lightLevel ?? 0) < 0 ? { ...found, dark: r.lightLevel! } : found;
      const roomMax = caps.get(key(e.destination.map, e.destination.x));
      const one = (g: ExitGate | undefined) => ({
        direction: DIRECTIONS[e.direction] ?? String(e.direction),
        destRoom: e.destination.x,
        destMap: e.destination.map === r.mapNumber ? 0 : e.destination.map,
        exitType: e.type,
        ...(g ? { gate: g } : {}),
        ...(hiddenByDefault(e) ? { hidden: true as const } : {}),
        ...(roomMax !== undefined ? { roomMax } : {}),
      });
      const branches = branchesOf.get(`${r.mapNumber}:${r.roomNumber}:${e.direction}`);
      if (!branches) return [one(gate)];
      return branches.map((b) => one({ k: "spell", ...(b.lands ? { lands: b.lands } : {}), ...(b.needs.length ? { needs: b.needs } : {}) }));
    });
    // travel-guarded-door-keys: a keyed door's room names its guard.
    const keyed = exits.some((e) => (e.gate?.k === "locked" || e.gate?.k === "door") && !!e.gate.key);
    // travel-resident-opener-drop: so does a room whose resident drops an item one of its phrases needs.
    const guardItems = r.permNpc ? residentOpenerItems([...exits, ...commands], lookups.monsterDrops?.(r.permNpc), lookups.itemName) : [];
    const guard = (keyed || guardItems.length > 0) && r.permNpc ? lookups.monsterName?.(r.permNpc) : undefined;
    const scriptItems = roomScriptItems(r, lookups);
    const scriptSummons = roomScriptSummons(r, lookups);
    const fixtures = new Set([...(r.placed ?? []), ...(r.roomItems ?? []).map((i) => i.itemId), ...(r.hiddenItems ?? []).map((i) => i.itemId)]);
    const useMoves = [...fixtures].flatMap((id) => lookups.useTeleports?.(id) ?? []).map((u) => ({
      destRoom: u.room, destMap: u.map === r.mapNumber ? 0 : u.map,
      gate: { k: "command" as const, phrase: `use ${u.item}`, needs: [{ k: "carry" as const, item: u.item, has: true, taken: true as const }], spends: true as const },
    }));
    return {
      map: r.mapNumber,
      room: r.roomNumber,
      name: r.name,
      exits,
      ...(commands.length ? { commands } : {}),
      ...(harm ? { harm } : {}),
      ...(burns ? { burns } : {}),
      ...(drift ? { drift } : {}),
      ...(sells ? { sells } : {}),
      ...(lights ? { lights } : {}),
      ...(trades ? { trades } : {}),
      ...(guard ? { guard } : {}),
      ...(guard && guardItems.length ? { guardItems } : {}),
      ...(scriptItems.length ? { scriptItems } : {}),
      ...(scriptSummons.length ? { scriptSummons } : {}),
      ...(useMoves.length ? { useMoves } : {}),
      x,
      y,
      z,
      ...(mark ? { mark } : {}),
    };
  });
}
