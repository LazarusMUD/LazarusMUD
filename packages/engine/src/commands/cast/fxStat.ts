/** The effects loop's buff and stat family: the fall-through room add, hunger, thirst, the stat abilities and max hit points. Moved whole from commands/castNoTarget.ts (SYS-platform-beta/file-splits); that file's header holds the sources. */
import { noteGiven } from "../../world/spellGave.js";
import { addStatAbility } from "../../world/timedEffects.js";
import { s16 } from "../../util/int16.js";
import type { CastRun, CastFx } from "./shared.js";
import { sillySpell } from "./shared.js";
import { displaySpellSuccess } from "./display.js";
import { addDurationSpellToRoom, addCastSpellToUser } from "./durations.js";

// The fall-through: a lasting spell goes on the caster once (types 1 / 2 / 6) or through
// `_ADD_DURATION_SPELL_TO_ROOM` with this slot's value (types 3 / 5 / 9-13); an instant one is silly.
export function fxFallThrough(c: CastRun, fx: CastFx, local70: number, iVar6: number): void {
  const { h, spell, told, group, area, everyone } = c;
  if (spell.duration === 0) {
    sillySpell(h);
    return;
  }
  if (!fx.doneDisplay) {
    if (group || area) addDurationSpellToRoom(h, told, spell, iVar6, everyone);
    else addCastSpellToUser(h, told, spell, local70);
  }
  fx.doneDisplay = true;
}

// Alter Hunger (ABL_HUNGER). Self: a lasting spell = the ADD (refresh 1), as the fall-through (the
// tarot's every card); duration 0 adds to player+0xce and displays with the ABILITY SLOT INDEX as the target usrnum (sic;
// `castPorted` admits slot 0 only: the caster itself). Area: duration 0 does nothing at all, a lasting one is the room add.
export function fxHunger(c: CastRun, fx: CastFx, local70: number, iVar6: number): void {
  const { h, spell, p, told, group, area, everyone } = c;
  if (spell.duration !== 0) {
    if (!fx.doneDisplay) {
      if (group || area) addDurationSpellToRoom(h, told, spell, iVar6, everyone);
      else addCastSpellToUser(h, told, spell, local70);
    }
    fx.doneDisplay = true;
  } else if (!group && !area) {
    p.hunger = s16((p.hunger ?? 0) + local70);
    p.dirty = true;
    if (!fx.doneDisplay) displaySpellSuccess(h, told, spell, true, iVar6);
    fx.doneDisplay = true;
  }
}

// INT +0xa2 (target types 1/2/6 =); 45-49 = WIL STR HEA AGI CHR (+0xa4..+0xac
// the same body): an instant spell is silly. A lasting one: the ADD
// with refresh 0 unless a handler has displayed; a failed ADD (the same spell active: -2, all slots
// taken: -1) skips the ability. Else the stat += value and `_CALCULATE_SECONDARY_STATS(usrnum, 2)`.
// With the display already done the stat is added with no ADD at all, so a spell whose earlier
// ability refreshes the slot (491 card-priest: 69 then 45) adds the stat again on a repeat cast.
export function fxStat(c: CastRun, fx: CastFx, local70: number, iVar6: number, id: number): void {
  const { h, spell, p, told } = c;
  const { multi } = fx;
  if (spell.duration === 0 || multi) {
    sillySpell(h);
    return;
  }
  if (!fx.doneDisplay && addCastSpellToUser(h, told, spell, local70, p, false) < 0) return;
  fx.doneDisplay = true;
  addStatAbility(p, id, local70);
  noteGiven(p, spell.id, spell, id);
  p.dirty = true;
  h.recalc();
}

// Alter Thirst (ABL_THIRST). Self: a lasting spell = the ADD (driven: 503); duration 0 adds to player+0xd0 and sets
// no display (no-finding: +0xd0 is a dormant counter with no reader, world/playerTicks.ts). Area: duration 0 nothing, lasting = the room add.
export function fxThirst(c: CastRun, fx: CastFx, local70: number, iVar6: number): void {
  const { h, spell, p, told, group, area, everyone } = c;
  if (spell.duration !== 0) {
    if (!fx.doneDisplay) {
      if (group || area) addDurationSpellToRoom(h, told, spell, iVar6, everyone);
      else addCastSpellToUser(h, told, spell, local70);
    }
    fx.doneDisplay = true;
  } else if (!group && !area) {
    p.thirst = s16((p.thirst ?? 0) + local70);
    p.dirty = true;
  }
}

// Alter HP (ABL_ALTERHP): instant, or any area type: silly. Lasting on oneself: the ADD with refresh 0 unless a handler has told
// (a failed ADD skips it), then maxhp and hp both += amount and `_CALCULATE_SECONDARY_STATS(usrnum, 2)`
export function fxAlterHp(c: CastRun, fx: CastFx, local70: number, iVar6: number): void {
  const { h, spell, p, told, group, area } = c;
  if (spell.duration === 0 || group || area) {
    sillySpell(h);
    return;
  }
  if (!fx.doneDisplay && addCastSpellToUser(h, told, spell, local70, p, false) < 0) return;
  fx.doneDisplay = true;
  p.maxHp = s16(p.maxHp + local70);
  p.hp = s16(p.hp + local70);
  noteGiven(p, spell.id, spell, 88);
  p.dirty = true;
  h.recalc();
}
