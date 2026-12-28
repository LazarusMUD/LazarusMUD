import type { GameData } from "../types/templates.js";
import type { Player } from "../types/player.js";
import { LINE_CLEAR } from "../commands/colors.js";
import { dllLine } from "../originals/text.js";

/** Spell `mageryA` (+0xd1) of a Kai power; the class `castingType` 5 is the same kind. */
const MAGERY_KAI = 5;
/** `NKAICACHE`: the DLL's cache holds 60 spell numbers (kaicache). */
const NKAICACHE = 60;

/**
 * `build_kai_power_cache` (`_BUILD_KAI_POWER_CACHE`): every spell whose +0xd1 is Kai, in spell-number
 * order. The 60th store reports and every later Kai spell overwrites the last slot, so past 60 only the
 * first 59 and the last one found remain. The shipped data has 18 Kai spells (no-finding: the overflow is unreachable).
 */
export function kaiPowerCache(gd: GameData): number[] {
  const out: number[] = [];
  const ids = [...gd.spells.keys()].sort((a, b) => a - b);
  for (const id of ids) {
    if (gd.spells.get(id)!.mageryA !== MAGERY_KAI) continue;
    if (out.length >= NKAICACHE) out[NKAICACHE - 1] = id;
    else out.push(id);
  }
  return out;
}

/**
 * `_ADD_SPELL_TO_SPELLBOOK(usr, id)` over the engine's book (the book's length is the DLL's size byte): refuses an id already in
 * the book, else the first empty entry takes it; a full book refuses.
 */
export function addToSpellbook(p: Player, id: number): boolean {
  const book = p.spellbook;
  if (book.includes(id)) return false;
  const slot = book.findIndex((v) => !v);
  if (slot < 0) return false;
  book[slot] = id;
  p.dirty = true;
  return true;
}

/**
 * `update_kai_powers(usr)` (`_UPDATE_KAI_POWERS`): every Kai power of the player's level or below that is new to
 * his book is added; the first one tells (clear-line + magenta) and each name goes out in
 * cyan with its own `_TELL_USER`. Returns the texts of those sends in order (the first carries the heading and the name). The caller
 * may fold a buffered PRF text into the first (`train_level`'s success path leaves its lines in the buffer when this runs).
 * SYS-spells/kai-learn-on-train.
 */
export function updateKaiPowers(p: Player, gd: GameData): string[] {
  const sends: string[] = [];
  for (const id of kaiPowerCache(gd)) {
    const spell = gd.spells.get(id);
    if (!spell || spell.mageryA !== MAGERY_KAI || spell.level > p.level) continue;
    if (!addToSpellbook(p, id)) continue;
    const head = sends.length === 0 ? `${LINE_CLEAR}\x1b[0;35m${dllLine("1118:1eab")}\n` : "";
    sends.push(`${head}\x1b[36m${spell.name}`);
  }
  return sends;
}
