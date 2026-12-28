export type RoomCoords = {
  map: number;
  x: number;
  y: number;
  z: number;
};

export { type Direction, DIRECTION_NAMES, type DirectionName, oppositeDirection } from "../shared/directions.js";

export type RaceId = number;
export type ClassId = number;
export type MonsterId = number;
export type ItemId = number;
export type SpellId = number;
export type ShopId = number;
export type ActionId = number;

export type Gender = 0 | 1;

export interface PrimaryStats {
  str: number;
  int: number;
  wil: number;
  hea: number;
  agi: number;
  chr: number;
}

export interface AbilityEntry {
  id: number;
  value: number;
}

export const MAX_EQUIPMENT_SLOTS = 20;
export const MAX_INVENTORY_SLOTS = 100;
/** The key ring (player+0x32f, 4-byte ids; uses at +0x3f7): count byte +0x32e is always 0x32. SYS-inventory/key-ring. */
export const KEY_RING_SLOTS = 50;
export const MAX_SPELLBOOK_SLOTS = 100;
export const MAX_ACTIVE_SPELLS = 10;
export const MAX_MONSTER_SPELLS = 5;
export const MAX_MONSTER_SLOTS_PER_ROOM = 15;
export const MAX_PARTY_MEMBERS = 5;

/**
 * Room type 5 = ARENA. Combat-enabled and guilt-exempt, and `suicide`/`reroll` are refused
 * there — `_CMD_SUICIDE` checks the room type before anything else, so there is no password
 * prompt and no life spent (F-092, captured 2026-07-28).
 */
export const ARENA_ROOM_TYPE = 5;
export const MAX_SWINGS = 6;
export const MAX_ENERGY = 1000;
export const DEFAULT_DEATH_THRESHOLD = -200;

export const enum AttackType {
  Punch = 1,
  Kick = 2,
  Jumpkick = 3,
  Backstab = 4,
  Normal = 5,
  Bash = 6,
  Smash = 7,
}

export const enum AttackResult {
  Nothing = 0,
  Miss = 1,
  Hit = 2,
  Dodge = 3,
  Critical = 4,
}

export const enum CastingType {
  NonCaster = 0,
  IntPrimary = 1,
  WilPrimary = 2,
  IntWilBalanced = 3,
  ChrPrimary = 4,
  Kai = 5,
}
