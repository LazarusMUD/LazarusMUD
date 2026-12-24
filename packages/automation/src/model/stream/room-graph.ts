import type { KeySale, Landmark, LayoutRoom, LightSale, TradeLine } from "./rooms-layout.js";
import { fetchGameData } from "../gameData.js";
import type { ExitGate } from "../../nav/gates.js";
import type { RoomHarm, ScriptItem } from "../../nav/specialCommands.js";
import type { RoomDrift } from "../../nav/roomDrift.js";

export interface RoomExit {
  direction: string;
  destRoom: number;
  destMap: number;
  exitType: number;
  destKey: string;
  /** What it takes to go through (`nav/gates.ts`); absent on an exit anyone may walk. */
  gate?: ExitGate;
  /** Left off the room's exits line until found (`rooms-layout.ts` hiddenByDefault); the map waits for it (`nav/secrets.ts`). */
  hidden?: true;
  /** Leads into a level-capped room that refuses anyone above this level (`rooms-layout.ts` roomLevelCaps). */
  roomMax?: number;
  /** The room it lands in moves whoever is there (`RoomNode.drift`), set after the build: judged per character (`nav/route.ts`). */
  drift?: RoomDrift;
}

export interface RoomNode {
  map: number;
  room: number;
  name: string;
  exits: RoomExit[];
  key: string;
  /** The room's cell on the one world map (`rooms-layout.ts`, `layout3d.ts`) and its landmark. */
  x: number;
  y: number;
  z: number;
  mark?: Landmark;
  /**
   * Special-command moves out of the room (`nav/specialCommands.ts`): typed phrases that teleport, kept off `exits` (they
   * are no exit the room shows or the map draws). The route search takes them (`movesOf`).
   */
  commands?: RoomExit[];
  /** The room's own spell can hurt whoever is in it (`rooms-layout.ts` harm): the runner rests elsewhere (`nav/travel.ts`). */
  harm?: RoomHarm;
  /** The items that spare a character from the room's own burning (`rooms-layout.ts` burns): without one the runner rests elsewhere. */
  burns?: readonly string[];
  /** The room's own spell can move whoever is in it (`nav/roomDrift.ts`): the route judges it per character on the way in. */
  drift?: RoomDrift;
  /** Key items the room's shop sells, at their dearest (`rooms-layout.ts` keySales): the runner's buy leg. */
  sells?: readonly KeySale[];
  /** Lights the room's shop sells (`rooms-layout.ts` lightSales): a run's light buy (nav-light-buy-on-way). */
  lights?: readonly LightSale[];
  /** Every item the room's shop stocks, by name, at its dearest (`rooms-layout.ts` trades): where a loop sells and restocks (automation-item-economy). */
  trades?: readonly TradeLine[];
  /** The resident monster of a room with a keyed door (`rooms-layout.ts` guard): a key fetch fights it (travel-guarded-door-keys). */
  guard?: string;
  /** Items that guard drops which a phrase typed in its room needs (`rooms-layout.ts` guardItems, travel-resident-opener-drop). */
  guardItems?: string[];
  /** Items a phrase typed here puts in the pack (`rooms-layout.ts` scriptItems, travel-room-script-item-source). */
  scriptItems?: ScriptItem[];
  /** Moves an item used up here would make (`rooms-layout.ts` useMoves); also in `commands`, so a route takes them like any phrase. */
  useMoves?: RoomExit[];
}

/** Every move out of a room the route search may take: its exits, then its special commands. */
export function movesOf(room: RoomNode): readonly RoomExit[] {
  return room.commands ? [...room.exits, ...room.commands] : room.exits;
}

export interface RoomGraph {
  rooms: Map<string, RoomNode>;
  nameIndex: Map<string, string[]>;
  /** Each floor's rooms (by z), so the map pans over the fixed layout instead of walking the graph. */
  floors: Map<number, RoomNode[]>;
}

export function roomKey(map: number, room: number): string {
  return `${map}:${room}`;
}

export async function loadRoomGraph(): Promise<RoomGraph> {
  // Built by the game server from the operator's BYO data (gameData.ts); absent without it: no minimap then.
  return buildRoomGraph(await fetchGameData<LayoutRoom[]>("/data/rooms-layout.json", []));
}

/**
 * The room a move through the exit ends in: its own room, or where its spell teleports you (a type-0x16 exit,
 * `nav/gates.ts`). The minimap draws `destKey`; routes and walked paths follow this.
 */
export function exitLands(exit: RoomExit): string {
  const lands = exit.gate?.k === "spell" ? exit.gate.lands : undefined;
  return lands ? roomKey(lands.map, lands.room) : exit.destKey;
}

export function buildRoomGraph(data: readonly LayoutRoom[]): RoomGraph {
  const rooms = new Map<string, RoomNode>();
  const nameIndex = new Map<string, string[]>();
  const floors = new Map<number, RoomNode[]>();

  for (const raw of data) {
    const key = roomKey(raw.map, raw.room);
    const exits: RoomExit[] = raw.exits.map((e) => ({
      ...e,
      destKey: roomKey(e.destMap === 0 ? raw.map : e.destMap, e.destRoom),
    }));
    const { x, y, z, mark } = raw;
    const node: RoomNode = { map: raw.map, room: raw.room, name: raw.name, exits, key, x, y, z, mark };
    if (raw.commands?.length) {
      node.commands = raw.commands.map((c) => ({
        direction: "special", destRoom: c.destRoom, destMap: c.destMap, exitType: -1, gate: c.gate,
        destKey: roomKey(c.destMap === 0 ? raw.map : c.destMap, c.destRoom),
      }));
    }
    if (raw.harm) node.harm = raw.harm;
    if (raw.burns) node.burns = raw.burns;
    if (raw.drift) node.drift = raw.drift;
    if (raw.sells) node.sells = raw.sells;
    if (raw.lights) node.lights = raw.lights;
    if (raw.trades) node.trades = raw.trades;
    if (raw.guard) node.guard = raw.guard;
    if (raw.guardItems) node.guardItems = raw.guardItems;
    if (raw.scriptItems) node.scriptItems = raw.scriptItems;
    if (raw.useMoves) {
      node.useMoves = raw.useMoves.map((c) => ({
        direction: "special", destRoom: c.destRoom, destMap: c.destMap, exitType: -1, gate: c.gate,
        destKey: roomKey(c.destMap === 0 ? raw.map : c.destMap, c.destRoom),
      }));
      node.commands = [...(node.commands ?? []), ...node.useMoves];
    }
    rooms.set(key, node);
    const floor = floors.get(z);
    if (floor) floor.push(node);
    else floors.set(z, [node]);

    const nameKey = raw.name.toLowerCase();
    const existing = nameIndex.get(nameKey);
    if (existing) {
      existing.push(key);
    } else {
      nameIndex.set(nameKey, [key]);
    }
  }

  // Each move into a moving room carries that room's drift (where a spell exit lands, not where it points).
  for (const node of rooms.values()) {
    for (const exit of movesOf(node)) {
      const drift = rooms.get(exitLands(exit))?.drift;
      if (drift) exit.drift = drift;
    }
  }

  return { rooms, nameIndex, floors };
}
