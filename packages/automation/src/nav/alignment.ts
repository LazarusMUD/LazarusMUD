/**
 * The character's alignment as the client may know it (`SYS-platform-beta/nav-alignment-gate`, owner 2026-11-01): no player
 * sees evil points, but `who` shows each player's word, so the route search judges alignment exits (type 0x14) from the
 * word's band of evil points. The bands are `_GET_LEGAL_LEVEL`'s (engine `commands/equip.ts` getLegalLevel): legal level 7
 * < -200, 6 -200..-51, 0 (blank in the list) -50..29, 1 30..39, 2 40..79, 3 80..119, 4 120..209, 5 210+.
 * The lawful word replaces any word but the blank one (`commands/who.ts`), so it says only "not level 0".
 * SYS-platform-beta/world-alignment-words: the words are the world's (roles whoWords, neutralWord), matched by position, never
 * by a bundled word, so a world that renames its reputation words keeps its alignment gates.
 */
import { roleLine, roleList } from "../model/originals.js";

/** Evil points from `min` to `max`, both included. */
export type EvilBand = readonly [min: number, max: number];

// Evil points are 16-bit in the DLL (engine `combat/evilPoints.ts` int16; the user record's field), the same ends a moving room's
// bands use (`roomDrift.ts`), so the best band judges "open" against a room that keeps -32768..-51 (nav-sweep-gear-only-laps).
const LO = -32768;
const HI = 32767;

/** Each legal level's band, by level (`getLegalLevel`). */
const LEVEL_BANDS: readonly EvilBand[] = [[-50, 29], [30, 39], [40, 79], [80, 119], [120, 209], [210, HI], [-200, -51], [LO, -201]];
/** The lawful word's bands: any level but 0. */
const LAWFUL_BANDS: readonly EvilBand[] = [[LO, -51], [30, HI]];
/** Legal levels best first (most negative evil points first), the order the route names them in. */
const BEST_FIRST = [7, 6, 0, 1, 2, 3, 4, 5] as const;

const norm = (w: string) => w.trim().toLowerCase();

/** The world's word for each legal level 0..7 (undefined where the world's text didn't say it): whoWords is levels 1..7, then lawful. */
function levelWords(): (string | undefined)[] {
  const who = roleList("whoWords");
  return [roleLine("neutralWord")?.trim(), ...who.slice(0, 7).map((w) => w?.trim())];
}

/** The evil-point bands one reputation word stands for ("" = the blank, level 0), or null for a word the world doesn't print. */
export function wordEvilBands(word: string): readonly EvilBand[] | null {
  const w = norm(word);
  if (w === "") return [LEVEL_BANDS[0]!];
  const lawful = roleList("whoWords")[7];
  if (lawful !== undefined && norm(lawful) === w) return LAWFUL_BANDS;
  const level = levelWords().findIndex((x) => x !== undefined && norm(x) === w);
  return level < 0 ? null : [LEVEL_BANDS[level]!];
}

/** The world's alignment words with their bands, best first (for the route's "needs ..." wording); a word not sent is left out. */
export function alignmentWords(): readonly { word: string; band: EvilBand }[] {
  const words = levelWords();
  return BEST_FIRST.flatMap((lv) => (words[lv] ? [{ word: words[lv]!, band: LEVEL_BANDS[lv]! }] : []));
}

/**
 * The evil-point bands the character's own row allows, from its word (the engine's `online` push, or a typed `who`,
 * `stream/matchers.ts`), or null when the row or its word isn't known. The client never sends `who` for this: it drops a
 * hidden player out of hiding (F-112), and the push already carries every word.
 */
export function whoEvilBands(entries: readonly { name: string; word?: string }[], characterName: string): readonly EvilBand[] | null {
  const me = characterName.trim().toLowerCase();
  const first = me.split(/\s+/)[0];
  if (!first) return null;
  const row = entries.find((e) => e.name.trim().toLowerCase() === me) ?? entries.find((e) => e.name.trim().toLowerCase().split(/\s+/)[0] === first);
  if (!row || row.word === undefined) return null;
  return wordEvilBands(row.word);
}

/** The evil points from which the monsters that leave everyone else alone attack on sight (engine combat/targetSelect.ts `mayAttack`). */
const HUNTED_FROM = 40;

/** Whether the bands say for sure that the character has evil points enough to be attacked for them; the lawful word and no word don't. */
export function surelyEvil(bands: readonly EvilBand[] | null): boolean {
  return !!bands?.length && bands.every(([lo]) => lo >= HUNTED_FROM);
}

/**
 * Whether the bands leave room for 40 or more evil points (guard-warning-evil-gaps): the lawful word does (it stands for any
 * level but 0, 30..39 and below -50 included), so a lawful character is warned of the guards that may attack it; no word known
 * says nothing.
 */
export function mayBeEvil(bands: readonly EvilBand[] | null): boolean {
  return !!bands?.some(([, hi]) => hi >= HUNTED_FROM);
}

/** An alignment exit for `min`..`max` against the bands: open when they all lie inside, closed when all outside, else unknown. */
export function judgeAlignment(bands: readonly EvilBand[], min: number, max: number): "open" | "closed" | "unknown" {
  if (bands.every(([lo, hi]) => lo >= min && hi <= max)) return "open";
  if (bands.every(([lo, hi]) => hi < min || lo > max)) return "closed";
  return "unknown";
}

/**
 * nav-sweep-gear-only-laps: a lap whose moving rooms leave put only these alignments (`FamilyWhy.stay.evil`; White Forest:
 * Saint or Good) is closed to a character whose known alignment lies outside every band. Gear can be bought on the way and a
 * level floor is Fits My Level's, but no errand changes an alignment. False when the alignment or the lap's bands aren't known.
 */
export function alignmentBarsLap(stay: readonly EvilBand[] | undefined, who: { evil?: number; evilBands?: readonly EvilBand[] }): boolean {
  if (!stay?.length) return false;
  if (who.evil !== undefined) return !stay.some(([lo, hi]) => who.evil! >= lo && who.evil! <= hi);
  return !!who.evilBands && stay.every(([lo, hi]) => judgeAlignment(who.evilBands!, lo, hi) === "closed");
}
