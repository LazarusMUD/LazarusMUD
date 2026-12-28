import type { LayoutRoom } from "@lazarus/automation/model/stream/rooms-layout";

/**
 * `vmap=1` (vellum-map-leaf look): an invented map for the book's Map leaf. Walked: a lane of rooms, a stair up to a loft, two
 * rooms with one name ("Dusty Passage"). Not walked: a cellar down the stair, a yard past a door, a lane end; the leaf draws them
 * too (vellum-map-whole), with a door and the up/down badges; the walk is Your Trail. No game text.
 */
const room = (n: number, name: string, x: number, y: number, z: number, links: [string, number, number?][]): LayoutRoom => ({
  map: 9, room: n, name, x, y, z,
  exits: links.map(([direction, destRoom, exitType]) => ({ direction, destRoom, destMap: 0, exitType: exitType ?? 0 })),
});

export const VMAP_LAYOUT: LayoutRoom[] = [
  room(1, "Tallow Court", 0, 0, 0, [["East", 2], ["South", 4], ["West", 7]]),
  room(2, "Dusty Passage", 1, 0, 0, [["West", 1], ["East", 3]]),
  room(3, "Dusty Passage", 2, 0, 0, [["West", 2], ["Up", 5], ["Down", 6], ["North", 8, 7]]),
  room(4, "Candlewright's Row", 0, 1, 0, [["North", 1], ["South", 9]]),
  room(5, "Rafter Loft", 2, 0, 1, [["Down", 3]]),
  room(6, "Wax Cellar", 2, 0, -1, [["Up", 3]]),
  room(7, "Gutter Steps", -1, 0, 0, [["East", 1]]),
  room(8, "Chandlers' Yard", 2, -1, 0, [["South", 3, 7]]),
  room(9, "Row's End", 0, 2, 0, [["North", 4]]),
];

/** Rooms the fixture character has walked, oldest first; the last is where it stands. */
export const VMAP_WALKED = ["9:7", "9:1", "9:4", "9:1", "9:2", "9:3", "9:5", "9:3"];
export const VMAP_HERE = "9:3";

/**
 * `vmap=town` (large-map look pick, U s806b): a larger invented quarter on three floors, for the large map's pick page: lanes
 * and a court on the ground, a guildhall up a stair, cellars down it, doors, a walked trail and a running route. No game text.
 */
const DIRS: Record<string, string> = { "0,-1": "North", "0,1": "South", "1,0": "East", "-1,0": "West", "1,-1": "Northeast", "-1,-1": "Northwest", "1,1": "Southeast", "-1,1": "Southwest" };
type TownRoom = [n: number, name: string, x: number, y: number, z: number];
const TOWN_ROOMS: TownRoom[] = [
  [1, "Tallow Court", 0, 0, 0], [2, "Wick Lane", 1, 0, 0], [3, "Wick Lane", 2, 0, 0], [4, "Guild Stair", 3, 0, 0], [5, "Wick Lane", 4, 0, 0],
  [6, "Wick Lane", -1, 0, 0], [7, "Wick Lane", -2, 0, 0], [8, "Gutter Steps", -3, 0, 0], [9, "Tallow Street", 0, -1, 0], [10, "Tallow Street", 0, -2, 0],
  [11, "North Arch", 0, -3, 0], [12, "Tallow Street", 0, 1, 0], [13, "Tallow Street", 0, 2, 0], [14, "Candle Row", 0, 3, 0], [15, "Candle Row", -1, 3, 0],
  [16, "Candle Row", -2, 3, 0], [17, "Candle Row", 1, 3, 0], [18, "Candle Row", 2, 3, 0], [19, "Candle Row", 3, 3, 0], [20, "East Gate Road", 4, 1, 0],
  [21, "East Gate Road", 4, 2, 0], [22, "East Gate", 4, 3, 0], [23, "Chandler's Shop", 2, -1, 0], [24, "Wax Exchange", -2, 1, 0], [25, "Dipping House", -1, -1, 0],
  [26, "Mould Yard", -2, -1, 0], [27, "Row's End", -3, 3, 0], [28, "Ash Alley", -3, 2, 0], [29, "Ash Alley", -3, 1, 0], [30, "Lamp Yard", 1, -2, 0],
  [31, "Guildhall Landing", 3, 0, 1], [32, "Long Gallery", 4, 0, 1], [33, "Masters' Room", 3, -1, 1], [34, "Ledger Room", 4, -1, 1], [35, "Balcony", 3, 1, 1],
  [36, "Stair Foot", 3, 0, -1], [37, "Vat Cellar", 3, 1, -1], [38, "Rendering Pit", 4, 1, -1], [39, "Drain Tunnel", 2, 1, -1], [40, "Drain Tunnel", 1, 1, -1],
];
/** Links: [from, to, exitType?] (7 = a door). Each is drawn both ways. */
const TOWN_LINKS: [number, number, number?][] = [
  [1, 2], [2, 3], [3, 4], [4, 5], [1, 6], [6, 7], [7, 8], [1, 9], [9, 10], [10, 11], [1, 12], [12, 13], [13, 14], [14, 15], [15, 16], [16, 27],
  [14, 17], [17, 18], [18, 19], [19, 22], [5, 20], [20, 21], [21, 22], [3, 23, 7], [7, 24, 7], [6, 25, 7], [25, 26], [27, 28], [28, 29], [29, 8],
  [10, 30], [4, 31], [31, 32], [31, 33], [33, 34], [32, 34], [31, 35], [4, 36], [36, 37], [37, 38], [37, 39], [39, 40],
];
const townRoom = new Map(TOWN_ROOMS.map((r) => [r[0], r]));
function townExit(from: TownRoom, to: TownRoom, exitType = 0) {
  const direction = to[4] > from[4] ? "Up" : to[4] < from[4] ? "Down" : DIRS[`${to[2] - from[2]},${to[3] - from[3]}`]!;
  return { direction, destRoom: to[0], destMap: 0, exitType };
}
/** A map number no game data uses, so no real area name lands on the quarter. */
const TOWN_MAP = 9000;
export const VTOWN_LAYOUT: LayoutRoom[] = TOWN_ROOMS.map((r) => ({
  map: TOWN_MAP, room: r[0], name: r[1], x: r[2], y: r[3], z: r[4],
  exits: TOWN_LINKS.flatMap(([a, b, t]) => (a === r[0] ? [townExit(r, townRoom.get(b)!, t)] : b === r[0] ? [townExit(r, townRoom.get(a)!, t)] : [])),
}));
const k = (n: number) => `${TOWN_MAP}:${n}`;
/** Walked, oldest first; the last is where the character stands (Wick Lane, east of the court). */
export const VTOWN_WALKED = [27, 16, 15, 14, 13, 12, 1, 2].map(k);
export const VTOWN_HERE = k(2);
/** The running route ahead: along Wick Lane, past the stair, down East Gate Road to the gate. */
export const VTOWN_ROUTE = [2, 3, 4, 5, 20, 21, 22].map(k);
/** Every room of the quarter has been walked before (all rooms known); the trail is today's walk. */
export const VTOWN_VISITED = TOWN_ROOMS.map((r) => k(r[0]));
/** The quarter's area names (one per floor), for a test that stands in for `/data/nav.json`'s `roomAreas`. */
export const VTOWN_AREAS = { names: ["Chandlers' Quarter", "The Guildhall", "Under the Stair"], rooms: Object.fromEntries(TOWN_ROOMS.map((r) => [k(r[0]), r[4] === 0 ? 0 : r[4] > 0 ? 1 : 2])) };
