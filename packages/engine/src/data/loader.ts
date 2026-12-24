import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import type { GearLook } from "@lazarus/protocol/gearLook";
import type { RawRecord } from "@lazarus/game-model";
import type {
  ActionTemplate,
  ClassTemplate,
  GameConfig,
  GameData,
  GameMessage,
  HelpTopic,
  ItemTemplate,
  MonsterTemplate,
  RaceTemplate,
  RoomTemplate,
  ShopTemplate,
  SpawnMonster,
  SpellTemplate,
  TextBlock,
} from "../types/templates.js";
import { roomKey } from "../types/templates.js";
import { readWorldJson, worldFromJson } from "./worldDataFile.js";
import type { WorldJson } from "./worldData.js";
import { CONTENT_DB_FILE, ContentStore } from "../content/store.js";

// The BYO game data (never committed). GAME_DATA_DIR places it anywhere (SYS-platform-beta/prod-build); the default is
// packages/engine/data next to src/ or dist/.
export const dataDir = process.env.GAME_DATA_DIR
  ? resolve(process.env.GAME_DATA_DIR)
  : resolve(dirname(fileURLToPath(import.meta.url)), "../../data");

function loadJson<T>(filename: string): T {
  const content = readFileSync(resolve(dataDir, filename), "utf-8");
  return JSON.parse(content) as T;
}

/**
 * The raw content a `GameData` is built from: each kind as its JSON import file holds it (typed from @lazarus/game-model's schema.ts,
 * `RawRecord`). Two sources fill it: a JSON data folder (`readJsonContent`) and a world's `content.db` (content/store.ts,
 * ADR-0033 rule 6). An absent optional kind is `undefined`.
 */
export interface RawContent {
  races: RawRecord<"races">[];
  classes: RawRecord<"classes">[];
  monsters: RawRecord<"monsters">[];
  items: RawRecord<"items">[];
  rooms: RawRecord<"rooms">[];
  spells: RawRecord<"spells">[];
  shops?: RawRecord<"shops">[];
  messages?: RawRecord<"messages">[];
  textblocks?: RawRecord<"textblocks">[];
  actions?: RawRecord<"actions">[];
  spawnmonsters?: RawRecord<"spawnmonsters">[];
  helptopics?: RawRecord<"helptopics">[];
  maps?: RawRecord<"maps">[];
  abilitynames?: RawRecord<"abilitynames">["value"][];
  /** WCCMMUD.ini lines in file order (`loadConfig`). */
  config: [string, string][];
  /** world.json; absent = the vanilla anchors. */
  world?: WorldJson | null;
}

/** Reads a JSON data folder. A required file that is missing or bad throws; an optional one is left out. */
export function readJsonContent(dir: string): RawContent {
  const read = <T>(file: string): T => JSON.parse(readFileSync(resolve(dir, file), "utf-8")) as T;
  const optional = <T>(file: string): T | undefined => {
    try {
      return read<T>(file);
    } catch {
      return undefined; // the optional files predate the store; absent = empty (or the id fallback for abilitynames)
    }
  };
  return {
    races: read("races.json"),
    classes: read("classes.json"),
    monsters: read("monsters.json"),
    items: read("items.json"),
    rooms: read("rooms.json"),
    spells: read("spells.json"),
    shops: optional("shops.json"),
    messages: optional("messages.json"),
    textblocks: optional("textblocks.json"),
    actions: optional("actions.json"),
    spawnmonsters: optional("spawnmonsters.json"),
    helptopics: optional("helptopics.json"),
    maps: optional("maps.json"),
    abilitynames: optional("abilitynames.json"),
    config: [...loadConfig(dir).settings],
    world: readWorldJson(dir),
  };
}

/**
 * Loads a data folder. Tools and tests read the JSON folder by default. The server reads `content.db` through
 * content/serverLoad.ts `loadServerContent` (owner s564). `source: "db"` (or MMUD_CONTENT_SOURCE=db) reads
 * `<dir>/content.db` (ADR-0033 rule 6).
 */
export function loadGameData(customDataDir?: string, opts: { source?: "json" | "db" } = {}): GameData {
  const dir = customDataDir ?? dataDir;
  const source = opts.source ?? (process.env.MMUD_CONTENT_SOURCE === "db" ? "db" : "json");
  if (source === "db") {
    const file = resolve(dir, CONTENT_DB_FILE);
    if (!existsSync(file)) throw new Error(`no ${CONTENT_DB_FILE} in ${dir}: run \`pnpm content import ${dir}\` first`);
    const store = ContentStore.open(file, { readonly: true });
    try {
      return buildGameData(store.rawContent());
    } finally {
      store.close();
    }
  }
  return buildGameData(readJsonContent(dir));
}

/** Builds the engine's template maps from raw content (both sources go through here, so they build the same thing). */
export function buildGameData(raw_: RawContent): GameData {
  const races = new Map<number, RaceTemplate>();
  for (const r of raw_.races as unknown as RaceTemplate[]) {
    r.description ??= "" as never;
    races.set(r.id, r);
  }

  const classes = new Map<number, ClassTemplate>();
  for (const rec of raw_.classes) {
    const c = rec as unknown as ClassTemplate;
    (c as { hpPerLevel: number }).hpPerLevel = c.minHpPerLevel;
    c.description ??= "" as never;
    classes.set(c.id, c);
  }

  const monsters = new Map<number, MonsterTemplate>();
  for (const raw of raw_.monsters) {
    const m = raw as unknown as MonsterTemplate;
    m.moveMsg ??= 0;
    m.deathMsg ??= 0;
    m.greetTxt ??= 0;
    m.talkTxt ??= 0;
    m.descTxt ??= 0;
    m.createSpellNumber ??= 0;
    m.deathSpellNumber ??= 0;
    m.equippedArmor ??= 0;
    monsters.set(m.id, m);
  }

  const items = new Map<number, ItemTemplate>();
  for (const raw of raw_.items) {
    const i = raw as unknown as ItemTemplate;
    i.hitMsg ??= 0;
    i.missMsg ??= 0;
    items.set(i.id, i);
  }

  const rooms = new Map<string, RoomTemplate>();
  for (const raw of raw_.rooms) {
    const coords = {
      map: raw.mapNumber as number,
      x: raw.roomNumber as number,
      y: 0,
      z: 0,
    };
    const template: RoomTemplate = {
      coords,
      name: raw.name as string,
      description: raw.description as string,
      ansiMap: (raw.ansiMap as string) ?? "",
      exits: raw.exits as RoomTemplate["exits"],
      deadExits: (raw.deadExits as RoomTemplate["exits"]) ?? [],
      roomType: raw.roomType as number,
      attributes: raw.attributes as number,
      lightLevel: raw.lightLevel as number,
      shopNum: (raw.shopNum as number) ?? 0,
      minIndex: raw.minIndex as number,
      maxIndex: raw.maxIndex as number,
      maxRegen: raw.maxRegen as number,
      monsterType: raw.monsterType as number,
      numMons: raw.numMons as number,
      spawnMonsters: raw.spawnMonsters as number[],
      newSpot: raw.newSpot as boolean,
      deathRoom: (raw.deathRoom as number) ?? 0,
      exitRoom: (raw.exitRoom as number) ?? 0,
      roomItems: (raw.roomItems as RoomTemplate["roomItems"]) ?? [],
      hiddenItems: (raw.hiddenItems as RoomTemplate["roomItems"]) ?? [],
      permNpc: (raw.permNpc as number) ?? 0,
      byNumber: (raw.byNumber as number) ?? 0,
      controlRoom: (raw.controlRoom as number) ?? 0,
      areaMax: (raw.areaMax as number) ?? 0,
      regenDelay: (raw.regenDelay as number) ?? 0,
      specialCommand: (raw.specialCommand as number) ?? 0,
      roomSpell: (raw.roomSpell as number) ?? 0,
      pickTrap: (raw.pickTrap as number) ?? 0,
      placed: (raw.placed as number[]) ?? [],
      gangHouse: (raw.gangHouse as number) ?? 0,
    };
    rooms.set(roomKey(coords), template);
  }

  const spells = new Map<number, SpellTemplate>();
  for (const raw of raw_.spells) {
    const s = raw as unknown as SpellTemplate;
    s.shortName ??= "" as never;
    s.castMsgA ??= 0;
    s.castMsgB ??= 0;
    s.durationExtension ??= 0;
    spells.set(s.id, s);
  }

  const shops = new Map<number, ShopTemplate>();
  for (const raw of raw_.shops ?? []) {
    const s = raw as unknown as ShopTemplate;
    shops.set(s.id, s);
  }

  const messages = new Map<number, GameMessage>();
  for (const m of (raw_.messages ?? []) as unknown as GameMessage[]) {
    messages.set(m.id, m);
  }

  const textBlocks = new Map<number, TextBlock>();
  for (const tb of (raw_.textblocks ?? []) as unknown as TextBlock[]) {
    textBlocks.set(tb.id, tb);
  }

  const actions = new Map<string, ActionTemplate>();
  for (const a of (raw_.actions ?? []) as unknown as ActionTemplate[]) {
    if (a.name) actions.set(a.name.toLowerCase(), a);
  }

  const spawnMonsters = (raw_.spawnmonsters ?? []) as unknown as SpawnMonster[];

  const helpTopics = (raw_.helptopics ?? []) as unknown as HelpTopic[];

  const maps = new Map<string, string>();
  for (const m of (raw_.maps ?? []) as unknown as { name: string; content: string }[]) {
    maps.set(m.name.toUpperCase(), m.content);
  }

  // abilitynames.json is optional: the sysop DEBUG lines then fall back to the id
  const abilityNames = raw_.abilitynames;

  const config: GameConfig = { settings: new Map(raw_.config) };

  // world.json (optional, SYS-platform-beta/editor-world-anchors-build): the start and recall rooms and the map rules; boot stops
  // here, with its message, when an anchor room is not in rooms.json.
  const world = worldFromJson(raw_.world ?? null, rooms);

  return { races, classes, monsters, items, rooms, spells, shops, messages, textBlocks, actions, spawnMonsters, helpTopics, maps, config, abilityNames, world };
}

export function loadConfig(dataDir: string): GameConfig {
  const settings = new Map<string, string>();
  const iniPath = resolve(dataDir, "../mmud/WCCMMUD.ini");
  const altPath = resolve(dataDir, "WCCMMUD.ini");
  const configPath = existsSync(iniPath) ? iniPath : existsSync(altPath) ? altPath : null;
  if (configPath) {
    const content = readFileSync(configPath, "utf-8");
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith(";")) continue;
      const eq = trimmed.indexOf("=");
      if (eq > 0) {
        settings.set(trimmed.slice(0, eq).trim(), trimmed.slice(eq + 1).trim());
      }
    }
  }
  return { settings };
}

/**
 * The avatar gear overrides (SYS-platform-beta/avatar-gear-materials): `avatar-gear-overrides.json` beside the BYO data,
 * untracked, `{ "<item number>": { "piece": "hood", "main": "#2c2a30", ... } }`, fixing what the rules misread. Absent = none.
 */
export function loadGearOverrides(customDataDir?: string): Map<number, Partial<GearLook>> {
  const file = resolve(customDataDir ?? dataDir, "avatar-gear-overrides.json");
  const out = new Map<number, Partial<GearLook>>();
  if (!existsSync(file)) return out;
  const raw = JSON.parse(readFileSync(file, "utf-8")) as Record<string, Partial<GearLook>>;
  const ok = new Set(["piece", "mat", "main", "trim", "glow", "decal", "two"]);
  for (const [id, o] of Object.entries(raw)) {
    if (!/^\d+$/.test(id) || !o || typeof o !== "object") continue;
    out.set(Number(id), Object.fromEntries(Object.entries(o).filter(([k]) => ok.has(k))) as Partial<GearLook>);
  }
  return out;
}
