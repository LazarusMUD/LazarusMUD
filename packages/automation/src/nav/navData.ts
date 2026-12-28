import type { LearnClass } from "./searchWords.js";
import { buildRoomsLayout, type EngineRoom, type EngineShop, type LayoutRoom } from "../model/stream/rooms-layout.js";
import { buildNavCatalog, worldRoomRef, type NavCatalog, type NavInputs } from "./catalog.js";
import { assignAreas } from "./areas.js";
import { buildBuffCasts, buildBuffNames, type BuffMessage } from "./buffNames.js";
import { castSpell, type SpellJson } from "./specialCommands.js";
import { buildQuestCaps, buildQuestDetectors, buildQuestLandings } from "./questLearn.js";
import { buildLightOuts } from "./lightOut.js";
import { classLower, classWindows, type ClassSurvival } from "./classWindow.js";
import { scriptBrought } from "./spawnReach.js";
import { buildSpellIcons } from "./spellIcons.js";
import { buildRoomHurts, type RoomHurtsFile } from "./roomHurts.js";

/**
 * Where the nav data is read from: the operator's BYO game data (one engine JSON file by name, null when absent). The browser build (vite.config.ts) and the headless runner (ADR-0027, `headless/worker.ts`) both
 * read the data folder, so they lay out the same map and the same catalogue.
 */
export interface NavDataSource {
  json(name: string): unknown;
  log?(line: string): void;
  /**
   * Build progress (SYS-platform-beta/update-progress-not-clock), `done` of NAV_PROGRESS_TOTAL over the whole build: the map
   * layout is the first NAV_PROGRESS_LAYOUT (about a sixth of the time, s608), the loops one step per place after it. Called
   * from inside this synchronous build, so the engine's ready gate sees a stuck build stop moving.
   */
  progress?(step: NavProgressStep, done: number, total: number): void;
}

export type NavProgressStep = "layout" | "catalogue";
export const NAV_PROGRESS_TOTAL = 1000;
const NAV_PROGRESS_LAYOUT = 200;

/**
 * The minimap room graph and the travel catalogue built from the game data (no fs here: the caller reads), or null
 * without `rooms.json`. `hurts` is for the bots' runner on the server and never sent to a page (roomHurts.ts). Game content is never committed (CLAUDE.md).
 */
export function buildNavData(src: NavDataSource): { layout: LayoutRoom[]; nav: NavCatalog; hurts: RoomHurtsFile } | null {
  const readData = <T,>(name: string, fallback: T): T => (src.json(name) as T | null) ?? fallback;
  const names = (file: string, field: string) =>
    new Map(readData<Record<string, unknown>[]>(file, []).map((x) => [x.id as number, x[field] as string]));
  const rooms = readData<(EngineRoom & NavInputs["rooms"][number])[] | null>("rooms.json", null);
  if (!rooms) return null;
  // Shops only mark landmarks; without them the map still lays out.
  const shops = readData<EngineShop[]>("shops.json", []);
  const [cls, race, item, msg] = [names("classes.json", "name"), names("races.json", "name"), names("items.json", "name"), names("messages.json", "line1")];
  const spells = new Map(readData<SpellMoves[]>("spells.json", []).map((s) => [s.id, spellMoves(s)]));
  const maps = readData("maps.json", []);
  // The special-command moves (nav/specialCommands.ts): the room scripts, the fixtures they test, the monsters they name.
  const blocks = new Map(readData<{ id: number; text: string; partTexts?: string[]; linkTo?: number }[]>("textblocks.json", []).map((b) => [b.id, b]));
  const fixed = new Set(readData<{ id: number; gettable?: boolean }[]>("items.json", []).filter((i) => i.gettable === false).map((i) => i.id));
  // Fixtures a script takes away (`clearitem`): a room spell line shut until then (roomDrift.ts DriftRule.cleared).
  const cleared = new Set([...blocks.values()].flatMap((b) => [...b.text.matchAll(/(?:^|:)\s*clearitem\s+(\d+)/gim)].map((m) => Number(m[1]))));
  const monster = names("monsters.json", "name");
  // travel-resident-opener-drop: a room's resident monster that drops what a phrase typed there needs (rooms-layout.ts guardItems).
  const drops = new Map(readData<{ id: number; drops?: { itemId: number; chance: number }[] }[]>("monsters.json", []).map((m) => [m.id, m.drops ?? []]));
  const castSpells = new Map(readData<SpellJson[]>("spells.json", []).map((s) => [s.id, castSpell(s)]));
  // Key items' prices, for the shops' key-item stock (rooms-layout.ts keySales, key-item-auto-buy).
  // Their uses too: a one-use room ticket is named once a pass in a party's bill (party-key-items-counts).
  const costs = new Map(readData<{ id: number; cost?: number; costType?: number; uses?: number }[]>("items.json", []).map((i) => [i.id, { cost: i.cost ?? 0, costType: i.costType ?? 0, ...(i.uses !== undefined ? { uses: i.uses } : {}) }]));
  // Lights (type 6) and their ability 54, for the shops' lights (rooms-layout.ts lightSales, nav-light-buy-on-way).
  const lights = new Map(readData<{ id: number; type?: number; abilities?: { id: number; value: number }[] }[]>("items.json", [])
    .filter((i) => i.type === 6).map((i) => [i.id, i.abilities?.find((a) => a.id === 54)?.value ?? 0]));
  // Keys (item type 7), for a door's key (gates.ts exitGate `key`, travel-route-keys).
  const keys = new Set(readData<{ id: number; type?: number }[]>("items.json", []).filter((i) => i.type === 7).map((i) => i.id));
  // An item used up in a room with a fixture its spell tests, then moves you (rooms-layout.ts useMoves): the potion of levitation.
  const spellBlocks = new Map(readData<{ id: number; abilities?: { id: number; value: number }[] }[]>("spells.json", []).map((s) => [s.id, s.abilities?.find((a) => a.id === 148)?.value ?? 0]));
  const useTeleports = new Map<number, { item: string; map: number; room: number }[]>();
  for (const it of readData<{ id: number; name: string; abilities?: { id: number; value: number }[] }[]>("items.json", [])) {
    for (const a of it.abilities ?? []) {
      const block = a.id === 43 ? blocks.get(spellBlocks.get(a.value) ?? 0) : undefined;
      for (const line of block?.text.split("\n") ?? []) {
        const fixture = /(?:^|:)\s*roomitem\s+(\d+)/i.exec(line);
        const to = /(?:^|:)\s*teleport\s+(\d+)\s+(\d+)/i.exec(line);
        if (!fixture || !to) continue;
        const id = Number(fixture[1]);
        useTeleports.set(id, [...(useTeleports.get(id) ?? []), { item: it.name, map: Number(to[2]), room: Number(to[1]) }]);
      }
    }
  }
  const npcs = new Map(readData<{ id: number; name: string; greetTxt: number }[]>("monsters.json", []).map((m) => [m.id, { name: m.name, greetTxt: m.greetTxt }]));
  // nav-judge-rune-152: the most the data can give a quest ability, so a testability reads as passing once it is known held.
  const questCaps = buildQuestCaps([...blocks.values()], readData("spells.json", []), [...readData("items.json", []), ...readData("races.json", []), ...readData("classes.json", [])]);
  src.progress?.("layout", 0, NAV_PROGRESS_TOTAL);
  const layout: LayoutRoom[] = buildRoomsLayout(rooms, shops, {
    className: (i) => cls.get(i), raceName: (i) => race.get(i), itemName: (i) => item.get(i), phrase: (i) => msg.get(i),
    keyName: (i) => (keys.has(i) ? item.get(i) : undefined),
    spellMoves: (i) => spells.get(i),
    classList: () => [...cls].map(([id, name]) => ({ id, name })),
    useTeleports: (i) => useTeleports.get(i) ?? [],
    questCap: (i) => questCaps[i],
    textBlock: (i) => blocks.get(i), fixed: (i) => fixed.has(i), cleared: (i) => cleared.has(i), monsterName: (i) => monster.get(i),
    monsterDrops: (i) => drops.get(i),
    spell: (i) => castSpells.get(i),
    npc: (i) => npcs.get(i),
    itemCost: (i) => costs.get(i),
    itemLight: (i) => lights.get(i),
  }, {
    areas: assignAreas(rooms, maps).areas,
    // client-map.md §4.5: the build says how the world was stitched; the invariant counts must be 0.
    onReport: (r) => src.log?.(`[nav-data] map: ${r.rooms} rooms, ${r.pieces} pieces, ${r.connectors} connectors (stretch ${r.stretch}), violations: ${r.sharedCells} shared cells, ${r.brokenPairs} broken pairs`),
  });
  // world.json (the engine's, optional): the start and recall rooms ride in nav.json (SYS-platform-beta/editor-world-anchors-build).
  const world = src.json("world.json");
  // client-class-gates-by-id: the world's class list, so the client reads its character's class id from the name it prints.
  const classRecords = readData<(ClassSurvival & LearnClass & { id: number; name: string })[]>("classes.json", []);
  const nav = buildNavCatalog(layout, {
    rooms, shops, maps, classNames: cls, classes: classRecords,
    start: worldRoomRef(world, "startRoom"), recall: worldRoomRef(world, "recallRoom"),
    monsters: readData("monsters.json", []), spawns: readData("spawnmonsters.json", []),
    spells: readData("spells.json", []),
    scripted: scriptBrought([...blocks.values()].flatMap((b) => [b.text, ...(b.partTexts ?? [])])),
    items: readData("items.json", []),
    onLoopsProgress: (done, total) => src.progress?.("catalogue",
      NAV_PROGRESS_LAYOUT + Math.floor(((NAV_PROGRESS_TOTAL - NAV_PROGRESS_LAYOUT) * done) / Math.max(total, 1)), NAV_PROGRESS_TOTAL),
  });
  // party-spell-short-names: st line -> short name, for lines one spell prints.
  const messages = new Map(readData<(BuffMessage & { id: number })[]>("messages.json", []).map((m) => [m.id, m]));
  const buff = buildBuffNames(readData("spells.json", []), (i) => messages.get(i)?.line3);
  // party-buff-names-from-casts: the cast lines the client learns a buff's spell from, and each line's possible spells.
  const casts = buildBuffCasts(readData("spells.json", []), (i) => messages.get(i));
  // nav-quest-step-earned: the lines the game prints only once a quest stage is reached, for the stream to learn from.
  const questDetectors = buildQuestDetectors(readData("textblocks.json", []), readData("messages.json", []));
  // nav-quest-darkwood-landing: the rooms only a reached stage lands you in, straight from the phrase's room.
  const questLandings = buildQuestLandings(readData("textblocks.json", []), rooms ?? [], readData("spells.json", []));
  // runner-burnout-phantom-lamp: the line each light prints when it burns out, so the stream drops it from the pack at once.
  const lightOuts = buildLightOuts(readData("items.json", []), readData("messages.json", []));
  // client-spell-icon-from-world: the Action Bar icons the world's spells name (the editor's spells.icon).
  const spellIcons = buildSpellIcons(readData("spells.json", []));
  const hurts = buildRoomHurts({
    rooms, spells: readData("spells.json", []), items: readData("items.json", []), races: readData("races.json", []),
  }, { textBlock: (i) => blocks.get(i), itemName: (i) => item.get(i), spell: (i) => castSpells.get(i) });
  const classes = classRecords.filter((c) => Number.isInteger(c.id) && typeof c.name === "string").map((c) => ({ id: c.id, name: c.name }));
  return { layout, hurts, nav: { ...nav, classes, classWindows: classWindows(classRecords), classLower: classLower(classRecords), buffNames: buff.short, buffFullNames: buff.full, buffCasts: casts.casts, buffCandidates: casts.candidates, questDetectors, questLandings, lightOuts, spellIcons } };
}

type SpellMoves = { id: number; abilities: { id: number; value: number }[]; min: number; max: number; spellType: number };
/**
 * Where a spell moves its target (`nav/gates.ts` spellMoves), from its abilities as `world/roomCast.ts` runs them:
 * 140 (room) with 141 (map) teleports there; a 148 text block may move you anywhere. A 0 value is the cast's roll over
 * [min, max], one room only when min = max and spell types 0-2's resist modifier doesn't scale it (1257 "gloomy
 * teleport" rolls 633-656; 1335 "hallway teleport" is 2982).
 */
export function spellMoves(spell: SpellMoves): { map: number; room: number } | "maybe" | undefined {
  const value = (id: number) => spell.abilities.find((a) => a.id === id)?.value;
  const rolled = spell.min === spell.max && (spell.spellType < 0 || spell.spellType > 2) ? spell.min : null;
  const [room, map] = [value(140), value(141)].map((v) => (v === 0 ? rolled : v));
  if (value(148) !== undefined || room === null || map === null) return "maybe";
  return room !== undefined && map !== undefined && room !== 0 && map !== 0 ? { map, room } : undefined;
}

