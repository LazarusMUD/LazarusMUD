import { CRIT_WORDS } from "@lazarus/game-model";
import type { RoomCoords } from "../types/common.js";
import { roomKey } from "../types/templates.js";

/**
 * The world's anchors (SYS-platform-beta/editor-world-anchors-build, design in docs/ideas/editor-hardcoded-ids-audit.md section 6):
 * the rooms and map rules the engine used to hold as vanilla literals. They belong to the world, not to the server's settings, so
 * a world folder carries them in an optional `world.json`. A missing file or a missing field is today's vanilla literal, so the
 * vanilla world needs no file and every diff stays empty. Room fields are "map:room" strings.
 *
 * No Node imports here: the web client's bundle reaches this file (quests/script.ts -> ... -> quests/host.ts). Reading the file is
 * `worldDataFile.ts`.
 */

/** The `world.json` shape (every field optional). */
export interface WorldJson {
  startRoom?: string;
  recallRoom?: string;
  evilRecallRoom?: string;
  /** null = no fallback room for a combat death's unplaced items. */
  deathDropRoom?: string | null;
  tournamentStartRoom?: string;
  disabledMaps?: number[];
  maxMap?: number;
  /** The creation form's hair lengths, first = no hair (SYS-platform-beta/appearance-words-editable). Absent or empty = the game text's list. */
  hairLengths?: string[];
  /** The hair colours. Absent or empty = the game text's list. */
  hairColors?: string[];
  /** The eye colours. Absent or empty = the game text's list. */
  eyeColors?: string[];
  /** The word before a critical hit's verb, one of game-model CRIT_WORDS (example-crit-word-pick). Absent = the game text's line. */
  critWord?: string;
}

/** The world's appearance lists; null = the game text's list (the vanilla words, `player/appearance.ts`). */
export interface WorldAppearance {
  hairLength: readonly string[] | null;
  hairColor: readonly string[] | null;
  eyeColor: readonly string[] | null;
}

/** Most words in one appearance list, and longest word (ours: a choice list, not a DLL buffer; ADR-0021). */
export const APPEARANCE_LIST_MAX = 32;
export const APPEARANCE_WORD_MAX = 20;

/** The resolved anchors. */
export interface WorldData {
  /** A new character's room; the last-resort respawn (DLL default: map 1 room 2140). */
  startRoom: RoomCoords;
  /** Good/neutral death, stats-reset and rebirth room (0058: map 1 room 2189). */
  recallRoom: RoomCoords;
  /** The same for evil points over 39 (005c: map 1 room 142). */
  evilRecallRoom: RoomCoords;
  /** Where a combat death's items with no other room are tried (map 1 room 164); null = none. */
  deathDropRoom: RoomCoords | null;
  /** Tournament play's start for a character not seen since the nightly cleanup (: map 1 room 0xE0). */
  tournamentStartRoom: RoomCoords;
  /** Map numbers always refuses (4 and 13). */
  disabledMaps: readonly number[];
  /** The highest map number it accepts (18). */
  maxMap: number;
  /** The creation form's hair and eye words (all null in vanilla: the game text's lists). */
  appearance: WorldAppearance;
  /** The critical hit word (null in vanilla: the game text's line). */
  critWord: string | null;
}

const at = (map: number, x: number): RoomCoords => ({ map, x, y: 0, z: 0 });

/** Today's literals: the vanilla world's anchors. */
export const VANILLA_WORLD: WorldData = Object.freeze({
  startRoom: Object.freeze(at(1, 2140)),
  recallRoom: Object.freeze(at(1, 2189)),
  evilRecallRoom: Object.freeze(at(1, 142)),
  deathDropRoom: Object.freeze(at(1, 164)),
  tournamentStartRoom: Object.freeze(at(1, 0xe0)),
  disabledMaps: Object.freeze([4, 13]),
  maxMap: 18,
  appearance: Object.freeze({ hairLength: null, hairColor: null, eyeColor: null }),
  critWord: null,
});

/** The ways `world.json` can be wrong: boot stops on one with its message. */
export class WorldDataError extends Error {}

/** "1:2140" -> its coordinates; throws on anything else. */
export function parseRoomRef(field: string, v: unknown): RoomCoords {
  const m = typeof v === "string" ? /^\s*(\d+)\s*:\s*(\d+)\s*$/.exec(v) : null;
  if (!m) throw new WorldDataError(`world.json: ${field} must be a "map:room" string such as "1:2140", got ${JSON.stringify(v)}`);
  return at(Number(m[1]), Number(m[2]));
}

/**
 * One appearance list: absent or empty = null (the game text's list). The engine stores the chosen WORD on the character and
 * finds it again by its place in the list, so the words must be distinct (case ignored), short, one line each.
 */
function appearanceList(field: string, v: unknown): readonly string[] | null {
  if (v === undefined || v === null) return null;
  if (!Array.isArray(v)) throw new WorldDataError(`world.json: ${field} must be a list of words`);
  if (v.length === 0) return null;
  if (v.length > APPEARANCE_LIST_MAX) throw new WorldDataError(`world.json: ${field} holds ${v.length} words; the most is ${APPEARANCE_LIST_MAX}`);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of v) {
    const word = typeof w === "string" ? w.trim() : "";
    // eslint-disable-next-line no-control-regex
    if (!word || word.length > APPEARANCE_WORD_MAX || /[\x00-\x1f\x7f]/.test(word)) {
      throw new WorldDataError(`world.json: every word in ${field} must be 1 to ${APPEARANCE_WORD_MAX} characters on one line, got ${JSON.stringify(w)}`);
    }
    const key = word.toLowerCase();
    if (seen.has(key)) throw new WorldDataError(`world.json: ${field} lists "${word}" twice`);
    seen.add(key);
    out.push(word);
  }
  return Object.freeze(out);
}

/** A `world.json` object resolved over the vanilla defaults. Throws a WorldDataError on a field of the wrong shape. */
export function resolveWorld(raw: WorldJson | null | undefined): WorldData {
  if (raw !== null && raw !== undefined && (typeof raw !== "object" || Array.isArray(raw))) throw new WorldDataError("world.json must be a JSON object");
  const j: WorldJson = raw ?? {};
  const room = (field: keyof WorldJson, dflt: RoomCoords): RoomCoords => (j[field] === undefined ? { ...dflt } : parseRoomRef(field, j[field]));
  let deathDropRoom: RoomCoords | null = { ...VANILLA_WORLD.deathDropRoom! };
  if (j.deathDropRoom === null) deathDropRoom = null;
  else if (j.deathDropRoom !== undefined) deathDropRoom = parseRoomRef("deathDropRoom", j.deathDropRoom);
  let disabledMaps: readonly number[] = VANILLA_WORLD.disabledMaps;
  if (j.disabledMaps !== undefined) {
    if (!Array.isArray(j.disabledMaps) || j.disabledMaps.some((n) => !Number.isInteger(n))) throw new WorldDataError("world.json: disabledMaps must be a list of map numbers");
    disabledMaps = [...j.disabledMaps];
  }
  let maxMap = VANILLA_WORLD.maxMap;
  if (j.maxMap !== undefined) {
    if (!Number.isInteger(j.maxMap) || j.maxMap < 1) throw new WorldDataError("world.json: maxMap must be a whole number of 1 or more");
    maxMap = j.maxMap;
  }
  let critWord: string | null = null;
  if (j.critWord !== undefined && j.critWord !== null) {
    if (typeof j.critWord !== "string" || !(CRIT_WORDS as readonly string[]).includes(j.critWord)) {
      throw new WorldDataError(`world.json: critWord must be one of ${CRIT_WORDS.join(", ")}, got ${JSON.stringify(j.critWord)}`);
    }
    critWord = j.critWord;
  }
  return {
    critWord,
    appearance: {
      hairLength: appearanceList("hairLengths", j.hairLengths),
      hairColor: appearanceList("hairColors", j.hairColors),
      eyeColor: appearanceList("eyeColors", j.eyeColors),
    },
    startRoom: room("startRoom", VANILLA_WORLD.startRoom),
    recallRoom: room("recallRoom", VANILLA_WORLD.recallRoom),
    evilRecallRoom: room("evilRecallRoom", VANILLA_WORLD.evilRecallRoom),
    deathDropRoom,
    tournamentStartRoom: room("tournamentStartRoom", VANILLA_WORLD.tournamentStartRoom),
    disabledMaps,
    maxMap,
  };
}

/**
 * Boot check: every anchor room must exist in the world's rooms (a missing start room used to fail silently: the player stood in
 * nowhere). Throws a WorldDataError naming the anchor, the room and where to fix it.
 */
export function checkWorldAnchors(world: WorldData, rooms: ReadonlyMap<string, unknown>): void {
  const anchors: [string, RoomCoords | null][] = [
    ["startRoom", world.startRoom], ["recallRoom", world.recallRoom], ["evilRecallRoom", world.evilRecallRoom],
    ["deathDropRoom", world.deathDropRoom], ["tournamentStartRoom", world.tournamentStartRoom],
  ];
  for (const [name, c] of anchors) {
    if (c && !rooms.has(roomKey(c))) {
      throw new WorldDataError(`The world's ${name} is ${c.map}:${c.x}, but rooms.json has no such room. Set ${name} in world.json to a room that exists (or add the room).`);
    }
  }
}

/** The anchors of a game's data: its `world`, or the vanilla literals when the data carries none (a test's hand-built data). */
export function worldAnchors(data?: { world?: WorldData } | null): WorldData {
  return data?.world ?? VANILLA_WORLD;
}

/** 's fixed part for these anchors: maps 1..maxMap that the world does not disable (vanilla: 1..18 without 4 and 13). */
export function worldMapAllowed(world: WorldData, map: number): boolean {
  return map >= 1 && map <= world.maxMap && !world.disabledMaps.includes(map);
}
