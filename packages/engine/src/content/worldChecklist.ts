/**
 * The World Checklist (SYS-platform-beta/editor-world-lifecycle, owner pick 3f): what a world needs to be played, worked out
 * from its records only. Advice for the builder: it never blocks a publish. The lines are the smallest playable world of
 * `mmud/docs/ideas/editor-hardcoded-ids-audit.md` §4; each test is the one the engine makes in play (cited per line).
 */
import { roomId } from "@lazarus/game-model";
import type { ContentKind } from "@lazarus/game-model";
import { ljnsame } from "../commands/items.js";
import { classCreatable } from "../net/creation.js";
import { VANILLA_WORLD } from "../data/worldData.js";
import { exitTargets, newCharacters, reachFrom, roomKey, walkWorld } from "./exitReach.js";

export type ChecklistKey = "startRoom" | "temple" | "bank" | "trainer" | "shop" | "huntingLoop" | "raceAndClass" | "help";

export interface ChecklistLine {
  key: ChecklistKey;
  /** The line's words (client style guide glossary). */
  label: string;
  met: boolean;
  /** When met: the record that meets it (a room's name); when not: what is missing, in a few words. */
  detail?: string;
  /** The record to open for the line: met = the one that meets it. */
  open?: { kind: ContentKind; id: string };
  /** A sentence on what the line checks, or a fact that goes with it, where the line alone could mislead. */
  help?: string;
  /** Make One opens a new record of this kind. */
  make: ContentKind;
}

/** The records the checklist reads: `store.all` of a content store, or the would-be world of a draft. */
export type RecordsOf = (kind: ContentKind) => Record<string, unknown>[];

type Rec = Record<string, unknown>;
const num = (v: unknown): number => (typeof v === "number" ? v : 0);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** A world.json anchor ("1:2140") as a room id, else the vanilla literal (data/worldData.ts `worldAnchors`). */
export function anchor(world: Rec | undefined, field: "startRoom" | "recallRoom"): string {
  const m = /^\s*(\d+)\s*:\s*(\d+)\s*$/.exec(str(world?.[field]));
  if (m) return roomId(Number(m[1]), Number(m[2]));
  const c = VANILLA_WORLD[field];
  return roomId(c.map, c.x);
}

/** A shop the room serves: `getShop` (commands/shop.ts) needs roomType 1 and a shop number that names a shop. */
export const shopOfRoom = (shops: ReadonlyMap<number, Rec>) => (r: Rec): Rec | undefined =>
  num(r.roomType) === 1 && num(r.shopNum) > 0 ? shops.get(num(r.shopNum)) : undefined;

/**
 * Can the room make a monster (world/generate.ts gates): maxRegen above 0; byNumber naming a monster, or maxIndex above 0
 * with a monster of the room's group inside minIndex..maxIndex.
 */
export const spawnTest = (monsters: readonly Rec[]) => (r: Rec): boolean => {
  if (num(r.maxRegen) <= 0) return false;
  const fixed = num(r.byNumber);
  if (fixed > 0) return monsters.some((m) => num(m.id) === fixed);
  const lo = num(r.minIndex), hi = num(r.maxIndex);
  return hi > 0 && monsters.some((m) => num(m.group) === num(r.monsterType) && (lo === 0 || lo <= num(m.index)) && num(m.index) <= hi);
};

export function worldChecklist(records: RecordsOf): ChecklistLine[] {
  const rooms = records("rooms");
  const walk = walkWorld(records);
  const { byId } = walk;
  const shops = new Map(records("shops").map((s) => [num(s.id), s]));
  const world = records("world")[0];
  const races = records("races");
  const classes = records("classes");
  const monsters = records("monsters");
  const topics = records("helptopics").filter((t) => str(t.keywords) !== "__index__");
  const roomLine = (r: Rec) => ({ detail: str(r.name), open: { kind: "rooms" as const, id: roomKey(r) } });

  const shopOf = shopOfRoom(shops);
  const roomWithShop = (test: (s: Rec) => boolean) => rooms.find((r) => { const s = shopOf(r); return s !== undefined && test(s); });

  const lines: ChecklistLine[] = [];

  // 1. Start room: worldAnchors' startRoom names a room (data/worldData.ts checkWorldAnchors).
  const start = byId.get(anchor(world, "startRoom"));
  lines.push({ key: "startRoom", label: "A start room", met: !!start, make: rooms.length ? "world" : "rooms",
    ...(start ? roomLine(start) : rooms.length ? { detail: "Set the start room in World", open: { kind: "world", id: "world" } } : {}) });

  // 2. A healer: a room that sells healing, as getShop (commands/shop.ts) needs it: roomType 1 and a shop of type 5 (_BUY_ITEM
  // buyInShop), anywhere in the world: the recall room need not be one (vanilla's is not: 1:2189 is room type 3). The help
  // reads the same met or not, in the form's own words (game-model fieldTables: shop type 5 Hospital, room type 1 Shop). A recall room
  // that does not exist is checkWorldAnchors' to refuse (data/worldData.ts; content/check.ts shows it in Problems).
  const healer = roomWithShop((s) => num(s.shopType) === 5);
  lines.push({ key: "temple", label: "A healer", met: !!healer, make: "shops",
    help: "A healer sells healing and a cure for poison. To add one, make a shop and set its Shop Type to Hospital. Then pick a room, set its Room Type to Shop, and put the shop's number in its Shop Number. Use any room that isn't a shop already.",
    ...(healer ? roomLine(healer) : {}) });

  // 3-4. Bank (type 7: commands/bank.ts, list's banking block) and trainer (type 8: commands/train.ts).
  const bank = roomWithShop((s) => num(s.shopType) === 7);
  lines.push({ key: "bank", label: "A bank", met: !!bank, make: "shops", ...(bank ? roomLine(bank) : {}) });
  const trainer = roomWithShop((s) => num(s.shopType) === 8);
  lines.push({ key: "trainer", label: "A trainer", met: !!trainer, make: "shops", ...(trainer ? roomLine(trainer) : {}) });

  // 5. A shop: a goods shop (not healer, bank or trainer) with at least one stock line.
  const shop = roomWithShop((s) => ![5, 7, 8].includes(num(s.shopType)) && ((s.items as Rec[] | undefined) ?? []).some((i) => num(i.itemId) > 0));
  lines.push({ key: "shop", label: "A shop", met: !!shop, make: "shops", ...(shop ? roomLine(shop) : {}) });

  // 6. A short hunting loop: 3+ rooms that can make a monster (spawnTest), joined by exits every new character gets through, and
  // reached the same way from the start room (exitReach.ts, on the engine's own exit tests).
  const canSpawn = spawnTest(monsters);
  const who = newCharacters(records);
  const reach = start ? reachFrom(walk, roomKey(start), who) : new Set<string>();
  const spawn = new Set([...reach].filter((id) => canSpawn(byId.get(id)!)));
  // joined either way: rooms with a one-way exit still make a walk
  const near = new Map<string, string[]>([...spawn].map((id) => [id, [] as string[]]));
  for (const id of spawn) for (const t of exitTargets(walk, byId.get(id)!, who)) if (spawn.has(t)) { near.get(id)!.push(t); near.get(t)!.push(id); }
  let loop: string[] = [];
  const seen = new Set<string>();
  for (const id of spawn) {
    if (seen.has(id)) continue;
    const group: string[] = [];
    const todo = [id];
    while (todo.length) {
      const at = todo.pop()!;
      if (seen.has(at)) continue;
      seen.add(at);
      group.push(at);
      for (const t of near.get(at)!) if (!seen.has(t)) todo.push(t);
    }
    if (group.length > loop.length) loop = group;
    if (loop.length >= 3) break; // the nearest one to the start room
  }
  const loopMet = loop.length >= 3;
  const first = loopMet ? byId.get(loop[0]!) : undefined;
  lines.push({ key: "huntingLoop", label: "A short hunting loop", met: loopMet, make: "rooms",
    help: "Three or more rooms where monsters appear, joined by exits, that every new character can get to from the start room. A door they can bash and an exit they can find by searching count; an exit that needs a key, a toll or a higher level does not.",
    ...(first ? roomLine(first) : { detail: spawn.size ? `${spawn.size} of 3 rooms with monsters` : undefined }) });

  // 7. A race and a class: the creation wizard offers creatable classes only (net/creation.ts classCreatable).
  const cls = classes.find((c) => classCreatable({ id: num(c.id), ...(typeof c.creatable === "boolean" ? { creatable: c.creatable } : {}) }));
  const raceMet = races.length > 0 && !!cls;
  lines.push({ key: "raceAndClass", label: "A race and a class", met: raceMet, make: races.length ? "classes" : "races",
    ...(raceMet ? { detail: `${str(races[0]!.name)}, ${str(cls!.name)}` } : {}) });

  // 8. Help for each race and class: vanilla's `? <name>` page, the first topic whose string ljnsame()s the name
  // (data/creationHelpPages.ts findHelpTopic).
  const named = [...races, ...classes].map((r) => str(r.name)).filter(Boolean);
  const missing = named.filter((n) => !topics.some((t) => ljnsame(n, str(t.keywords))));
  const helpMet = named.length > 0 && missing.length === 0;
  lines.push({ key: "help", label: "Help for each race and class", met: helpMet, make: "helptopics",
    ...(missing.length ? { detail: `None yet for ${missing.slice(0, 3).join(", ")}${missing.length > 3 ? ` and ${missing.length - 3} more` : ""}` } : {}) });

  for (const l of lines) if (l.detail === undefined) delete l.detail;
  return lines;
}
