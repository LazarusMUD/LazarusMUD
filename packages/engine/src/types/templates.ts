import type { RawRecord } from "@lazarus/game-model";
import type { ContentDeletes } from "../content/contentDeletes.js";
import type { CastingType, ClassId, Direction, ItemId, MonsterId, RaceId, RoomCoords, SpellId } from "./common.js";
import type { WorldData } from "../data/worldData.js";

/*
 * The `GameData` templates are DERIVED from the content schema's raw record types (@lazarus/game-model `RawRecord`,
 * ADR-0033 rule 2, SYS-platform-beta/editor-schema-types-gamedata): a field, its type and its doc live in schema.ts only.
 * What a template adds over its raw record is written here, per kind:
 *   - `Filled`: optional raw fields the loader always defaults (data/loader.ts buildGameData), so the template has them.
 *   - `Loose`: fields every real record has (the import refuses one without), left optional in the template only so the
 *     synthetic templates in tests need not enumerate them.
 *   - narrowings: a field the engine reads through a named enum (`CastingType`, `Direction`, `ExitType`).
 */

type Flat<T> = { [K in keyof T]: T[K] };
/** `K` becomes required (the loader's default fills it). */
type Filled<T, K extends keyof T> = Omit<T, K> & { [P in K]-?: Exclude<T[P], undefined> };
/** `K` becomes optional (real data always has it; test literals may leave it out). */
type Loose<T, K extends keyof T> = Omit<T, K> & { [P in K]?: T[P] };

export type RaceTemplate = Flat<Filled<RawRecord<"races">, "description">>;

export type ClassTemplate = Flat<
  Omit<Filled<RawRecord<"classes">, "description">, "castingType"> & { castingType: CastingType }
>;

export type MonsterTemplate = Flat<
  Loose<
    Filled<
      RawRecord<"monsters">,
      "moveMsg" | "deathMsg" | "greetTxt" | "talkTxt" | "descTxt" | "createSpellNumber" | "deathSpellNumber"
    >,
    "physicalOrder" | "charmLvl" | "charmRes"
  >
>;
export type MonsterDrop = MonsterTemplate["drops"][number];
export type CurrencySet = MonsterTemplate["currency"];

export type ItemTemplate = Flat<
  Loose<
    Filled<RawRecord<"items">, "hitMsg" | "missMsg">,
    "readTB" | "destructMsg" | "cash" | "negate" | "level" | "hiddenDescription"
  >
>;

export const enum ExitType {
  Open = 0,
  Companion = 1,
  Locked = 2,
  KeyItem = 3,
  Toll = 4,
  Portal = 5,
  Hidden = 6,
  WoodBolted = 7,
  AddOnGated = 8, // always passes in the engine: D-007 / ADR-0008 (SYS-doors/addon-gated-exits)
  Trap = 9,
  CompanionPortal = 0xa,
  IronBolted = 0xb,
  Blocked = 0xc,
  ClassRestricted = 0xd,
  RaceRestricted = 0xe,
  LevelRestricted = 0xf,
  MessageGuard = 0x10,
  AlignmentRestricted = 0x14,
  SpellCast = 0x16,
  AbilityGated = 0x17,
  TrapSpell = 0x18,
}

type RawRoom = RawRecord<"rooms">;

export type RoomExit = Flat<Omit<RawRoom["exits"][number], "direction" | "type"> & { direction: Direction; type: ExitType }>;

/** `slot` absent = the next slot in list order; `extra` absent = 0 (synthetic rooms). */
export type RoomItemSlot = Flat<Loose<NonNullable<RawRoom["roomItems"]>[number], "slot" | "extra">>;

/**
 * A room keyed by `coords` (built from mapNumber / roomNumber; `roomKey`). The loader fills every optional field
 * (`?? 0` / `[]`); those still optional here are so for synthetic test rooms. `townSquare` / `guildHall` stay in the
 * raw record (the client reads them), not the template.
 */
export type RoomTemplate = Flat<
  Omit<
    Filled<RawRoom, "ansiMap" | "shopNum" | "deathRoom" | "exitRoom" | "roomItems">,
    "mapNumber" | "roomNumber" | "townSquare" | "guildHall" | "exits" | "deadExits" | "roomItems" | "hiddenItems"
  > & {
    coords: RoomCoords;
    exits: RoomExit[];
    deadExits?: RoomExit[];
    roomItems: RoomItemSlot[];
    hiddenItems?: RoomItemSlot[];
  }
>;

/** `descLines` is the record's two description fields (narrowed to the pair; absent in older extracts). */
export type SpellTemplate = Flat<
  Omit<
    Loose<Filled<RawRecord<"spells">, "shortName" | "castMsgA" | "castMsgB">, "abilitySlotMask">,
    "descLines"
  > & { descLines?: [string, string] }
>;

export type ShopTemplate = RawRecord<"shops">;
export type ShopItem = ShopTemplate["items"][number];
export type GameMessage = RawRecord<"messages">;
export type TextBlock = RawRecord<"textblocks">;
export type SpawnMonster = RawRecord<"spawnmonsters">;
export type ActionTemplate = Flat<Loose<RawRecord<"actions">, "flags">>;
export type HelpTopic = RawRecord<"helptopics">;

export interface GameConfig {
  settings: Map<string, string>;
}

export interface GameData {
  races: Map<RaceId, RaceTemplate>;
  classes: Map<ClassId, ClassTemplate>;
  monsters: Map<MonsterId, MonsterTemplate>;
  items: Map<ItemId, ItemTemplate>;
  rooms: Map<string, RoomTemplate>;
  spells: Map<SpellId, SpellTemplate>;
  shops: Map<number, ShopTemplate>;
  messages: Map<number, GameMessage>;
  textBlocks: Map<number, TextBlock>;
  actions: Map<string, ActionTemplate>;
  spawnMonsters: SpawnMonster[];
  helpTopics: HelpTopic[];
  maps: Map<string, string>;
  config: GameConfig;
  /** The DLL's ability-name table by id (abilitynames.json, extract-dat.py; BYO, optional): 0-187 named, 188-190 null. */
  abilityNames?: (string | null)[];
  /**
   * The world's anchors (`world.json`, data/worldData.ts): start and recall rooms, the map rules. Absent (hand-built data in
   * a test) = the vanilla literals; read it through `worldAnchors(gd)`.
   */
  world?: WorldData;
  /**
   * The server's published content (content/serverLoad.ts): its revision and the deletes history replaced, for the login
   * reconcile of saves that missed a publish (player/contentReconcile.ts). Absent = the JSON source (tools, tests, vanilla).
   */
  content?: { revision: number; deletes: ContentDeletes };
}

export function roomKey(coords: RoomCoords): string {
  return `${coords.map}:${coords.x},${coords.y},${coords.z}`;
}
