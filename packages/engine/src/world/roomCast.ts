import { writtenSlot } from "./spellGave.js";
import type { GameData, RoomTemplate, SpellTemplate } from "../types/templates.js";
import { clearDragSlotOnly } from "../player/dragState.js";
import { genrnd } from "../combat/resolve.js";
import { loadMapEnabled } from "../player/loadValidation.js";
import { worldAnchors } from "../data/worldData.js";
import { RoomAttribute } from "./roomAttributes.js";
import { blue, int, prf, ptr, spellHasAbility, terminateSlot, type CastHost, type Word } from "../commands/castNoTarget.js";
import { dll } from "../originals/text.js";
import { s16, u16 } from "../util/int16.js";

/**
 * `_ROOM_CAST_ON_USER(usrnum, spell)`: a room's spell cast on an occupant with no caster. Callers
 * 's arrival hook (`arrivalSpell`, SYS-teleport-portals/room-cast-on-move), the MEDIUM tick
 * (`_MEDIUM_UPDATE_CHARACTER`, quests/host.ts `mediumRoomCast`), the type-0x16 spell exits (SYS-teleport-portals/spell-exits)
 * and the picklock / disarm trap springs (SYS-traps-picklock/trap-spells).
 *
 * Sourced from the decompile and the capstone disassembly of the 50-entry ability dispatch the decompile
 * lost (table, targets; each handler switches on the spell's target type +0xc8 through its own
 * 9-entry table: types 0, 2, 6 and 8 act, the others do nothing), its epilogue and the line printer
 * . Diffed against driven `_ROOM_CAST_ON_USER` calls over every spell a room names
 * (scripts/dll-driver/gen-room-cast-cases.py -> world/roomCast.drivenTrace.test.ts).
 *
 * The port covers what `roomCastPorted` admits; a room spell it refuses is not cast at all. Not ported (no
 * arrival room reaches them; the other callers' rows own them): the handlers 8, 11, 12, 15-17, 20, 44-49, 81, 84,
 * 85, 88, 95 and 143.
 *
 * Handler 157 (= `move_room_contents`, recovered source and; SYS-spells/room-cast-157) moves
 * the caster's room's coins and gettable items to room `value` (the slot's own value, else the rolled one) of the same map. It has
 * no target-type test and prints nothing; the floor move is `world/roomContents.ts` through the host's `moveRoomContents`.
 */
export interface RoomCastHost extends CastHost {
  /** The arrival hook's own nesting depth (`teleport` re-enters). */
  depth?: number;
  /** Handler 157: `move_room_contents(player room, map, to)` (world/roomContents.ts). Absent = the host has no floors. */
  moveRoomContents?(toRoom: number): void;
}

const RED = "\x1b[1;31m"; // colour table DS 1200:0x70, colour scheme 0 (player+0x7b4), the spell types 0-2

/** The dispatch table's ids that do something here; every other table id jumps straight to the epilogue. */
const ACTIVE = new Set([1, 8, 11, 12, 15, 16, 17, 18, 19, 20, 44, 45, 46, 47, 48, 49, 73, 81, 84, 85, 88, 95, 140, 141, 143, 148, 150, 157]);
const TABLE = new Set([
  0, 1, 6, 8, 11, 12, 15, 16, 17, 18, 19, 20, 23, 26, 44, 45, 46, 47, 48, 49, 52, 73, 80, 81, 84, 85, 86, 88, 95, 97, 98, 101,
  108, 109, 110, 111, 112, 113, 114, 115, 120, 122, 140, 141, 143, 144, 148, 150, 153, 157,
]);
/** The table and its acting ids, for the editor ability catalog's copy (game-model abilities.ts; harness/abilityCatalog.test.ts). */
export const ROOM_CAST_TABLE_IDS: ReadonlySet<number> = TABLE;
export const ROOM_CAST_ACTIVE_IDS: ReadonlySet<number> = ACTIVE;
const PORTED = new Set([1, 18, 19, 73, 140, 141, 148, 150, 157]);
/** The handlers' own switch on target type +0xc8 (tables): 0, 2, 6 and 8 act. */
const ACTS = new Set([0, 2, 6, 8]);


/** 's PRF arguments: msgStyle bit 0 = (value), clear = ("The room" DS, spell name, value). */
function lineArgs(spell: SpellTemplate, value: number): Word[] {
  return spell.msgStyle & 1 ? int(value) : [...ptr(0x23, dll("1278:23")), ...ptr(undefined, spell.name), ...int(value)];
}

/** The text hands the printer: castMsgB's line 2 (+0x56), or DS with no message record. */
function castText(gd: GameData, spell: SpellTemplate): string {
  const m = spell.castMsgB ? gd.messages.get(spell.castMsgB) : undefined;
  return m ? m.line2 : dll("1278:49").slice(0, -1); // the format itself, without its CR: the caller fills it
}

/**
 * True = the arrival / tick may cast this spell: every ability is one the port carries out, its text prints no stack
 * garbage, and every 148 text block is live (quests/host.ts `blockIsLive`, so a block never half-runs).
 */
export function roomCastPorted(gd: GameData, spellId: number, textBlockLive: (block: number) => boolean): boolean {
  const spell = gd.spells.get(spellId);
  if (!spell) return true; // _GET_SPELL_DATA fails: nothing happens
  const text = castText(gd, spell);
  if (text && prf(text, lineArgs(spell, 0)) === null) return false;
  const lo = Math.min(spell.min, spell.max);
  for (const a of spell.abilities) {
    if (ACTIVE.has(a.id) && !PORTED.has(a.id)) return false;
    if (a.id === 148 && !textBlockLive(a.value || lo)) return false;
    // a 148 with no value runs the rolled block: every block of the range must be live
    if (a.id === 148 && !a.value) for (let b = lo; b <= spell.max; b++) if (!textBlockLive(b)) return false;
  }
  return true;
}

/**
 * (text, usrnum, spell, value): the line erase, the spell-type colour, the text (if any) over
 * `lineArgs`, ability 115's message line 3 verbatim (`"%s\r"`), the prompt, `_TELL_USER`.
 */
function roomCastLine(h: RoomCastHost, spell: SpellTemplate, value: number): void {
  const gd = h.gameData;
  const text = castText(gd, spell);
  const id115 = spell.abilities.find((a) => a.id === 115)?.value ?? 0;
  const line3 = id115 ? gd.messages.get(id115)?.line3 ?? "" : "";
  let colour = spell.spellType === 3 ? blue(h.player) : RED; // slot 6 of the victim's palette, else slot 7 (1;31 under all four)
  if (text) {
    h.send(colour + (prf(text, lineArgs(spell, value)) ?? ""));
    colour = "";
  }
  if (line3) {
    h.send(colour + line3);
    colour = "";
  }
  if (colour) h.bareColour?.(colour);
  h.prompt();
}

/**
 * `_ADD_CAST_SPELL_TO_USER(usrnum, id, duration, value, spell, -1, NULL, 1)` as the room cast calls it: no caster, so
 * the duration is not scaled (no draw) and `_DISPLAY_SPELL_SUCCESS` returns at once (its caster pointer is NULL);
 * the same spell refreshed in place, else the first empty slot, else nothing (no refusal text: caster -1).
 */
function addRoomSpell(h: RoomCastHost, spell: SpellTemplate, value: number): void {
  const p = h.player;
  let k = p.activeSpells.findIndex((s) => s?.spellId === spell.id);
  if (k < 0) k = p.activeSpells.findIndex((s) => s == null);
  if (k < 0) return;
  p.activeSpells[k] = writtenSlot(p.activeSpells[k], spell, { spellId: spell.id, power: value, duration: spell.duration });
  p.dirty = true;
}

/** (player, spell): a worn item whose Negate long k (words 2k, 2k+1) equals the spell id. */
function wornImmune(h: RoomCastHost, spellId: number): boolean {
  for (const id of h.wornItemIds()) {
    const n = id ? h.gameData.items.get(id)?.negate : undefined;
    if (!n) continue;
    for (let k = 0; k < 10; k++) if (n[2 * k + 1] === 0 && n[2 * k] === spellId) return true;
  }
  return false;
}

/**
 * `_GET_SPELL_RANDOM_MODIFIER(spell, player)`: for spell types 0-2 the target's ability by TypeOfAttack
 * (+0xcc: 0 = 3, 1 = 5, 2 = 65, 3 = 66, 5 = 147, 6 = 21), else 0.
 */
function randomModifier(h: RoomCastHost, spell: SpellTemplate): number {
  if (spell.spellType < 0 || spell.spellType > 2) return 0;
  const id = ({ 0: 3, 1: 5, 2: 65, 3: 66, 5: 147, 6: 21 } as Record<number, number>)[spell.typeOfAttack];
  return id === undefined ? 0 : h.abilityValue(id);
}

export function roomCastOnUser(h: RoomCastHost, spellId: number): void {
  const gd = h.gameData;
  const p = h.player;
  const spell = gd.spells.get(spellId);
  if (!spell) return;
  // The resist: TypeOfResists 2, or 1 with ability 51; GENRDN(1,100) <= min(+0xc2 >> 1, 97) resists, silently.
  if (spell.typeOfResists === 2 || (h.hasAbility(51) && spell.typeOfResists === 1)) {
    if (genrnd(h.rng, 1, 100) <= Math.min(u16(p.spellAccuracy) >> 1, 97)) return;
  }
  if (wornImmune(h, spellId)) return;
  // The magnitude: one draw over [min(min, max), max], scaled by (100 - modifier) / 100 in longs.
  const lo = Math.min(spell.min, spell.max);
  const roll = s16(genrnd(h.rng, 0, spell.max - lo + 1) + lo);
  const value = s16(Math.trunc((roll * (100 - s16(randomModifier(h, spell)))) / 100));
  let added = false;
  let teleRoom = 0;
  let teleMap = 0;
  for (const a of spell.abilities) {
    if (!a.id) continue;
    let v = a.value !== 0 ? a.value : value;
    // [bp-3] = the lasting ADD, [bp-4] = an instant effect; [bp-0xd] = alive on entry
    let add = false;
    let instant = false;
    const alive = p.hp > 0;
    const acts = ACTS.has(spell.target);
    if (!TABLE.has(a.id)) {
      add = spell.duration !== 0;
    } else {
      switch (a.id) {
        case 1: // 0764: damage, or the lasting ADD
          if (!acts) break;
          if (spell.duration !== 0) {
            add = true;
            break;
          }
          p.hp = s16(p.hp - v);
          p.dirty = true;
          instant = true;
          // (-1, player): the knock-down, when this hit took HP from above 0 to 0 or below. No
          // `_CHECK_KILL_USER` here: the caller's own check finds a death (driven rc-*-dies).
          if (p.hp <= 0 && alive) h.dropsToGround();
          break;
        case 18: { // 0aa4: heal, clamped to max HP (signed); the clamped amount is the line's value
          if (!acts) break;
          if (spell.duration !== 0) {
            add = true;
            break;
          }
          const amt = s16(p.hp + v) > p.maxHp ? p.maxHp - p.hp : v;
          p.hp = s16(p.hp + amt);
          p.dirty = true;
          v = amt;
          instant = true;
          break;
        }
        case 150: { // 0b0c: mana, unsigned clamp, floored at 0
          if (!acts) break;
          if (spell.duration !== 0) {
            add = true;
            break;
          }
          const amt = u16(p.sp + v) > u16(p.maxSp) ? p.maxSp - p.sp : v;
          p.sp = Math.max(0, s16(p.sp + amt));
          p.dirty = true;
          v = amt;
          instant = true;
          break;
        }
        case 19: // (apply_room_spell_effect ABL_POISON): poison = max(poison, value), skipped under ability 21
          // (Poison Immunity, which also skips the line and the lasting ADD); a lasting spell adds the slot instead of printing at once
          if (!acts || h.hasAbility(21)) break;
          if (s16(p.poison ?? 0) < v) p.poison = v;
          p.dirty = true;
          if (spell.duration !== 0) add = true;
          else instant = true;
          break;
        case 73: // 062c: dispel (a lasting spell does nothing). Every slot whose spell carries ability
          // `v` (-1 = all; 0 = an empty ability slot) ends with its recast; a slot naming a missing spell is cleared.
          if (!acts || spell.duration !== 0) break;
          instant = true;
          for (let k = 0; k < p.activeSpells.length; k++) {
            const s = p.activeSpells[k];
            if (!s) continue;
            const sp = gd.spells.get(s.spellId);
            if (!sp) {
              p.activeSpells[k] = null;
              p.dirty = true;
            } else if (v === -1 || spellHasAbility(sp, v)) terminateSlot(h, k, true);
          }
          break;
        case 140:
          teleRoom = v;
          break;
        case 141:
          teleMap = v;
          break;
        case 148: // `_PERFORM_TEXT_BLOCK_AS_SPECIAL_COMMAND(usrnum, value)`, no line
          h.runTextBlock(v);
          break;
        case 157: // the room's coins and gettable items to room `v`; no line, no target test
          h.moveRoomContents?.(v);
          break;
        default: // the other table ids: straight to the epilogue (`roomCastPorted` keeps the unported ones off)
          break;
      }
    }
    // The epilogue: the first lasting ADD and its line, else an instant effect's line (each one prints)
    if (add && !added) {
      addRoomSpell(h, spell, v);
      roomCastLine(h, spell, v);
      added = true;
    }
    if (instant && !added) roomCastLine(h, spell, v);
  }
  // The teleport: both set and the map loads: the drag slot +0x6e6 = -1, `_STOP_FOLLOWING(usrnum, -1)`
  // then (usrnum, room, map, 0), whose own arrival hook runs (driven rc-1257: 8/637's black water).
  if (teleRoom !== 0 && teleMap !== 0 && loadMapEnabled(teleMap, undefined, worldAnchors(h.gameData))) {
    clearDragSlotOnly(p);
    h.stopFollowing?.();
    h.teleport(teleRoom, teleMap);
  }
}

/**
 * 's arrival hook: the destination's +0x5f1 spell, when its attributes carry 0x20 and
 * its spell long differs from the room the player stands in (0 = no cast). The hook runs BEFORE the new position is
 * written, so the cast acts on the room being left, and a teleport it makes is overwritten by the outer move's
 * position (driven arrive-1365-pit: the block's line 1 prints, the player stays in 12/2368).
 */
export function arrivalSpell(from: RoomTemplate | undefined, to: RoomTemplate | undefined): number {
  if (!from || !to || (to.attributes & RoomAttribute.CastOnEntry) === 0) return 0;
  return (to.roomSpell ?? 0) !== (from.roomSpell ?? 0) ? to.roomSpell ?? 0 : 0;
}
