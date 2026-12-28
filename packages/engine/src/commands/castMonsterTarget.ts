import type { SpellTemplate } from "../types/templates.js";
import type { ActiveSpell } from "../types/player.js";
import type { Rng } from "../util/rng.js";
import { genrnd } from "../combat/resolve.js";
import { killExp } from "../combat/killExp.js";
import { castSpellDuration } from "./spellMath.js";
import { sillySpellText, componentCheck, type CutUser, type Told } from "./castUserTarget.js";
import { dll, dllLine } from "../originals/text.js";
import { s16Biased, u16 } from "../util/int16.js";

/**
 * `_CAST_MONSTER_TARGET(spell, caster usrnum, monster id lo, hi, forced)` (WCCMMUD.DLL): the player-spell resolver
 * for a spell cast at a room monster. Manifest row `SYS-spells/cast-monster-target` (strict tier: combat-RNG, byte-exact incl.
 * genrnd draw order).
 *
 * Sourced from the capstone disassembly; the decode, with every address, is `mmud/docs/cast-monster-target-decode.md` (Ghidra
 * lost the 41-entry effect table and the 7-entry pre-pass table). The shape is `_CAST_USER_TARGET`'s
 * (castUserTarget.ts); the differences that matter: the target gate admits codes 4, 6 and 8; there is no PvP gate; a kill still
 * returns 1; the pre-pass aborts (23 Kill Dead, 80 Affects Animal, 108 Affects Living) and the 139 check print line
 * ; the fizzle line names no target; the mana of a landed cast is charged only while it is above 0.
 *
 * Returns AL: 0 = refused / aborted / nothing happened, 1 = the cast ran (a fizzle, a resist, the CAST command's engage and a kill
 * are all 1). Called two ways: the CAST command (`autocombat` clear: an instant offensive spell only engages autocombat and
 * returns 1) and the autocombat tick (`autocombat` set: the cast itself, repeating up to 20 times while a type 0-2 spell neither
 * kills nor runs dry, decode Q1).
 *
 * Black boxes (host hooks): `_CHECK_CONFUSION`, `_DISPLAY_SPELL_SUCCESS` (target usrnum -1, the monster's name), the summon
 * (`_GENERATE_MONSTER` + the follower writes), the room-item clear (143), the component scan (163), `_ADD_EVIL_POINTS`,
 * `_DISPLAY_PROTECTED_REASON`, the autocombat entry points, `_CHECK_KILL_MONSTER`, `_DISTRIBUTE_EXPERIENCE`. Everything else,
 * including `_ADD_CAST_SPELL_TO_MONSTER`, `_SILLY_SPELL` and, is ported here.
 *
 * Diffed against the DLL by castMonsterTarget.drivenDiff.test.ts (scripts/dll-driver/gen-cast-monster-target.py: the loop count,
 * the gates, the pre-pass, every effect-table id, the recast, kai, the resist types, the engage block and the guardian). Output
 * convention as castUserTarget.ts: one string per `_TELL_USER`, the trailing `\r` excluded, the leading line-erase omitted, colour kept.
 */


/** The monster instance words this function reads or writes (`_GET_MONSTER_DATA`). */
export interface CmtMonster {
  id: number; // +0x00 dword
  templateId: number; // +0x04 dword
  name: string; // +0x8e
  map: number; // +0x0c
  room: number; // +0x10
  poison: number; // +0x14
  energy: number; // +0x16
  hp: number; // +0x18
  /** +0x1a: the name of the player it locks ('' = none; the engine's `aggroTarget`). */
  lockName: string;
  alignment: number; // +0x106
  followChance: number; // +0x108
  lostTargetCounter: number; // +0x114 byte
  f120: number; // +0x120 flag word (bit 0 = enslaved)
  group: number; // +0x124
  dirty: number; // +0x135 byte
  /** Five slots: id +0x13c / power +0x146 / duration +0x150 (null = id 0). */
  activeSpells: (ActiveSpell | null)[];
}

/** The template words (`_GET_KNOWN_MONSTER_DATA`). */
export interface CmtTemplate {
  group: number; // +0x54
  expMulti: number; // +0x56 dword
  follow: number; // +0x6a
  magicResist: number; // +0x6c
  experience: number; // +0x6f dword
  maxHp: number; // +0x73
  undead: number; // +0xa8 byte
  charmLevel: number; // +0x118
  charmResist: number; // +0x190
  /** +0x79+2i ids / +0x8d+2i values. */
  abilities: { id: number; value: number }[];
}

export interface CastMonsterTargetHost {
  rng: Rng;
  caster: CutUser;
  casterUsr: number;
  /** The two told flags (DLL globals shared with `_CAST_NO_TARGET` / `_CAST_USER_TARGET`). */
  told: Told;

  // ---- DLL globals --------------------------------------------------------------------------------------------
  /** set while the autocombat tick is calling (the CAST command runs with it clear). */
  autocombat: boolean;
  /** 2 (tournament mode skips the protected-room gate). */
  tournament: boolean;
  /** (the arena flag). */
  arenaFlag: boolean;
  /** [usrnum * 8]: 1 = sysop debug lines, nonzero = bypasses the protected room and prints the DEBUG refusals. */
  sysopFlag(usr: number): number;

  // ---- lookups ------------------------------------------------------------------------------------------------
  /** `_GET_MONSTER_DATA(id)`. */
  monster(id: number): CmtMonster | undefined;
  /** `_GET_KNOWN_MONSTER_DATA(template id)`. */
  template(m: CmtMonster): CmtTemplate | undefined;
  /** The caster room's fifteen monster slots (room +0x400+4i; 0 = empty). */
  roomMonsterIds(): number[];
  /** `_ALLOC_GET_SPELL_DATA`. */
  spell(id: number): SpellTemplate | undefined;
  /** `_GET_CLASS_DATA`: class+0x40 (casting type, 5 = kai) and +0x42 (magic level). Undefined = no class record. */
  classData(classId: number): { castingType: number; magicLevel: number } | undefined;
  /** `_GET_ROOM_DATA` of the caster's map/room: +0x43c (5 = arena) and +0x55b & 1 (Protected). Undefined = none. */
  room(): { type: number; protectedRoom: boolean } | undefined;
  /** `_USER_HAS_ABILITY(id, -1, caster)`. */
  hasAbility(id: number): boolean;
  /** `_GET_USER_ABILITY_VALUE(id, -1, caster)`. */
  abilityValue(id: number): number;
  /** `_GET_MONSTER_ABILITY_VALUE(id, 0, 0, inst, tmpl)` (combat/fighter.ts `getMonsterAbilityValue`). */
  monsterAbilityValue(m: CmtMonster, id: number): number;
  /** `_MONSTER_HAS_ABILITY(id, 0, inst, tmpl)` (combat/fighter.ts `monsterHasAbility`). */
  monsterHasAbility(m: CmtMonster, id: number): boolean;

  // ---- output ----------------------------------------------------------------------------------------------------
  /** `_TELL_USER(usr)` of the PRF buffer; `prompt` = `_PRF_PROMPT(usr)` came before it. */
  tellUser(usr: number, text: string, opts?: { prompt?: boolean }): void;
  /** `_TELL_ROOM(caster map, room, exclude1, exclude2, tail, 1, 1, 0xff)`. */
  tellRoom(text: string, exclude1: number, exclude2: number, tail: number): void;
  /** The sysop's debug lines (DS:0x880 / 0x8ac, the ability name from the table at 1160). */
  sysopLine(usr: number, text: string): void;
  abilityName?(id: number): string | undefined;
  /** `_SILLY_SPELL`'s audit-log half (`_INTERNAL_ERROR`, no player-visible text). */
  sillyLog?(usr: number, spell: SpellTemplate, kind: number): void;
  /** `_DISPLAY_SPELL_SUCCESS(casterUsr, -1, spell, caster, monster name, value)`. */
  displaySpellSuccess(spell: SpellTemplate, monsterName: string, value: number): void;

  // ---- black-box callees ---------------------------------------------------------------------------------------
  /** `_CHECK_CONFUSION(usr, caster)`. */
  confused(): boolean;
  /** `_ADD_EVIL_POINTS(caster usr, -1, 10, 0xb, 0)`: true = refused. */
  addEvilPoints(): boolean;
  /** `_DISPLAY_PROTECTED_REASON(caster)`: true = it printed its own text (the DS:0x3fa line is skipped). */
  displayProtectedReason(): boolean;
  /** `_ENGAGE_AUTOCOMBAT(casterUsr, -1, monster id, 1, spellId)`. */
  engageAutocombat(monsterId: number, spellId: number): void;
  /** `_DISPLAY_AUTOCOMBAT_BROKEN(casterUsr, 0)`. */
  displayAutocombatBroken(): void;
  /** `(caster, usr, spell, value)` (ability 163): true = the component was found and spent. */
  consumeComponent(value: number): boolean;
  /** `_CHECK_KILL_MONSTER(inst, usr)`: true = the monster died (the death pipeline ran). */
  checkKillMonster(m: CmtMonster): boolean;
  /** `_DISTRIBUTE_EXPERIENCE(casterUsr, xp, -1, monster id, caster map/room)`. */
  distributeExperience(m: CmtMonster, xp: number): void;
  /** `_KILL_AUTOCOMBAT_AGAINST_MONSTER(monster id)`. */
  killAutocombatAgainstMonster(monsterId: number): void;
  /**
   * Ability 12: `_GENERATE_MONSTER(caster map/room, -1, template = value, 0, 0xfde8, -1, 0, 1)`; when it made one, the new
   * monster's +0x135 = 1, +0x88 = `summoner`'s id, every EMPTY follower slot of `summoner` (+0x60+4k) = the new id, +0x114 = 0.
   */
  summon(summoner: CmtMonster, value: number): void;
  /** Ability 143: `(caster map/room, value)`. */
  clearRoomItem(value: number): void;
}

// ---- strings (DS 1170, the trailing \r excluded) ---------------------------------------------------------------------
const RED = "\x1b[1;31;40m"; // DS:0x3ba, and (behind the line erase) 0x62a
const DARK_CYAN = "\x1b[0;36m"; // DS:0x180 (erase + this)
const YELLOW = "\x1b[0;33m"; // DS:0x492 (erase + this)

const CLASS_KAI = 5;
const GROUP_SPECIAL = 0x25;

/** Every id in the effect dispatch table. An id outside it takes the a468 default. */
const TABLE_IDS = new Set([
  0, 1, 6, 8, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 23, 26, 52, 53, 80, 86, 95, 97, 98, 101, 108, 109, 110, 111, 112, 113, 114,
  115, 120, 122, 143, 144, 148, 150, 151, 153, 164,
]);

/** The effect table's ids, for the census of what can reach a monster's spell slots (world/monsterSpells.census.test.ts). */
export const CMT_TABLE_IDS: ReadonlySet<number> = TABLE_IDS;

/** `SAMEAS`: case-insensitive equality. */
const sameAs = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

interface Run {
  /** [bp-0x2e]: the display / timed add already done this iteration. */
  shown: boolean;
  /** [bp-0x1e]: the rolled amount (a slot value of 0 falls back to it). */
  amount: number;
  /** [bp-0x33]. */
  killed: boolean;
  /** [bp-0x40] / [bp-0x42]: the 151 recast id and the 164 chance. */
  recastId: number;
  recastChance: number;
  /** [bp-0x2c]: the monster's magic resistance. */
  mr: number;
}

export function castMonsterTarget(h: CastMonsterTargetHost, spell: SpellTemplate | undefined, monsterId: number, forcedWord: number): number {
  const c = h.caster;
  if (!spell) return 0; // 93c3: a null spell or player
  const si = h.casterUsr;
  const forced = (forcedWord & 0xff) !== 0;
  let m = h.monster(monsterId); // 9382; checked at 9518
  const offensive = spell.spellType >= 0 && spell.spellType <= 2;
  let success = false; // [bp-0x25]
  let resistPct = 0; // [bp-0x2a]
  let skipImmunity = false; // [bp-0x37]
  let ret = 1; // [bp-0x34]
  const run: Run = { shown: false, amount: 0, killed: false, recastId: 0, recastChance: 100, mr: 0 };
  const refuse = (text: string): number => {
    h.tellUser(si, text);
    return 0;
  };

  // 93dd: confusion
  if (h.confused()) {
    if (!h.autocombat) return 0;
    c.energy = 0;
    h.engageAutocombat(monsterId, spell.id);
    return 0;
  }
  // 941c: dead, or the line flag
  if (c.hp <= 0 || (c.f7ae & 0x80) !== 0) {
    if (h.autocombat) h.displayAutocombatBroken();
    return 0;
  }
  // 9451: `_CLEAR_SPELL_TOLD_FLAGS`
  h.told.caster = false;
  h.told.room = false;
  if (h.hasAbility(0x4f)) return refuse(`${RED}${dllLine("1170:3d4")}`); // DS:0x3ba
  const cls = h.classData(c.classId);
  if (!cls) return 0;
  if (cls.castingType === CLASS_KAI && !forced && h.hasAbility(0x9f)) return refuse(`${RED}${dllLine("1170:3e7")}`);
  // 94d8: the target-code gate
  if (spell.target !== 4 && spell.target !== 8 && spell.target !== 6) {
    return refuse(`${RED}${dllLine("1170:976")}`);
  }
  // 9518: the monster
  if (!m) {
    if (h.sysopFlag(si) !== 0) h.tellUser(si, dllLine("1170:9a1")); // DS:0x9a1
    return 0;
  }
  const t = h.template(m);
  if (!t) return 0;
  // 957e: the same room as the caster
  if (m.map !== c.map || m.room !== c.room) {
    if (h.autocombat) return 0;
    return refuse(dllLine("1170:9bf", m.name)); // DS:0x9bf
  }
  if (u16(c.level) < u16(spell.level)) return refuse(dllLine("1170:9d8")); // DS:0x9d8
  const room = h.room();
  if (!room) return 0;
  const arena = room.type === 5 && h.arenaFlag;
  c.f6e2 &= 0xfdff; // 9626
  // 962d: the protected-room gate
  if (!h.tournament && room.protectedRoom && h.sysopFlag(si) === 0) {
    if (h.displayProtectedReason()) return 0;
    return refuse(dllLine("1170:3fa")); // DS:0x3fa
  }
  // 9696: (spell_can_hit_monster): the monster's ability 158, its active spells' included, against the spell's
  const required = h.monsterAbilityValue(m, 158);
  if (required !== 0 && (spell.abilities.find((a) => a.id === 158)?.value ?? 0) !== required) {
    return refuse(dllLine("1170:a10")); // DS:0xa10
  }

  /**
   * The wake-up block (97a7 / 9988 / 9ee8): a monster not enslaved and not of group 0x25 takes the lock on a roll under its
   * follow chance (+0x108), or whenever its alignment is 3, 0 or 4, unless it is group 5 and already locked.
   */
  const wake = (mon: CmtMonster): void => {
    if ((mon.f120 & 1) !== 0 || mon.group === GROUP_SPECIAL) return;
    const roll = genrnd(h.rng, 1, 100);
    if (!(roll < mon.followChance || mon.alignment === 3 || mon.alignment === 0 || mon.alignment === 4)) return;
    if (mon.group === 5 && mon.lockName !== "") return;
    mon.dirty = 1;
    mon.lockName = c.name;
    mon.lostTargetCounter = 0;
  };
  /** 971b / 98fc: the evil gate in front of the wake (false = refused, return 0). */
  const evilThenWake = (mon: CmtMonster): boolean => {
    if (arena || (mon.alignment !== 0 && mon.alignment !== 4) || sameAs(mon.lockName, c.name)) return true;
    if (h.addEvilPoints()) return false;
    wake(mon);
    return true;
  };

  // 96a9: the forced block
  if (forced) {
    if (spell.mageryA !== 0) {
      // 96b5: both arms return 0 (decode Q2)
      if ((cls.castingType !== spell.mageryA || cls.magicLevel < spell.mageryB) && h.sysopFlag(si) !== 0) {
        h.tellUser(si, dllLine("1170:a4b")); // DS:0xa4b
      }
      return 0;
    }
    success = true; // 9700
    if (offensive && !evilThenWake(m)) return 0; // table b2b9
  }
  // 9821: the caster unhides
  c.f6e2 &= 0xfbfb;
  c.hidden = 0;

  // 983c: the resources, then the pre-pass
  let done = false; // [bp-0x2f]
  if (u16(c.energy) < u16(spell.energy) || s16Biased(c.mana) < s16Biased(spell.manaCost)) {
    if (h.autocombat) {
      if (u16(c.energy) >= u16(spell.energy)) c.energy = u16(c.energy - u16(spell.energy));
      done = true;
    }
  } else {
    // 9866: the pre-pass table over the ten slots
    for (let j = 0; j < 10; j++) {
      const a = spell.abilities[j];
      switch (a?.id ?? 0) {
        case 6: // 98ee: Enslave Creature: the charm resistance is the MR
          run.mr = s16Biased(t.charmResist);
          break;
        case 23: // 9899: Kill Dead on a living monster
          if (t.undead === 0) return refuse(dllLine("1170:597", m.name)); // 9add
          break;
        case 52: // 98fc
          if (!evilThenWake(m)) return 0;
          break;
        case 80: // 98aa: Affects Animal on a monster without 78
          if (!h.monsterHasAbility(m, 0x4e)) return refuse(dllLine("1170:597", m.name));
          break;
        case 108: // 98cc: Affects Living on a monster with 109
          if (h.monsterHasAbility(m, 0x6d)) return refuse(dllLine("1170:597", m.name));
          break;
        case 144: // 9892
          skipImmunity = true;
          break;
        case 163: // 9a02: no component = 0 (the callee's failure arm has charged and told)
          if (!componentCheck(h, spell, a?.value ?? 0)) {
            if (h.sysopFlag(si) !== 0) h.tellUser(si, dllLine("1170:a7d")); // DS:0xa7d (one string: dll-strings.json splits it at the inner \r, 0xa9d)
            return 0;
          }
          break;
      }
    }
  }
  // 9aa4: the monster's ability 139 against the spell level (the CAST command only)
  if (!h.autocombat && !skipImmunity && u16(h.monsterAbilityValue(m, 0x8b)) > u16(spell.level)) {
    return refuse(dllLine("1170:597", m.name)); // DS:0x597
  }
  // 9af6: the magic resistance
  if (run.mr === 0) run.mr = Math.max(1, s16Biased(h.monsterAbilityValue(m, 0x24) + t.magicResist));
  const name = m.name; // 9b31: [bp-0x78]

  // 9b50: the cast loop (one pass when forced)
  let counter = 0; // [bp-0x32]
  while (!done && !run.killed && counter < 0x14) {
    run.shown = false;
    let resisted = false; // [bp-0x2d]
    if (forced) done = true;
    else success = false;
    if (cls.castingType === CLASS_KAI) success = true;
    counter++;
    h.told.caster = false;
    h.told.room = false;
    const roll = genrnd(h.rng, 0, 100); // 9b81: drawn in both modes

    if (!forced) {
      const lands = (): boolean => {
        if (spell.difficulty >= 200) return true;
        return Math.min(s16Biased(c.spellcasting + spell.difficulty), 0x62) > roll;
      };
      if (offensive) {
        // 9c23: the evil gate (the CAST command only)
        if (!h.autocombat && (m.alignment === 0 || m.alignment === 4) && !sameAs(m.lockName, c.name) && h.addEvilPoints()) return 0;
        if (!h.autocombat && spell.duration === 0) return engage(m);
        if (lands()) success = true;
      } else {
        // 9ba9
        done = true;
        if ((c.f6ed & 4) === 0) {
          return refuse(dllLine("1170:4f8", cls.castingType === CLASS_KAI ? dll("1170:519") : dll("1170:529")));
        }
        c.f6ed &= 0xfffb;
        if (lands()) success = true;
      }
    }

    // 9fa6: the monster's resistance for the attack type (types 0-2, table b27f)
    if (success && offensive) {
      const ability = ({ 0: 3, 1: 5, 2: 0x41, 3: 0x42, 5: 0x93, 6: 0x15 } as Record<number, number>)[spell.typeOfAttack];
      if (ability !== undefined) resistPct = s16Biased(h.monsterAbilityValue(m, ability));
    }
    // a065: the resources again
    if (u16(c.energy) < u16(spell.energy) || s16Biased(c.mana) < s16Biased(spell.manaCost)) {
      if (!h.autocombat) {
        // b031
        if (u16(c.energy) < u16(spell.energy)) {
          const line = `${RED}${dllLine("1170:4f8", cls.castingType === CLASS_KAI ? dll("1170:519") : dll("1170:529"))}`;
          h.tellUser(si, line);
          // b07d jumps to b0d6, a second _TELL_USER with nothing prf'd: it resends the line (_TELL_USER only resets PRFPTR,
          // + 8412 cast_monster_target), so the player sees it twice (SYS-spells/cmt-energy-refusal-doubled)
          h.tellUser(si, line);
        } else {
          const cd = h.classData(c.classId);
          if (!cd) return 0;
          h.tellUser(si, `${RED}${dllLine("1170:659", cd.castingType === CLASS_KAI ? dll("1170:675") : dll("1170:68e"))}`);
        }
      } else {
        // b0df
        if (u16(c.energy) >= u16(spell.energy)) c.energy = u16(c.energy - u16(spell.energy));
        done = true;
      }
      if (counter === 1) ret = 0;
    } else {
      // a092: the resist roll
      if (success && (spell.typeOfResists === 2 || (h.monsterHasAbility(m, 0x33) && spell.typeOfResists === 1))) {
        if (genrnd(h.rng, 1, 100) <= Math.min(0x62, Math.trunc(run.mr / 2))) resisted = true;
      }
      if (success && resisted) {
        // a103
        h.tellUser(si, `${DARK_CYAN}${dllLine("1170:797", spell.name, name)}`, { prompt: true });
        h.tellRoom(`${DARK_CYAN}${dllLine("1170:7e8", name, c.name, spell.name)}`, si, -1, 10);
        c.energy = u16(c.energy - u16(spell.energy));
        c.mana = s16Biased(c.mana - Math.max(Math.trunc(s16Biased(spell.manaCost) / 2), 0));
      } else if (!success) {
        // af48: fizzled
        c.energy = u16(c.energy - u16(spell.energy));
        c.mana = s16Biased(c.mana - Math.max(Math.trunc(s16Biased(spell.manaCost) / 2), 0));
        h.tellUser(si, `${DARK_CYAN}${dllLine("1170:1aa", spell.name)}`, { prompt: true });
        h.tellRoom(`${DARK_CYAN}${dllLine("1170:394", c.name, spell.name)}`, si, -1, 10);
      } else {
        // a1f6: the cast lands
        c.energy = u16(c.energy - u16(spell.energy));
        if (s16Biased(c.mana) > 0) c.mana = s16Biased(c.mana - Math.max(s16Biased(spell.manaCost), 0));
        const L = s16Biased(spell.levelCap) > 0 && u16(c.level) > u16(spell.levelCap) ? spell.levelCap : c.level;
        const maxPart = spell.lvlsMaxIncr > 0 ? Math.trunc(s16Biased(spell.maxIncrease * L) / spell.lvlsMaxIncr) : 0;
        const minPart = spell.lvlsMinIncr > 0 ? Math.trunc(s16Biased(spell.minIncrease * L) / spell.lvlsMinIncr) : 0;
        let lo = s16Biased(spell.min + minPart);
        const hi = s16Biased(spell.max + maxPart);
        if (lo > hi) lo = hi;
        run.amount = s16Biased(genrnd(h.rng, 0, s16Biased(hi - lo + 1)) + lo); // a307
        run.amount = s16Biased(Math.trunc((run.amount * (100 - resistPct)) / 100));
        if (h.sysopFlag(si) === 1) {
          h.sysopLine(si, dllLine("1170:880", lo, hi, spell.min, spell.max, run.amount)); // DS:0x880
        }
        runAbilities(h, spell, m, t, run, name);
      }
    }

    // b119: the 151 recast (a fresh cast of the named spell at the same monster with the same forced word)
    if (!run.killed && run.recastId !== 0 && genrnd(h.rng, 0, 100) < run.recastChance) {
      castMonsterTarget(h, h.spell(run.recastId), monsterId, forcedWord);
      run.recastId = 0;
      run.recastChance = 100;
      done = true;
    }
  }
  // b18c
  if (!run.killed && h.autocombat) {
    if (s16Biased(c.mana) < s16Biased(spell.manaCost)) c.energy = 0;
    h.engageAutocombat(monsterId, spell.id);
  }
  return ret;

  /** 9c9c: an instant offensive spell from the CAST command only starts the autocombat (the guardian may step in). */
  function engage(target: CmtMonster): number {
    const sp = spell!;
    h.tellUser(si, `${YELLOW}${dllLine("1170:4bc")}`); // DS:0x492
    let id = monsterId;
    let mon: CmtMonster | undefined = target;
    // 9cc0: the template's ability 146 (Guarded by Monster), the last slot wins
    let guardTemplate = 0;
    for (const a of h.template(target)?.abilities ?? []) if (a.id === 0x92) guardTemplate = a.value;
    if (guardTemplate !== 0) {
      const original = target.name; // DS:0x10e
      target.lockName = c.name;
      let guardId = 0;
      for (const gid of h.roomMonsterIds()) {
        const g = gid !== 0 ? h.monster(gid) : undefined;
        if (!g || g.templateId !== guardTemplate || g.id === id) continue;
        guardId = g.id;
        g.lockName = c.name;
      }
      if (guardId !== 0) {
        id = guardId;
        mon = h.monster(id);
        if (!mon) return 0;
        h.tellUser(si, dllLine("1170:aaa", mon.name, original)); // DS:0xaaa
      }
    }
    mon = h.monster(id);
    if (!mon) return 0;
    h.tellRoom(`${YELLOW}${dllLine("1170:ac2", c.name, sp.name, mon.name)}`, si, -1, 0); // DS:0xac2
    c.energy = 0;
    h.engageAutocombat(id, sp.id);
    wake(mon); // 9ece
    return 1;
  }
}

/** (ability 1): value * (100 + the caster's ability 165) / 100 in longs, stored as a word. */
function damageAmount(h: CastMonsterTargetHost, v: number): number {
  return s16Biased(Math.trunc((v * (100 + s16Biased(h.abilityValue(0xa5)))) / 100));
}

/** `_SILLY_SPELL(usr, spell, 2)`. */
function sillySpell(h: CastMonsterTargetHost, spell: SpellTemplate): void {
  h.tellUser(h.casterUsr, sillySpellText());
  h.sillyLog?.(h.casterUsr, spell, 2);
}

/**
 * `_ADD_CAST_SPELL_TO_MONSTER(monster, id, duration, value, spell, usr, caster)`: the duration scaled by the caster's
 * level (one possible draw), the same spell refreshed in place, else the first empty of five slots, the dirty flag; all five
 * taken =. Then `_DISPLAY_SPELL_SUCCESS(usr, -1,...)`.
 */
function addCastSpellToMonster(h: CastMonsterTargetHost, spell: SpellTemplate, m: CmtMonster, value: number, name: string): void {
  const duration = castSpellDuration(spell, { level: h.caster.level, ability166: h.abilityValue(166) }, h.rng);
  let k = m.activeSpells.findIndex((s) => s != null && s.spellId === spell.id);
  if (k < 0) k = m.activeSpells.findIndex((s) => s == null || s.spellId === 0);
  if (k < 0) {
    if (!h.told.caster) h.tellUser(h.casterUsr, `${DARK_CYAN}${dllLine("1170:1aa", spell.name)}`, { prompt: true });
    return;
  }
  m.activeSpells[k] = { spellId: spell.id, power: value, duration };
  m.dirty = 1;
  h.displaySpellSuccess(spell, name, value);
}

/** a38d: the effect loop over the ten ability slots (table). */
function runAbilities(h: CastMonsterTargetHost, spell: SpellTemplate, m: CmtMonster, t: CmtTemplate, run: Run, name: string): void {
  const c = h.caster;
  const display = (value: number): void => {
    if (!run.shown) h.displaySpellSuccess(spell, name, value);
    run.shown = true;
  };
  const timedAdd = (value: number): void => {
    if (!run.shown) addCastSpellToMonster(h, spell, m, value, name);
    run.shown = true;
  };
  const aggro = (lost: number): void => {
    m.dirty = 1;
    m.lockName = c.name;
    m.lostTargetCounter = lost;
  };
  /** ad08: the monster turns on the caster on a roll under its template's follow chance (no draw for group 0x25). */
  const retaliate = (): void => {
    if (t.group !== GROUP_SPECIAL) {
      if (genrnd(h.rng, 1, 100) < t.follow) aggro(0);
    } else if (sameAs(m.lockName, c.name)) m.lostTargetCounter = 0;
  };
  /** aea8: the heal / cure aggro (roll ABOVE the follow chance, +0x114 = 1). */
  const healAggro = (): void => {
    if (t.group !== GROUP_SPECIAL && genrnd(h.rng, 1, 100) > t.follow) aggro(1);
  };
  /** a92f: the kill epilogue. */
  const killed = (): boolean => {
    if (!h.checkKillMonster(m)) return false;
    run.killed = true;
    h.distributeExperience(m, killExp(t));
    h.killAutocombatAgainstMonster(m.id);
    return true;
  };

  for (let i = 0; i < 10 && !run.killed; i++) {
    const a = spell.abilities[i];
    const id = a?.id ?? 0;
    const v = (a?.value ?? 0) !== 0 ? a!.value : run.amount;
    if (h.sysopFlag(h.casterUsr) === 1 && id > 0 && id <= 0xbe) h.sysopLine(h.casterUsr, dllLine("1170:8ac", h.abilityName?.(id) ?? "", v)); // DS:0x8ac
    if (!TABLE_IDS.has(id)) {
      // a468: the default
      if (spell.duration === 0) sillySpell(h, spell);
      else timedAdd(v);
      continue;
    }
    switch (id) {
      case 1: {
        // a4d0: damage ignoring armour
        m.dirty = 1;
        const d = damageAmount(h, v);
        m.hp = s16Biased(m.hp - d);
        display(d);
        if (!killed()) retaliate();
        break;
      }
      case 6: // a7de: Enslave
        if (u16(c.level) < u16(t.charmLevel)) break;
        if (spell.duration !== 0) timedAdd(v);
        aggro(1);
        m.f120 |= 1;
        break;
      case 8: // a88c: Steal Hit Points
        if (spell.duration !== 0) {
          timedAdd(v);
          break;
        }
        m.dirty = 1;
        m.hp = s16Biased(m.hp - v);
        c.hp = s16Biased(c.hp + v);
        if (c.hp > c.maxHp) c.hp = c.maxHp;
        display(v);
        if (!killed()) retaliate();
        break;
      case 11: // a9f0: energy
        if (spell.duration !== 0) timedAdd(v);
        else {
          m.dirty = 1;
          m.energy = s16Biased(m.energy + v);
        }
        break;
      case 12: // aa3d: Summon (the display does not set the shown flag)
        if (spell.duration !== 0) sillySpell(h, spell);
        else {
          if (!run.shown) h.displaySpellSuccess(spell, name, v);
          h.summon(m, v);
        }
        break;
      case 17: {
        // a632: magic damage against the MR. Every product here is `imul; cwd; idiv` (a665, a710, a726): the high word is dropped
        // before the divide, so a product past 32767 wraps (a 1000-point rat missile lands for 835, not 1500)
        const boosted = s16Biased(v + Math.trunc(s16Biased(v * s16Biased(h.abilityValue(0xa5))) / 100));
        const mr = run.mr;
        const anti = h.monsterHasAbility(m, 0x33);
        let r = 0;
        if (anti) r = Math.max(0, Math.min(0x4b, Math.trunc(mr / 2)));
        else if (mr - 50 > 0) r = Math.min(0x32, Math.trunc((mr - 50) / 2));
        let d: number;
        if (r === 0) d = anti ? boosted : s16Biased(boosted + Math.trunc(s16Biased(boosted * s16Biased(50 - mr)) / 100));
        else d = s16Biased(boosted - Math.trunc(s16Biased(boosted * r) / 100));
        m.dirty = 1;
        m.hp = s16Biased(m.hp - d);
        display(d);
        if (!killed()) retaliate();
        break;
      }
      case 18: {
        // ab82: Heal, capped at the template's max hp
        if (spell.duration !== 0) {
          timedAdd(v);
          break;
        }
        const add = m.hp + v > t.maxHp ? t.maxHp - m.hp : v;
        if (add === 0) break;
        m.dirty = 1;
        m.hp = s16Biased(m.hp + add);
        display(v);
        healAggro();
        break;
      }
      case 19: // ac53: Poison
        if (h.monsterHasAbility(m, 0x15)) break;
        if (spell.duration === 0) {
          m.dirty = 1;
          if (m.poison < v) m.poison = v;
          display(v);
          retaliate();
        } else {
          m.dirty = 1;
          if (m.poison < v) m.poison = v;
          retaliate();
          timedAdd(v);
        }
        break;
      case 20: // ae0b: Cure Poison
        if (spell.duration !== 0) {
          timedAdd(v);
          break;
        }
        m.dirty = 1;
        m.poison = Math.max(0, s16Biased(m.poison - v));
        display(v);
        healAggro();
        break;
      case 95: {
        // a5a4: Slay (hp -2, no retaliation)
        if (spell.duration !== 0) {
          sillySpell(h, spell);
          break;
        }
        m.dirty = 1;
        const amount = s16Biased(m.hp + 2);
        m.hp = s16Biased(m.hp - amount);
        display(amount);
        killed();
        break;
      }
      case 143: // a4a5
        h.clearRoomItem(v);
        break;
      case 151: // af16
        if (spell.duration === 0) run.recastId = v;
        break;
      case 164: // af2b
        run.recastChance = v;
        break;
      default:
        break; // a4a2 / ab7f: nothing for a monster
    }
  }
}
