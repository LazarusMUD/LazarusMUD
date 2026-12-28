import type { GameData, ItemTemplate } from "../types/templates.js";
import type { Player } from "../types/player.js";
import type { Rng } from "../util/rng.js";
import { getLegalLevel } from "./equip.js";
import { CONFUSION_ABILITY, checkConfusion } from "../player/confusion.js";
import { hasAbility, hasAbilitySource } from "../player/abilities.js";
import { activeSpellNegations, dynamicAbilityMap, liveUserAbilities } from "../player/stats.js";
import { s16Biased, u16 } from "../util/int16.js";
export { recalcNamedWords } from "../player/formulas.js";
import { addEvilPointsToPlayer } from "../combat/evilPoints.js";
import type { EvilTimers } from "../combat/evilTimers.js";
import { dllf, dllLine } from "../originals/text.js";

/**
 * Real implementations of the DLL callees `_CAST_USER_TARGET` (castUserTarget.ts) reaches through host hooks, written from
 * the disassembly and diffed against the b1 key (castUserTarget.drivenDiff.test.ts). SYS-spells/cast-user-target.
 */


/** The lowest level that may fight players (MINPVPLEVEL, a constant, not a sysop option). */
export const PVP_MIN_LEVEL = 4;

/**
 * `(caster, target, casterUsr, targetUsr)`: the PvP gate; true = allowed.
 * Refused unless DS: (the level range, a signed word) is not -1 and BOTH levels are at least 4 (unsigned words).
 * Then `_ALREADY_EVIL(target usr, caster usr)` (a node in the evil-timer list: the target already did evil to the caster)
 * allows at once; else a target at legal level 5 (`_GET_LEGAL_LEVEL`, evil >= 210) allows; else the levels must be within
 * the range of each other (a signed difference, both directions).
 */
export function pvpGateAllows(a: {
  range: number;
  casterLevel: number;
  targetLevel: number;
  targetEvil: number;
  alreadyEvil: boolean;
}): boolean {
  if (s16Biased(a.range) === -1 || u16(a.casterLevel) < PVP_MIN_LEVEL || u16(a.targetLevel) < PVP_MIN_LEVEL) return false;
  if (a.alreadyEvil) return true;
  if (getLegalLevel(s16Biased(a.targetEvil)) === 5) return true;
  const range = s16Biased(a.range);
  const cl = u16(a.casterLevel);
  const tl = u16(a.targetLevel);
  return !(range < s16Biased(cl - tl) || range < s16Biased(tl - cl));
}

/**
 * `(target, spell id)`: a worn item blocks the spell when one of its ten (id, high word) pairs at
 * item+0x36c has a zero high word and the low word equal to the spell id. `worn` = the target's 20 worn slots, null = empty.
 */
export function itemSpellImmune(worn: (Pick<ItemTemplate, "negate"> | null)[], spellId: number): boolean {
  for (const item of worn) {
    const neg = item?.negate;
    if (!neg) continue;
    for (let i = 0; i < 10; i++) {
      if ((neg[2 * i + 1] ?? 0) === 0 && u16(spellId) === u16(neg[2 * i] ?? 0)) return true;
    }
  }
  return false;
}

const RING = 0x226;

/**
 * The autocombat ring and per-user table (DS: write index, :000e the ring of 0x226 words, the 9-byte entries at
 * ): `_ENGAGE_AUTOCOMBAT`, `_KILL_AUTOCOMBAT`, `_DISPLAY_AUTOCOMBAT_BROKEN`.
 */
export class AutocombatTable {
  writeIndex = 0;
  readonly ring: number[] = new Array(RING).fill(0xffff);
  /** The 9-byte entries (+0 target usr, +2 target monster, +4 DS:, +6 flag byte, +7 spell id), raw so a seed can overlap them. */
  private readonly raw = new Map<number, Uint8Array>();

  entry(usr: number): Uint8Array {
    let e = this.raw.get(usr);
    if (!e) this.raw.set(usr, (e = new Uint8Array(10)));
    return e;
  }

  /** A little-endian word of `usr`'s entry at byte `off` (the key reads +0, +2, +4, +6, +7). */
  word(usr: number, off: number): number {
    const e = this.entry(usr);
    return e[off] | (e[off + 1] << 8);
  }

  setWord(usr: number, off: number, v: number): void {
    const e = this.entry(usr);
    e[off] = v & 0xff;
    e[off + 1] = (v >> 8) & 0xff;
  }

  /**
   * `_ENGAGE_AUTOCOMBAT(usr, target, monster, flag, spell)`: rewrite the entry (`type` = DS:, the tick-mode word the
   * caller's tier set: 1-7, 5 in the rig), then `(usr)` appends usr to the ring.
   */
  engage(usr: number, target: number, monster: number, flag: number, spell: number, type: number): void {
    this.setWord(usr, 0, target);
    this.setWord(usr, 2, monster);
    this.setWord(usr, 4, type);
    this.entry(usr)[6] = flag & 0xff;
    this.setWord(usr, 7, spell);
    this.ring[this.writeIndex] = u16(usr);
    this.writeIndex++;
    if (this.writeIndex > RING - 1) this.writeIndex = 0;
  }

  /** `_KILL_AUTOCOMBAT(usr, clampEnergy)`: every ring slot holding `usr` becomes 0xffff; energy above maxEnergy is cut to it. */
  kill(usr: number, clampEnergy: boolean, player: { energy: number; maxEnergy: number }): void {
    for (let i = 0; i < RING; i++) if (this.ring[i] === usr) this.ring[i] = 0xffff;
    if (clampEnergy && u16(player.maxEnergy) < u16(player.energy)) player.energy = player.maxEnergy;
  }
}

/** `_DISPLAY_AUTOCOMBAT_BROKEN(usr, 0)`: yellow DS: + (DS:0x484) and the prompt. */
export const combatOff = (): string => `\x1b[0;33m${dllLine("1188:484")}`;

/**
 * `_CHECK_CONFUSION(usr, caster)` as `_CAST_USER_TARGET` calls it: nothing unless the +0x6e2 & 0x80 bit is set
 * `_UPDATE_DYNAMIC_STATS` then re-derives that bit from ability 71 in any source (no ability 71 clears it, the side effect the
 * key shows as f6e2 0x80 -> 0), and player/confusion.ts `checkConfusion` rolls (one `GENRDN(0,100)`, only when the ability's
 * value is at least 1). Confused: line 1 to the caster, line 2 (an empty one is a lone "\r") to the room excluding the caster
 * and -1; the caller then ends the cast (the 1 s `_ADD_DELAY` is charged by `checkConfusion`).
 */
export function confusionGate(a: {
  player: Player;
  gameData: GameData;
  rng: Rng;
  f6e2: number;
  f7ae: number;
}): { confused: boolean; f6e2: number; f7ae: number; toUser: string[]; toRoom: string } {
  if ((a.f6e2 & 0x80) === 0) return { confused: false, f6e2: a.f6e2, f7ae: a.f7ae, toUser: [], toRoom: "" };
  const d = updateDynamicFlags(liveUserAbilities(a.player, a.gameData), a.f6e2, a.f7ae, activeSpellNegations(a.player, a.gameData));
  const r = checkConfusion(a.player, a.gameData, a.rng);
  return { confused: r.confused, f6e2: d.f6e2, f7ae: d.f7ae, toUser: r.toUser, toRoom: r.toRoom[0] ?? "" };
}

/**
 * The flag half of `_UPDATE_DYNAMIC_STATS`: +0x6e2 is masked with 0xc67f and +0x7ae with 0xff59, then every ability
 * the user holds in ANY source (grants, active spells, race, class, worn / wielded / carried items; presence, not value) ORs its
 * bit through the 24-entry table at seg12:0x121c (mechanics/abilities.md): 57 -> 6e2 0x2000, 71 -> 6e2 0x80, 75 -> 6e2 0x800,
 * 76 -> 6e2 0x100, 107 -> 6e2 0x1000, 60 -> 7ae 0x80, 67 -> 7ae 0x04, 68 -> 7ae 0x02, 74 -> 7ae 0x20. (The accumulators the
 * same pass rewrites, +0x6f7..+0x7bc, are left out: no-finding: no engine field maps to them.)
 * `negated` = the ids the active spells' (124, X) slots name (`spellNegations`): step 8 of the pass
 * (`negate_dynamic_with_ability`) clears each one's bit again, whatever source set it (F-265).
 */
export function updateDynamicFlags(
  ab: ReadonlyMap<number, number>,
  f6e2: number,
  f7ae: number,
  negated: ReadonlySet<number> = new Set(),
): { f6e2: number; f7ae: number } {
  const on = (id: number) => hasAbilitySource(ab, id) && !negated.has(id);
  let a = f6e2 & 0xc67f;
  let b = f7ae & 0xff59;
  if (on(57)) a |= 0x2000;
  if (on(71)) a |= 0x80;
  if (on(75)) a |= 0x800;
  if (on(76)) a |= 0x100;
  if (on(107)) a |= 0x1000;
  if (on(60)) b |= 0x80;
  if (on(67)) b |= 0x04;
  if (on(68)) b |= 0x02;
  if (on(74)) b |= 0x20;
  return { f6e2: a, f7ae: b };
}

/**
 * `plr->status & ST_MUTE` (+0x6e2 & 0x100): ability 76 held in any source and not negated, the flag half of
 * `_UPDATE_DYNAMIC_STATS` read live. The two readers are `_EXECUTE_INPUT` stage 10 and
 * `cmd_direct`. SYS-chat/mute-status.
 */
export function isMuted(p: Player, gd: GameData): boolean {
  return (updateDynamicFlags(dynamicAbilityMap(p, gd), 0, 0, activeSpellNegations(p, gd)).f6e2 & 0x100) !== 0;
}

/**
 * `_ADD_EVIL_POINTS(caster, target, 10, 0xb, 0)` for a cast (Branch B, mode 0: combat/evilPoints.ts, F-118): the warnings
 * flag is +0x6ed & 0x10 of the caster, a success sets +0x6ed & 0x40 ("gained evil"). Returns the new caster record words and
 * the refusal text (null = go on; the dark cloud, when printed, went through `send`).
 */
export function castEvilPoints(a: {
  gameData: GameData;
  actor: Player;
  victim: Player;
  timers: EvilTimers;
  f6ed: number;
  send: (text: string) => void;
  /** 0009 == 2: `_ADD_EVIL_POINTS` returns 0 at its first line, before anything else. */
  tournament?: boolean;
}): { refused: boolean; evil: number; f6ed: number } {
  if (a.tournament) return { refused: false, evil: a.actor.evilPoints, f6ed: a.f6ed };
  a.actor.evilWarnings = (a.f6ed & 0x10) !== 0;
  const refusal = addEvilPointsToPlayer(a.actor, a.victim, 10, 0xb, 0, { gameData: a.gameData, send: a.send, timers: a.timers });
  if (refusal) a.send(refusal);
  return { refused: refusal !== null, evil: a.actor.evilPoints, f6ed: a.actor.evilGained ? a.f6ed | 0x40 : a.f6ed };
}

export { displayDefaultLines } from "./cast/display.js";

/**
 * `_ADD_SPELL_TO_SPELLBOOK(usr, id)`: the size byte (+0x473, the high byte of the word at +0x472) is clamped to 100
 * in place; an id already within the first `size` entries refuses; else the first empty (0) entry within `size` takes it.
 * `book` holds the 100 entries from +0x474.
 */
export function addSpellToSpellbook(t: { bookw: number; book: number[] }, id: number): boolean {
  let size = (t.bookw >> 8) & 0xff;
  if (size > 100) {
    size = 100;
    t.bookw = (t.bookw & 0xff) | (100 << 8);
  }
  for (let i = 0; i < size; i++) if ((t.book[i] ?? 0) === u16(id)) return false;
  for (let i = 0; i < size; i++) {
    if ((t.book[i] ?? 0) === 0) {
      t.book[i] = u16(id);
      return true;
    }
  }
  return false;
}

/** `(-1, target)`: the knock-down line to the whole room (the dying user's room excludes nobody). */
export const dropsToGroundLine = (name: string): string => `\x1b[0;37m\x1b[41m${dllf("1160:2c7b", name)}\x07\x1b[40m`;

/** The target-tile words the item hooks below read and write (`CutUser` plus the carried / worn / wielded arrays). */
export interface ItemTile {
  name: string;
  level: number;
  maxHp: number;
  hp: number;
  energy: number;
  inv: number[];
  /** Charge words +0x266 + 2k of the carried slots (only the first two are modelled); 0xffff after a removal. */
  charges: number[];
  worn: number[];
  wield: number;
  book: number[];
}

/**
 * `_UNEQUIP_APPLY_ITEM_ABILITIES(usr, player, item)`: undoes only ability 88 (max HP and HP each lose the value, 16-bit) and
 * ability 160 (the spell leaves the spellbook); the rest of a worn item's effect is recomputed from the worn slots.
 */
export function unequipItemAbilities(t: Pick<ItemTile, "maxHp" | "hp" | "book">, item: Pick<ItemTemplate, "abilities">): void {
  for (const a of item.abilities) {
    if (a.id === 88) {
      t.maxHp = s16Biased(t.maxHp - a.value);
      t.hp = s16Biased(t.hp - a.value);
    } else if (a.id === 160) {
      for (let k = 0; k < t.book.length; k++) if (t.book[k] === u16(a.value)) t.book[k] = 0;
    }
  }
}

/** `_REMOVE_ITEM_FROM_INVENTORY(usr, item id, ...)`: the first carried copy leaves its slot (charge word 0xffff); false = not carried. */
export function removeCarriedItem(t: Pick<ItemTile, "inv" | "charges">, id: number): boolean {
  const k = t.inv.findIndex((x) => x === id);
  if (k < 0) return false;
  t.inv[k] = 0;
  if (k < t.charges.length) t.charges[k] = 0xffff;
  return true;
}

/**
 * Ability 85: the target's wielded item (+0x617) is shattered when the spell value is above the item's own
 * ability 86 (a signed compare, 0 when it has none). It is unequipped (`unequipItemAbilities`, wield = 0); outside an arena it is
 * also removed from the carried slots and, when that finds it, the caster is told DS:0x8b5 and the target DS:0x8d1 (prompt);
 * in an arena room (type 5 with DS) the carried copy stays and the two line lines (DS:0x8ee
 * 0x933) go out. Returns true when the item was handled (the caller then recalculates).
 */
export function shatterWielded(a: {
  value: number;
  arena: boolean;
  t: ItemTile;
  items: ReadonlyMap<number, ItemTemplate>;
  tellCaster: (text: string) => void;
  tellTarget: (text: string, prompt: boolean) => void;
}): boolean {
  const { t } = a;
  if (t.wield === 0) return false;
  const item = a.items.get(t.wield);
  if (!item) return false;
  const own = s16Biased(item.abilities.find((x) => x.id === 86)?.value ?? 0);
  if (!(s16Biased(a.value) > own)) return false;
  unequipItemAbilities(t, item);
  t.wield = 0;
  if (!a.arena) {
    if (removeCarriedItem(t, item.id)) {
      a.tellCaster(dllLine("1170:8b5", t.name, item.name));
      a.tellTarget(dllLine("1170:8d1", item.name), true);
    }
  } else {
    a.tellCaster(dllLine("1170:8ee", t.name, item.name));
    a.tellTarget(dllLine("1170:933", item.name), true);
  }
  return true;
}

/**
 * Ability 84, per worn slot the caller selected (`_REMOVE_ARMOUR(usr, item name, 1)`, 1008): the item must ALSO be carried. When
 * it is, the room is told "<target> removes <item>!" (yellow, excluding the target and -1) and the target line
 * <item>. and the worn slot clears (`unequipItemAbilities` first); when it is not, the target is told, in bold red, line
 * <item>. and the slot stays. (The function also writes debug lines to usrnum -1 - "line..." - which
 * no player receives.)
 */
export function removeArmour(a: {
  k: number;
  t: ItemTile;
  items: ReadonlyMap<number, ItemTemplate>;
  tellRoom: (text: string) => void;
  tellTarget: (text: string) => void;
}): void {
  const id = a.t.worn[a.k];
  const item = a.items.get(id);
  if (!item) return;
  if (!a.t.inv.includes(id)) {
    a.tellTarget(`\x1b[1;31;40m${dllLine("1118:19ec", item.name)}`);
    return;
  }
  unequipItemAbilities(a.t, item);
  a.t.worn[a.k] = 0;
  a.t.energy = 0; // the removal spends the target's whole energy pool
  a.tellRoom(`\x1b[0;33m${a.t.name} removes ${item.name}!`);
  a.tellTarget(dllLine("1118:18a3", item.name));
}

/** `_STOP_USERS_EXIT(usr)`: a user whose +0x6e2 has bit 8 (meditating) is told it was interrupted and the bit clears. */
export function stopUsersExit(t: { f6e2: number }, tell: (text: string) => void): void {
  if ((t.f6e2 & 8) === 0) return;
  t.f6e2 &= 0xfff7;
  tell(dllLine("1118:23ec")); // DS:0x23ec (1118), with the prompt
}

/**
 *  (ability 163), the scan half: the first carried slot holding item `value` (high word 0) with a non-zero charge
 * word is the component. `_DEDUCT_ITEM_CHARGE` then takes one charge (0xffff = unlimited keeps its count); when the
 * count reaches 0 and the item is not retained after use, the item leaves the pack (slot cleared). Only the first two slots' charge
 * words (+0x266, +0x268) are modelled. No component = false.
 */
export function consumeComponentItem(
  t: Pick<ItemTile, "inv" | "charges">,
  value: number,
  items: ReadonlyMap<number, Pick<ItemTemplate, "retainAfterUses">>,
): boolean {
  for (let k = 0; k < t.charges.length; k++) {
    if (t.inv[k] !== u16(value) || t.inv[k] === 0 && value === 0) continue;
    const item = items.get(t.inv[k]);
    if (!item) {
      t.inv[k] = 0; // an unloadable item is dropped from the slot and its charge word marked 0xfffe
      t.charges[k] = 0xfffe;
      continue;
    }
    if (t.charges[k] === 0) continue;
    if (t.charges[k] !== 0xffff) {
      t.charges[k] = u16(t.charges[k] - 1);
      if (t.charges[k] === 0 && !item.retainAfterUses) t.inv[k] = 0;
    }
    return true;
  }
  return false;
}
