import type { ActiveSpell } from "../types/player.js";
import { noteGiven, writtenSlot } from "../world/spellGave.js";
import type { SpellTemplate } from "../types/templates.js";
import type { Rng } from "../util/rng.js";
import { genrnd } from "../combat/resolve.js";
import { castSpellDuration } from "./spellMath.js";
import { dll, dllLine } from "../originals/text.js";
import { s16, s16Biased, u16 } from "../util/int16.js";

/**
 * `_CAST_USER_TARGET(spell, caster, target, int, forced, param_6)` (WCCMMUD.DLL, 4942 bytes): the player-spell
 * resolver for a spell cast at ANOTHER player (or at oneself with target code 6). Manifest row
 * `SYS-spells/cast-user-target` (strict tier: combat-RNG, byte-exact incl. genrnd draw order).
 *
 * Sourced from the capstone disassembly (`scripts/ne-disasm.py 4200 --reloc`) because Ghidra dropped both jump
 * tables (the 52-entry effect table and the 6-entry pre-check table) and every nested target-code
 * table; the decompile supplied the shape. The prediction that preceded this port is
 * `mmud/docs/decompile-calibration.md` "Test 2". Diffed against the driven keys
 * `harness/fixtures/truth-tables/cast-user-target*.csv` (castUserTarget.drivenDiff.test.ts).
 *
 * Calling convention (cdecl far): spell far* @bp+6, caster usrnum @bp+0xa (`si`), target usrnum @bp+0xc, `int` @bp+0xe
 * (passed through to the recast, never read), byte @bp+0x10 = `forced` (the decompile's `param_5`), byte @bp+0x12 =
 * `param6` (1 from every caller: the CAST command, `_RESTART_AUTOCOMBAT` and `_DO_AUTOCOMBAT_FOR_USER`; read only on the
 * -clear engage arm). Returns AL: 0 = refused / nothing happened, 1 = the
 * cast ran (a fizzle or a resist is still 1 after its first round), 2 = the target died.
 *
 * Reachability. The target-code gate at lets only spell target codes 0, 2, 6 and 8 through (the rest print
 * DS:0x73e and return 0 BEFORE the effect loop), so the other arms of the 14 nested per-handler target tables (codes 1,
 * 3, 4, 5, 7, 9-13: "silly" / nothing) are dead code in this function and are not ported (no-finding: unreachable).
 * Ability 84's table is indexed by code-1, so only codes 2 and 6 reach its body (0 and 8 do nothing).
 *
 * Black boxes (host hooks; each cites what it stands for): `_CAST_NO_TARGET`, `_DISPLAY_SPELL_SUCCESS` (castNoTarget.ts
 * `displayArea`), the summon (12), room-item clear (143), text block (148), the item shatter (85), the teleport and
 * stop-follow, `_CHECK_KILL_USER`, `_DISTRIBUTE_EXPERIENCE`, `_PERFORM_SPELL_TERMINATION_PLAYER`, evil points / the PvP
 * gate, the autocombat entry points, `_ADD_SPELL_TO_SPELLBOOK`, `_CALCULATE_SECONDARY_STATS`, and the 163 component
 * scan. Everything else, including `_ADD_CAST_SPELL_TO_USER`, `_GET_SPELL_RANDOM_MODIFIER`
 * `_SILLY_SPELL`, and, is ported here.
 *
 * Hook inventory (grep of the engine, 2026-10-21; wiring is SYS-spells/cast-user-target's next step). Engine equivalents:
 * `_DISPLAY_SPELL_SUCCESS` = castNoTarget.ts `displayArea` / `displaySpellSuccess` (private there: export when wiring),
 * `_PERFORM_SPELL_TERMINATION_PLAYER` = world/timedEffects.ts `terminatePlayerSpell` and `_ADD_EVIL_POINTS` = combat/
 * evilPoints.ts `addEvilPointsToPlayer` (both wired in the diff test), `_ENGAGE_AUTOCOMBAT` / `_DISTRIBUTE_EXPERIENCE` =
 * combat/autocombat.ts, `_CHECK_KILL_USER` / the knock-down = commands/dispatch.ts hooks, the text block = quests/script.ts
 * `performTextBlockAsSpecialCommand`, `_REMOVE_ARMOUR` / room-item clear / teleport = castNoTarget.ts `CastHost`. No engine
 * equivalent located (SYS-spells/cast-user-target): (the PvP gate), (item spell
 * immunity), the 163 component scan, the 12 summon's `_GENERATE_MONSTER` + name copy, the 85 item shatter.
 *
 * Driven by three keys (main, dispel, b1 = non-forced casting, types 0-2, resist, costs, refusals, timed-add edges, caster
 * states, the autocombat arms). Still undriven (SYS-spells/cast-user-target): the sysop flag (debug lines, bypass), tournament
 * mode 2, a custom protected reason, the 163 success arm, the effect handlers that need world state (12, 143, 148, 85, 84 with
 * worn items, 140/141 with an enabled map, 73/81 against spells carrying the ability, 160 with free book slots), a 151 chance
 * below 100, kills by 1/8/17, the knock-down and the experience award, an arena room, and a real castMsgB display.
 * Output convention as castNoTarget.ts: one string per `_TELL_USER`, the DLL's trailing `\r` excluded, the leading
 * line-erase PRF (DS:0x164, folded into 0x180 / 0x492 / 0x62a) omitted (the session layer owns the erase), colour kept.
 */


/**
 * The DLL player-record words this function reads or writes. `Player` (types/player.ts) has no +0xce / +0xd0 and keeps
 * the flag words as booleans, so the wiring layer builds one of these per call (no-finding: wiring is the next step of
 * SYS-spells/cast-user-target).
 */
export interface CutUser {
  name: string;
  classId: number;
  level: number; // +0x94
  hp: number; // +0xb0
  maxHp: number; // +0xae
  energy: number; // +0xba
  maxEnergy: number; // player.maxEnergy (not read here: `_KILL_AUTOCOMBAT` clamps energy to it)
  evil: number; // +0x53c (not read here: the PvP gate and `_ADD_EVIL_POINTS` read it)
  poison: number; // +0xbe
  spellAccuracy: number; // +0xc2 (the magic-resistance word)
  f0ce: number; // +0xce, no known reader
  f0d0: number; // +0xd0, no known reader
  stats: [number, number, number, number, number, number]; // +0xa2..+0xac: INT WIL STR HEA AGI CHR
  mana: number; // +0x5f7
  maxMana: number; // +0x5f5
  spellcasting: number; // +0x5f9
  hidden: number; // +0x5ec
  f6e2: number; // +0x6e2 flag word: & 0x404 rest/sneak bits, & 0x200 inside autocombat
  f6e6: number; // +0x6e6 follow slot
  f6ed: number; // +0x6ed flag byte: & 4 may-cast-this-round, & 2 interrupt preference
  f70c: number; // +0x70c byte counter
  f7ae: number; // +0x7ae flag byte: & 0x80 refuses all casting
  map: number; // +0xc4 (dword)
  room: number; // +0xc8 (dword)
  /** +0x40 id / +0x54 power / +0x68 duration, ten slots (null = id 0). */
  activeSpells: (ActiveSpell | null)[];
}

export type Who = "caster" | "target";

export interface Told {
  caster: boolean;
  room: boolean;
}

export interface CastCall {
  /** @bp+0xe: carried to the recast, never read. */
  arg4: number;
  /**
   * The WORD at @bp+0x10 as pushed (the function tests its low byte: a nonzero byte = forced, the success roll is drawn but not
   * consulted, one pass of the loop; the self-cast hand-off pushes the whole word on to `_CAST_NO_TARGET`).
   */
  forced: number;
  /** The word at @bp+0x12 (low byte nonzero = the CAST command: prints the line lines of an offensive spell). */
  param6: number;
}

export interface CastUserTargetHost {
  rng: Rng;
  caster: CutUser;
  target: CutUser;
  casterUsr: number;
  targetUsr: number;
  /** The two told flags (DLL globals shared with `_CAST_NO_TARGET`; wire castNoTarget's TOLD). */
  told: Told;

  // ---- DLL globals --------------------------------------------------------------------------------------------
  /** set while the autocombat tick is calling (the CAST command runs with it clear). */
  autocombat: boolean;
  /** 2 (tournament mode skips the protected-room gate). */
  tournament: boolean;
  /** (the arena flag). */
  arenaFlag: boolean;
  /** (ability 95 pushes HP just below it). */
  deathThreshold: number;
  /** [usrnum * 8]: 1 = sysop debug lines, nonzero = bypasses the PvP gate and the protected room. */
  sysopFlag(usr: number): number;

  // ---- lookups ------------------------------------------------------------------------------------------------
  /** `_GET_SPELL_DATA` / `_ALLOC_GET_SPELL_DATA`. */
  spell(id: number): SpellTemplate | undefined;
  /** `_GET_CLASS_DATA`: class+0x40 (casting type, 5 = kai) and +0x42 (magic level). Undefined = no class record. */
  classData(classId: number): { castingType: number; magicLevel: number } | undefined;
  /** `_GET_ROOM_DATA` of the caster's map/room: +0x43c (5 = arena) and +0x55b & 1 (Protected). Undefined = none. */
  room(): { type: number; protectedRoom: boolean } | undefined;
  /** `_USER_HAS_ABILITY(id, anyUsr ? -1 : usr, player)` over every source. */
  hasAbility(who: Who, id: number, anyUsr: boolean): boolean;
  /** `_GET_USER_ABILITY_VALUE(id, -1, player)`. */
  abilityValue(who: Who, id: number): number;
  /** `_SPELL_HAS_ABILITY(id, 0, spell)` (castNoTarget.ts `spellHasAbility`). */
  spellHasAbility(spell: SpellTemplate, id: number): boolean;

  // ---- output ----------------------------------------------------------------------------------------------------
  /** `_TELL_USER(usr)` of the PRF buffer; `prompt` = `_PRF_PROMPT(usr)` came before it; `interrupt` = the btuinj path. */
  /** `attack`: the line is the target's attack line (SYS-platform-beta/v15-attack-cue; a frame tag, same text). */
  tellUser(usr: number, text: string, opts?: { prompt?: boolean; interrupt?: boolean; attack?: boolean }): void;
  /** `_TELL_ROOM(map, room, ..., exclude1, exclude2, tail, 1, 1, 0xff)` of the caster's room. */
  tellRoom(text: string, exclude1: number, exclude2: number, tail: number): void;
  /** The sysop's debug lines (DS:0x880 / 0x8ac, the ability name from the table at 1160). */
  sysopLine(usr: number, text: string): void;
  abilityName?(id: number): string | undefined;
  /** `_SILLY_SPELL`'s audit-log half (`_INTERNAL_ERROR`, no player-visible text). */
  sillyLog?(usr: number, spell: SpellTemplate, kind: number): void;
  /**
   * `_DISPLAY_SPELL_SUCCESS(casterUsr, targetUsr, spell, caster, targetName, value)`. The wiring hands this
   * to castNoTarget.ts `displayArea` / `displaySpellSuccess`; it owns the told flags.
   */
  displaySpellSuccess(casterUsr: number, targetUsr: number, spell: SpellTemplate, value: number): void;

  // ---- black-box callees ---------------------------------------------------------------------------------------
  /** `_CHECK_CONFUSION(usr, caster)`. */
  confused(): boolean;
  /** `_CAST_NO_TARGET(spell, usr, mode)`, mode = the pushed forced word (castNoTarget.ts takes modes 1/2 only; 0 = the CAST command, cast.ts). */
  castNoTarget(spell: SpellTemplate, mode: number): number;
  /** `_STOP_USERS_EXIT(target usr)`. */
  stopUsersExit(): void;
  /** `(caster, target, usrs)`: the PvP gate (true = allowed). */
  pvpGate(): boolean;
  /** `_ADD_EVIL_POINTS(caster usr, target usr, 10, 0xb, 0)`: true = refused. */
  addEvilPoints(): boolean;
  /** `_DISPLAY_PROTECTED_REASON(caster)`: true = it printed its own text (the DS:0x3fa line is skipped). */
  displayProtectedReason(): boolean;
  /** `_ENGAGE_AUTOCOMBAT(casterUsr, targetUsr, -1, 1, spellId)`. */
  engageAutocombat(spellId: number): void;
  /** `_KILL_AUTOCOMBAT(casterUsr, 1)`. */
  killAutocombat(): void;
  /** `_DISPLAY_AUTOCOMBAT_BROKEN(casterUsr, 0)`. */
  displayAutocombatBroken(): void;
  /** `(spell id, target)`: a worn item of the target blocks this spell id. */
  itemSpellImmune(spellId: number): boolean;
  /**
   * `(caster, usr, spell, value)` (ability 163), success arm: a component item with id `value` was found in
   * the caster's pack and a charge deducted. False = none: the DLL then spends the energy and mana, prints DS:0x34f to
   * the caster and DS:0x394 to the room (done here) and the cast ends with 0.
   */
  consumeComponent(value: number): boolean;
  /** `_CHECK_KILL_USER(target, usr)` after spell damage: true = the target died (the death pipeline ran). */
  checkKillUser(): boolean;
  /** `_DISTRIBUTE_EXPERIENCE(casterUsr, 0L, targetUsr, -1, 0, caster map/room)`. */
  distributeExperience(): void;
  /** `(-1, target)`: the knock-down. */
  dropsToGround(): void;
  /** `_PERFORM_SPELL_TERMINATION_PLAYER(targetUsr, target, spell, power, recast)` for a slot the caller has cleared. */
  terminateSpell(spell: SpellTemplate, slot: ActiveSpell, recast: boolean): void;
  /** `_ADD_SPELL_TO_SPELLBOOK(targetUsr, id)`. */
  addSpellToSpellbook(spellId: number): boolean;
  /** `_CALCULATE_SECONDARY_STATS(targetUsr, 2)`. */
  recalc(): void;
  /** Ability 12: `_GENERATE_MONSTER(caster room, value, ...)` and the name copy into the monster (+0x1a), +0x114 = 0. */
  summon(value: number): void;
  /** Ability 143: `(caster map/room, value)`. */
  clearRoomItem(value: number): void;
  /** Ability 148: `_PERFORM_TEXT_BLOCK_AS_SPECIAL_COMMAND(targetUsr, block)`. */
  runTextBlock(block: number): void;
  /** Ability 85: the target's item at +0x617 (shatter) incl. its texts and the unequip; true = it ran (a recalc follows). */
  shatterEquipped(value: number, arena: boolean): boolean;
  /** Ability 84: the target's 20 worn slots (+0x61f): null = empty / unloadable item. */
  wornItems(): ({ ability82: boolean; ability83: number } | null)[];
  /** `_REMOVE_ARMOUR(targetUsr, item name, 1)` of worn slot `k`. */
  removeArmour(k: number): void;
  /** `(map)`: the teleport destination map is enabled. */
  mapEnabled(map: number): boolean;
  /** `_STOP_FOLLOWING(targetUsr, -1)`. */
  stopFollowing(): void;
  /** `(targetUsr, room, map, 0)`. */
  teleportTarget(room: number, map: number): void;
}

// ---- strings (DS 1170, the trailing \r excluded; read from the NE data segment, scripts/extract-dll-strings.py) ------
const RED = "\x1b[1;31;40m"; // DS:0x3ba, and (behind the line erase) 0x62a
const DARK_CYAN = "\x1b[0;36m"; // DS:0x180 (erase + this)
const YELLOW = "\x1b[0;33m"; // DS:0x492 (erase + this)

const CLASS_KAI = 5;

/** Every id in the effect dispatch table. An id outside it takes the 7c27 fall-through. */
const TABLE_IDS = new Set([
  0, 1, 6, 8, 11, 12, 15, 16, 17, 18, 19, 20, 23, 26, 44, 45, 46, 47, 48, 49, 52, 73, 80, 81, 84, 85, 86, 88, 95, 97, 98,
  101, 108, 109, 110, 111, 112, 113, 114, 115, 120, 122, 140, 141, 143, 144, 148, 150, 151, 153, 160, 164,
]);
/** The effect table's ids, for the editor ability catalog's copy (game-model abilities.ts; harness/abilityCatalog.test.ts). */
export const CUT_TABLE_IDS: ReadonlySet<number> = TABLE_IDS;

/** The stat word each 44-49 handler writes (+0xa2..+0xac): index into `CutUser.stats`. */
const STAT_INDEX: ReadonlyMap<number, number> = new Map([[44, 0], [45, 1], [46, 2], [47, 3], [48, 4], [49, 5]]);


/** `_SILLY_SPELL`'s text: bright red, three lines, one `_TELL_USER`. */
export const sillySpellText = (): string => `\x1b[1;31m${dll("1170:24f")}${dll("1170:27e")}${dllLine("1170:2c3")}`;

/** `_SILLY_SPELL(usr, spell, kind)`: bright red, three lines, one `_TELL_USER`; its audit line is the log's. */
function sillySpell(h: CastUserTargetHost, spell: SpellTemplate, kind: number): void {
  h.tellUser(h.casterUsr, sillySpellText());
  h.sillyLog?.(h.casterUsr, spell, kind);
}

/**
 * `_GET_SPELL_RANDOM_MODIFIER(spell, target)`: a spell of type 0-2 reads the target's resistance ability for
 * its attack type (0 -> 3, 1 -> 5, 2 -> 0x41, 3 -> 0x42, 5 -> 0x93, 6 -> 0x15); anything else is 0.
 */
function spellRandomModifier(h: CastUserTargetHost, spell: SpellTemplate): number {
  if (spell.spellType < 0 || spell.spellType > 2) return 0;
  const ability = ({ 0: 3, 1: 5, 2: 0x41, 3: 0x42, 5: 0x93, 6: 0x15 } as Record<number, number>)[spell.typeOfAttack];
  return ability === undefined ? 0 : s16Biased(h.abilityValue("target", ability));
}

/**
 * `_ADD_CAST_SPELL_TO_USER(target, id, duration, value, spell, caster usr, caster, refresh)`: the duration
 * scaled by the CASTER's level (one possible draw, before the slot search), then the same spell: refreshed in place
 * (refresh 1) or + -2 (refresh 0); else the first empty slot, none = the same line
 * and -1. A hidden target (+0x5ec) takes the slot with no display; otherwise `_DISPLAY_SPELL_SUCCESS` runs. Returns the
 * slot, or the negative failure.
 */
function addCastSpellToUser(h: CastUserTargetHost, spell: SpellTemplate, value: number, refresh: boolean): number {
  const duration = castSpellDuration(spell, { level: h.caster.level, ability166: h.abilityValue("caster", 166) }, h.rng);
  const t = h.target;
  const fail = (): void => {
    if (!h.told.caster && h.casterUsr >= 0) {
      h.tellUser(h.casterUsr, `${DARK_CYAN}${dllLine("1170:1aa", spell.name)}`, { prompt: true });
    }
  };
  let k = t.activeSpells.findIndex((s) => s != null && s.spellId === spell.id);
  if (k >= 0 && !refresh) {
    fail();
    return -2;
  }
  if (k < 0) k = t.activeSpells.findIndex((s) => s == null);
  if (k < 0) {
    fail();
    return -1;
  }
  t.activeSpells[k] = writtenSlot(t.activeSpells[k], spell, { spellId: spell.id, power: value, duration });
  if (t.hidden !== 0) return k;
  h.displaySpellSuccess(h.casterUsr, h.targetUsr, spell, value);
  return k;
}

/** `(value, caster)` (ability 1): value * (100 + the caster's ability 165) / 100 in longs, stored as a word. */
function damageAmount(h: CastUserTargetHost, v: number): number {
  return s16Biased(Math.trunc((v * (100 + s16Biased(h.abilityValue("caster", 0xa5)))) / 100));
}

/**
 * `(target usr, target)` (ability 20): the first active spell whose record has type of attack 6 ends
 * (cleared, then `_PERFORM_SPELL_TERMINATION_PLAYER` with flag 1); a slot whose spell won't load is cleared and the scan
 * goes on.
 */
function curePoisonSpell(h: CastUserTargetHost): void {
  const t = h.target;
  for (let k = 0; k < 10; k++) {
    const s = t.activeSpells[k];
    if (!s || s.spellId === 0) continue;
    const sd = h.spell(s.spellId);
    if (!sd) {
      t.activeSpells[k] = null;
      continue;
    }
    if (sd.typeOfAttack === 6) {
      t.activeSpells[k] = null;
      h.terminateSpell(sd, s, true);
      return;
    }
  }
}

/**
 *  (ability 163): the component scan is the host's; its failure arm spends the energy and mana, tells the
 * caster DS:0x34f (prompt) and the room DS:0x394 (excluding the caster and the broadcast's -1 slot). Shared with
 * castMonsterTarget.ts (its pre-pass calls the same function).
 */
export function componentCheck(
  h: Pick<CastUserTargetHost, "consumeComponent" | "caster" | "casterUsr" | "tellUser" | "tellRoom">,
  spell: SpellTemplate,
  value: number,
): boolean {
  if (h.consumeComponent(value)) return true;
  const c = h.caster;
  c.energy = u16(c.energy - u16(spell.energy));
  c.mana = s16Biased(c.mana - (s16Biased(spell.manaCost) > 0 ? s16Biased(spell.manaCost) : 0));
  h.tellUser(h.casterUsr, `${DARK_CYAN}${dllLine("1170:34f")}`, { prompt: true });
  h.tellRoom(`${DARK_CYAN}${dllLine("1170:394", c.name, spell.name)}`, h.casterUsr, -1, 10);
  return false;
}

/** The mutable state the effect loop shares with the rest of one cast (the DLL's stack slots). */
interface Run {
  shown: boolean; // [bp-0x2b]
  di: number; // si-pair `di`: the current slot's value
  amount: number; // [bp-0x22]
  killed: boolean; // [bp-0x33]
  teleRoom: number; // 0000
  teleMap: number; // 0004
  recastId: number; // [bp-0x42]
  recastChance: number; // [bp-0x44]
}

/**
 * The ten-slot effect loop: per slot, the table- handler. Returns true when the target died
 * (the loop stops).
 */
function runAbilities(h: CastUserTargetHost, spell: SpellTemplate, run: Run, arena: boolean): boolean {
  const c = h.caster;
  const t = h.target;
  const dur = spell.duration !== 0;
  for (let j = 0; j < 10 && !run.killed; j++) {
    const aid = spell.abilities[j]?.id ?? 0;
    const slotValue = spell.abilities[j]?.value ?? 0;
    const di = slotValue !== 0 ? slotValue : run.amount;
    run.di = di;
    if (h.sysopFlag(h.casterUsr) === 1 && aid < 0xbf && aid !== 0) {
      h.sysopLine(h.casterUsr, dllLine("1170:8ac", h.abilityName?.(aid) ?? `ability ${aid}`, di)); // DS:0x8ac (sysop only: undriven)
    }
    const timed = (): void => {
      // 89b6 / 89de
      if (!run.shown) addCastSpellToUser(h, spell, di, true);
      run.shown = true;
    };
    const silly = (kind = 1): void => sillySpell(h, spell, kind);
    const show = (v: number): void => {
      if (!run.shown) h.displaySpellSuccess(h.casterUsr, h.targetUsr, spell, v);
    };
    /** The kill check of 1, 8, 17, 95: dead = `_DISTRIBUTE_EXPERIENCE`; else HP crossing 0 = the knock-down. */
    const killCheck = (dmg: number): boolean => {
      if (h.checkKillUser()) {
        h.distributeExperience();
        run.killed = true;
        return true;
      }
      if (t.hp <= 0 && s16Biased(t.hp + dmg) > 0) h.dropsToGround();
      return false;
    };
    /** Handlers 44-49, 88, 160 (instant = silly; the ADD with refresh 0 skips the effect on failure). */
    const lasting = (apply: () => void): void => {
      if (!dur) return silly();
      if (!run.shown && addCastSpellToUser(h, spell, di, false) < 0) return;
      run.shown = true;
      apply();
      noteGiven(t, spell.id, spell, aid);
    };

    if (!TABLE_IDS.has(aid)) {
      // 7c27: any id not in the table
      if (!dur) silly();
      else timed();
      continue;
    }
    switch (aid) {
      case 1: // 81e8 damage
        if (dur) {
          timed();
          break;
        }
        {
          const d = damageAmount(h, di);
          t.hp = s16Biased(t.hp - d);
          show(d);
          run.shown = true;
          if (killCheck(d)) return true;
        }
        break;
      case 6: // 850b: always silly
        silly();
        break;
      case 8: // 850e drain
        if (dur) {
          silly();
          break;
        }
        t.hp = s16Biased(t.hp - di);
        c.hp = s16Biased(c.hp + di);
        if (c.hp > c.maxHp) c.hp = c.maxHp;
        show(di);
        run.shown = true;
        if (killCheck(di)) return true;
        break;
      case 11: // 8618 energy
        if (dur) {
          timed();
          break;
        }
        t.energy = u16(t.energy + di);
        show(di);
        run.shown = true;
        break;
      case 12: // 865d summon (the DLL does not set `shown` here)
        if (dur) {
          silly();
          break;
        }
        show(di);
        h.summon(di);
        break;
      case 15: // 8742
        if (dur) timed();
        else t.f0ce = u16(t.f0ce + di);
        break;
      case 16: // 877f
        if (dur) timed();
        else t.f0d0 = u16(t.f0d0 + di);
        break;
      case 17: {
        // 8370 magic damage (any duration)
        const v = s16Biased(di + Math.trunc(s16Biased(s16Biased(h.abilityValue("caster", 0xa5)) * di) / 100));
        run.di = v;
        const resist = u16(t.spellAccuracy);
        const anti = h.hasAbility("target", 0x33, true);
        let r = 0;
        if (anti) {
          r = resist >> 1;
          if (r > 0x4b) r = 0x4b;
        } else {
          // `sub ax,50 / or ax,ax / jbe`: `or` clears CF, so this tests ZERO only (any resist != 50 shifts as unsigned)
          const d50 = u16(resist - 0x32);
          if (d50 !== 0) r = d50 >> 1;
          if (r > 0x32) r = 0x32;
        }
        let d: number;
        if (r !== 0) d = s16Biased(v - Math.trunc(s16Biased(v * r) / 100));
        else if (anti) d = v;
        else d = s16Biased(Math.trunc(s16Biased(v * s16Biased(0x32 - resist)) / 100) + v);
        t.hp = s16Biased(t.hp - d);
        show(d);
        run.shown = true;
        if (killCheck(d)) return true;
        break;
      }
      case 18: // 87bc heal
        if (dur) {
          timed();
          break;
        }
        {
          const add = s16Biased(t.hp + di) > t.maxHp ? s16Biased(t.maxHp - t.hp) : di;
          t.hp = s16Biased(t.hp + add);
          show(run.amount); // [bp-0x22]: the rolled amount, not the amount healed
          run.shown = true;
        }
        break;
      case 19: // 88bf poison
        if (h.hasAbility("target", 0x15, true)) break;
        if (t.poison < di) t.poison = di;
        if (!dur) {
          show(di);
          run.shown = true;
        } else timed();
        break;
      case 20: // 8935 cure poison
        if (dur) {
          timed();
          break;
        }
        curePoisonSpell(h);
        t.poison = s16Biased(t.poison - di);
        if (t.poison < 0) t.poison = 0;
        show(di);
        run.shown = true;
        break;
      case 44: // 8ae6..8d38: INT WIL STR HEA AGI CHR
      case 45:
      case 46:
      case 47:
      case 48:
      case 49:
        lasting(() => {
          const idx = STAT_INDEX.get(aid)!;
          t.stats[idx] = u16(t.stats[idx] + di);
          h.recalc();
        });
        break;
      case 88: // 8a5a
        lasting(() => {
          t.maxHp = s16Biased(t.maxHp + di);
          t.hp = s16Biased(t.hp + di);
          h.recalc();
        });
        break;
      case 160: // 89ec: no recalc
        lasting(() => {
          h.addSpellToSpellbook(di);
        });
        break;
      case 73: // 8096 dispel by ability value (-1 = everything)
        if (dur) {
          silly();
          break;
        }
        show(di);
        run.shown = true;
        for (let k = 0; k < 10; k++) {
          const s = t.activeSpells[k];
          if (!s || s.spellId === 0) continue;
          const sd = h.spell(s.spellId);
          if (!sd) {
            t.activeSpells[k] = null;
            continue;
          }
          if (di === -1 || h.spellHasAbility(sd, di)) {
            t.activeSpells[k] = null;
            h.terminateSpell(sd, s, true);
          }
        }
        break;
      case 81: // 7f1c dispel by ability 74 / 75
        if (dur) {
          silly();
          break;
        }
        show(di);
        run.shown = true;
        for (let k = 0; k < 10; k++) {
          const s = t.activeSpells[k];
          if (!s || s.spellId === 0) continue;
          const sd = h.spell(s.spellId);
          if (!sd) {
            t.activeSpells[k] = null;
            continue;
          }
          if (sd.abilities.some((a) => a.id === 74 || a.id === 75)) {
            t.activeSpells[k] = null;
            h.terminateSpell(sd, s, true);
          }
        }
        break;
      case 84: // 7e09: target codes 2 and 6 only (the table is indexed by code-1)
        if (spell.target !== 2 && spell.target !== 6) break;
        if (dur) {
          silly(0);
          break;
        }
        show(di);
        run.shown = true;
        h.wornItems().forEach((w, k) => {
          // the level test reads the CASTER's level (es:[bp-4] + 0x94)
          if (w && (w.ability82 || (s16Biased(w.ability83) > 0 && u16(c.level) > u16(w.ability83)))) h.removeArmour(k);
        });
        break;
      case 85: // 7cbf
        if (h.shatterEquipped(di, arena)) h.recalc();
        break;
      case 95: // 82a4 (instant only)
        if (dur) {
          silly();
          break;
        }
        {
          const G = h.deathThreshold;
          const dmg = t.hp >= 0 ? s16Biased(t.hp - G + 1) : s16Biased(0 - G);
          run.di = dmg;
          t.hp = s16Biased(t.hp - dmg);
          show(dmg);
          run.shown = true;
          if (killCheck(dmg)) return true;
        }
        break;
      case 140:
        run.teleRoom = di;
        break;
      case 141:
        run.teleMap = di;
        break;
      case 143:
        h.clearRoomItem(di);
        break;
      case 148:
        h.runTextBlock(di);
        show(di);
        run.shown = true;
        break;
      case 150: {
        // 8833 mana
        if (dur) {
          timed();
          break;
        }
        const add = u16(t.mana + di) > u16(t.maxMana) ? s16Biased(t.maxMana - t.mana) : di;
        t.mana = s16Biased(t.mana + add);
        if (t.mana < 0) t.mana = 0;
        show(add);
        run.shown = true;
        break;
      }
      case 151:
        if (!dur) run.recastId = di;
        break;
      case 164:
        run.recastChance = di;
        break;
      default:
        // the 7c5c no-ops: 0, 23, 26, 52, 80, 86, 97, 98, 101, 108-115, 120, 122, 144, 153
        break;
    }
  }
  return run.killed;
}

/**
 * `_CAST_USER_TARGET`. See the header. `spell` is the record the DLL was handed (`*(spell far*)`); the recast of ability
 * 151 loads its own through `host.spell`.
 */
export function castUserTarget(h: CastUserTargetHost, spell: SpellTemplate, call: CastCall): number {
  const c = h.caster;
  const t = h.target;
  const si = h.casterUsr;
  const tu = h.targetUsr;
  const forced = (call.forced & 0xff) !== 0;
  const offensiveType = spell.spellType === 0 || spell.spellType === 1 || spell.spellType === 2;

  let castSucceeded = false; // [bp-0x23]
  let rMod = 0; // [bp-0x2a]
  let ret = 1; // [bp-0x3b]
  let skipPowerful = false; // [bp-0x3f]
  let immuneAll = false; // [bp-0x45]
  const run: Run = { shown: false, di: 0, amount: 0, killed: false, teleRoom: 0, teleMap: 0, recastId: 0, recastChance: 100 };
  const refuse = (text: string): number => {
    h.tellUser(si, text);
    return 0;
  };

  // 6b43: confusion
  if (h.confused()) {
    if (!h.autocombat) return 0;
    c.energy = 0;
    h.engageAutocombat(spell.id);
    return 0;
  }
  // 6b89: dead, or the line flag
  if (c.hp <= 0 || (c.f7ae & 0x80) !== 0) {
    if (!h.autocombat) return 0;
    h.displayAutocombatBroken(); // 6f4f
    return 0;
  }
  // 6bb2: `_CLEAR_SPELL_TOLD_FLAGS`
  h.told.caster = false;
  h.told.room = false;
  if (h.hasAbility("caster", 0x4f, true)) return refuse(`${RED}${dllLine("1170:3d4")}`); // DS:0x3ba
  const cls = h.classData(c.classId);
  if (!cls) return 0;
  if (cls.castingType === CLASS_KAI && !forced && h.hasAbility("caster", 0x9f, true)) {
    return refuse(`${RED}${dllLine("1170:3e7")}`); // 6c25
  }
  const room = h.room();
  if (!room) return 0;
  const arena = room.type === 5 && h.arenaFlag;
  c.f6e2 &= 0xfbfb;
  if (spell.spellType !== 3) t.f6e2 &= 0xfbfb;
  c.hidden = 0;
  if (offensiveType && si === tu) return refuse(dllLine("1170:6d6")); // DS:0x6d6

  // 6ce4: the protected-room gate
  if (!h.tournament && room.protectedRoom && h.sysopFlag(si) === 0 && (offensiveType || h.spellHasAbility(spell, 0x34))) {
    if (h.autocombat) {
      h.killAutocombat(); // 6f44
      h.displayAutocombatBroken();
      return 0;
    }
    if (h.displayProtectedReason()) return 0;
    return refuse(dllLine("1170:3fa")); // DS:0x3fa
  }

  // 6d88: a cast at oneself goes to _CAST_NO_TARGET unless the target code is 6
  if (si === tu && spell.target !== 6) return h.castNoTarget(spell, call.forced) & 0xff;

  if (forced) {
    // 6db5: the first switch (types 0-2: the PvP gate)
    if (offensiveType && !arena && !h.pvpGate() && h.sysopFlag(si) === 0) {
      return refuse(dllLine("1170:6fe")); // DS:0x6fe
    }
    // 6e1b: magery
    if (spell.mageryA !== 0 && (cls.castingType !== spell.mageryA || cls.magicLevel < spell.mageryB)) return 0;
    castSucceeded = true; // 6e4b
    if (offensiveType && !arena && h.addEvilPoints()) return 0; // 6e65
  }

  // 6e98: the target-code gate
  if (spell.target !== 0 && spell.target !== 2 && spell.target !== 8 && spell.target !== 6) {
    return refuse(`${RED}${dllLine("1170:73e")}`); // DS:0x62a
  }
  // 6edd: the same room as the caster
  if (t.room !== c.room || t.map !== c.map) {
    if (!h.autocombat) return 0;
    if ((c.f6e2 & 0x200) !== 0) {
      c.f70c = (c.f70c + 1) & 0xff;
      if (c.f70c > 1) {
        h.killAutocombat();
        h.displayAutocombatBroken();
        return 0;
      }
    }
    h.engageAutocombat(spell.id);
    return 0;
  }
  // 6f63
  c.f6e2 &= 0xfdff;
  h.stopUsersExit();
  if (u16(c.level) < u16(spell.level)) return refuse(dllLine("1170:6a6")); // DS:0x6a6

  // 6f8f: the pre-check table over the ten slots
  for (let j = 0; j < 10; j++) {
    switch (spell.abilities[j]?.id ?? 0) {
      case 52: // 6fc3
        if (!arena) {
          if (spell.spellType === 3 && !h.pvpGate() && h.sysopFlag(si) === 0) {
            return refuse(dllLine("1170:6fe"));
          }
          if (h.addEvilPoints()) return 0;
        }
        break;
      case 144: // 7037
        skipPowerful = true;
        break;
      case 74:
      case 75: // 703d: ability 81 of the target, asked with its own usrnum
        if (h.hasAbility("target", 0x51, false)) immuneAll = true;
        break;
      case 19: // 7058
        if (h.hasAbility("target", 0x15, true)) immuneAll = true;
        break;
      case 163: // 7076
        if (!componentCheck(h, spell, spell.abilities[j]?.value ?? 0)) return 0;
        break;
    }
  }
  // 70b0: a lasting poison-type spell on a poison-immune target
  if (!immuneAll && spell.duration !== 0 && spell.spellType === 0 && spell.typeOfAttack === 6 && h.hasAbility("target", 0x15, true)) {
    immuneAll = true;
  }
  // 70f1: the resource gate in the autocombat tick
  let stop = false; // [bp-0x2f]
  if ((u16(c.energy) < u16(spell.energy) || s16Biased(c.mana) < s16Biased(spell.manaCost)) && h.autocombat) {
    if (u16(c.energy) >= u16(spell.energy)) c.energy = u16(c.energy - u16(spell.energy));
    stop = true;
  }
  // 715f: the target's ability 139 against the spell level (driven: b1 regime 5)
  if (!h.autocombat && !skipPowerful && u16(h.abilityValue("target", 0x8b)) > u16(spell.level)) {
    return refuse(dllLine("1170:597", t.name)); // DS:0x597
  }

  // 71b4: the cast loop (one pass when forced)
  let counter = 0; // [bp-0x32]
  while (!stop && !run.killed && counter < 0x14) {
    let immune = immuneAll; // [bp-0x24]
    run.shown = false;
    counter++;
    if (forced) stop = true;
    else castSucceeded = false;
    if (cls.castingType === CLASS_KAI) castSucceeded = true;
    h.told.caster = false;
    h.told.room = false;
    const roll = genrnd(h.rng, 0, 100); // 71ef: the success roll, drawn in both modes

    if (!forced) {
      // 7202: the jump table sends types 0-2 to 728f and every other type to 7216
      const lands = (): boolean => {
        if (spell.difficulty >= 200) return true;
        return Math.min(s16Biased(c.spellcasting + spell.difficulty), 0x62) > roll;
      };
      if (offensiveType) {
        if (!h.autocombat && !arena && !h.pvpGate() && h.sysopFlag(si) === 0) {
          return refuse(dllLine("1170:6fe"));
        }
        if (!h.autocombat && spell.duration === 0) {
          // 731b: an instant offensive spell from the CAST command only starts the autocombat
          if (!arena && h.addEvilPoints()) return 0;
          h.tellUser(si, `${YELLOW}${dllLine("1170:4bc")}`);
          if ((call.param6 & 0xff) !== 0) {
            const attacked = `${YELLOW}${dllLine("1170:766", c.name)}`;
            h.tellUser(tu, attacked, (t.f6ed & 2) !== 0 ? { prompt: true, interrupt: true, attack: true } : { prompt: true, attack: true });
            h.tellRoom(`${YELLOW}${dllLine("1170:77f", c.name, t.name)}`, si, tu, 0);
          }
          c.energy = 0;
          h.engageAutocombat(spell.id);
          return 1;
        }
        if (lands()) castSucceeded = true;
      } else {
        // 7216
        stop = true;
        if ((c.f6ed & 4) === 0) {
          return refuse(dllLine("1170:4f8", cls.castingType === CLASS_KAI ? dll("1170:519") : dll("1170:529")));
        }
        c.f6ed &= 0xfffb;
        if (lands()) castSucceeded = true;
      }
    }

    // 74df
    if (castSucceeded) rMod = spellRandomModifier(h, spell);
    if (u16(c.energy) < u16(spell.energy) || s16Biased(c.mana) < s16Biased(spell.manaCost)) {
      // 8e76: the resource refusal
      if (!h.autocombat) {
        if (u16(c.energy) < u16(spell.energy)) {
          const line = `${RED}${dllLine("1170:4f8", cls.castingType === CLASS_KAI ? dll("1170:519") : dll("1170:529"))}`;
          h.tellUser(si, line);
          // 8ecf jumps back to 8f28, a second _TELL_USER with nothing prf'd: it resends the line (_TELL_USER only resets PRFPTR,
          // cast_user_target), so the player sees it twice (SYS-spells/cmt-energy-refusal-doubled)
          h.tellUser(si, line);
        } else if (s16Biased(c.mana) < s16Biased(spell.manaCost)) {
          const cd = h.classData(c.classId);
          if (!cd) return 0;
          h.tellUser(
            si,
            `${RED}${dllLine("1170:659", cd.castingType === CLASS_KAI ? dll("1170:675") : dll("1170:68e"))}`,
          );
        } else h.tellUser(si, "");
      } else {
        if (u16(c.energy) >= u16(spell.energy)) c.energy = u16(c.energy - u16(spell.energy));
        stop = true;
      }
      if (counter === 1) ret = 0;
    } else {
      // 7525
      if (h.itemSpellImmune(spell.id)) immune = true;
      else if (spell.typeOfResists === 2 || (h.hasAbility("target", 0x33, true) && spell.typeOfResists === 1)) {
        if (castSucceeded && genrnd(h.rng, 1, 100) <= Math.min(u16(t.spellAccuracy) >> 1, 0x62)) immune = true;
      }
      if (immune) {
        // 75ad: resisted (the energy spent whole, the mana by half)
        h.tellUser(si, `${DARK_CYAN}${dllLine("1170:797", spell.name, t.name)}`, { prompt: true });
        h.tellUser(tu, `${DARK_CYAN}${dllLine("1170:7d1", c.name, spell.name)}`, { prompt: true });
        h.tellRoom(`${DARK_CYAN}${dllLine("1170:7e8", t.name, c.name, spell.name)}`, si, tu, 10);
        c.energy = u16(c.energy - u16(spell.energy));
        c.mana = s16Biased(c.mana - Math.max(Math.trunc(s16Biased(spell.manaCost) / 2), 0));
      } else if (!castSucceeded) {
        // 76cc: fizzled
        h.tellUser(si, `${DARK_CYAN}${dllLine("1170:7fe", spell.name, t.name)}`, { prompt: true });
        h.tellUser(tu, `${DARK_CYAN}${dllLine("1170:827", c.name, spell.name)}`, { prompt: true });
        h.tellRoom(`${DARK_CYAN}${dllLine("1170:854", c.name, spell.name, t.name)}`, si, tu, 10);
        c.energy = u16(c.energy - u16(spell.energy));
        c.mana = s16Biased(c.mana - Math.max(Math.trunc(s16Biased(spell.manaCost) / 2), 0));
      } else {
        // 77f5: the cast lands
        c.energy = u16(c.energy - u16(spell.energy));
        c.mana = s16Biased(c.mana - Math.max(s16Biased(spell.manaCost), 0));
        // the amount: level capped at levelCap, bounds scaled as trunc(s16(incr * L) / lvls), one draw, then (100 - R)%
        const L = s16Biased(spell.levelCap) > 0 && u16(c.level) > u16(spell.levelCap) ? spell.levelCap : c.level;
        const maxPart = spell.lvlsMaxIncr > 0 ? Math.trunc(s16Biased(spell.maxIncrease * L) / spell.lvlsMaxIncr) : 0;
        const minPart = spell.lvlsMinIncr > 0 ? Math.trunc(s16Biased(spell.minIncrease * L) / spell.lvlsMinIncr) : 0;
        let lo = s16Biased(spell.min + minPart);
        const hi = s16Biased(spell.max + maxPart);
        if (lo > hi) lo = hi;
        run.amount = s16Biased(genrnd(h.rng, 0, s16Biased(hi - lo + 1)) + lo);
        run.amount = s16Biased(Math.trunc((run.amount * (100 - rMod)) / 100));
        if (h.sysopFlag(si) === 1) {
          h.sysopLine(si, dllLine("1170:880", lo, hi, spell.min, spell.max, run.amount)); // DS:0x880
        }

        // 79de..7b3c: the dispel pre-pass (abilities 122 and 153), one removal per slot
        let dispelDone = false; // [bp-0x40]
        for (let j = 0; j < 10; j++) {
          const id = spell.abilities[j]?.id ?? 0;
          if (id !== 0x7a && id !== 0x99) continue;
          const di = (spell.abilities[j]?.value ?? 0) !== 0 ? spell.abilities[j].value : run.amount;
          for (let k = 0; k < 10; k++) {
            const s = t.activeSpells[k];
            if (!s || s.spellId === 0 || s.spellId !== di) continue;
            const sd = h.spell(s.spellId);
            if (!sd) {
              t.activeSpells[k] = null;
              continue;
            }
            if (!run.shown) h.displaySpellSuccess(si, tu, spell, di);
            run.shown = true;
            t.activeSpells[k] = null;
            h.terminateSpell(sd, s, id === 0x7a);
            dispelDone = true;
            stop = true;
            break;
          }
        }
        // 7b48: a removal skips the effect loop, the teleport tail and the recast (straight to 8fe6)
        if (dispelDone) return finish();

        runAbilities(h, spell, run, arena);
        // 8de7: the teleport tail
        if (!run.killed && run.teleRoom !== 0 && run.teleMap !== 0 && h.mapEnabled(run.teleMap)) {
          if (!run.shown) h.displaySpellSuccess(si, si, spell, run.di);
          t.f6e6 = 0xffff;
          h.stopFollowing();
          h.teleportTarget(run.teleRoom, run.teleMap);
        }
      }
    }

    // 8f70: the 151 recast (a fresh cast of the named spell at the same target with the same call)
    if (!run.killed && run.recastId !== 0 && genrnd(h.rng, 0, 100) < run.recastChance) {
      const rs = h.spell(run.recastId);
      if (rs) castUserTarget(h, rs, call);
      run.recastId = 0;
      run.recastChance = 100;
      stop = true;
    }
  }
  return finish();

  /** 8fe6: the common tail. */
  function finish(): number {
    if (run.killed) return 2;
    if (h.autocombat) {
      if (s16Biased(c.mana) < s16Biased(spell.manaCost)) c.energy = 0;
      h.engageAutocombat(spell.id);
    }
    h.recalc();
    return ret;
  }
}
