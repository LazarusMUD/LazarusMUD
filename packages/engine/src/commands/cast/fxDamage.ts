/** The effects loop's damage family: damage, resisted damage and Enslave. Moved whole from commands/castNoTarget.ts (SYS-platform-beta/file-splits); that file's header holds the sources. */
import { s16, u16 } from "../../util/int16.js";
import type { CastRun, CastFx } from "./shared.js";
import { afterDamage, sillySpell } from "./shared.js";
import { displaySpellSuccess } from "./display.js";
import { addDurationSpellToRoom, addCastSpellToUser } from "./durations.js";
import { areaMagicDamage } from "./area.js";

// Damage (target types 1/2/6 =)
export function fxDamage(c: CastRun, fx: CastFx, local70: number, iVar6: number): void {
  const { h, spell, p, told, everyone } = c;
  const { multi, scope } = fx;
  if (multi && spell.duration === 0) {
    // line on an instant area / party spell (ABL_DAMAGENOARMOUR): the players (the caster only on the kinds that include
    // it), then the monsters of the area kinds, no resistance but the element
    areaMagicDamage(1, h, told, spell, scope(), local70, iVar6, fx.doneDisplay, 0, ![5, 10, 13].includes(spell.target));
    fx.doneDisplay = true;
  } else if (multi) {
    // (`castPorted`: a lasting spell): `_ADD_DURATION_SPELL_TO_ROOM(spell, value, usrnum)`
    //  once: the players (usrnum order), then the monsters (slot order). The value is not scaled (see
    // `addDurationSpellToRoom`: the type 0-2 scaling is data-unreachable).
    if (!fx.doneDisplay) addDurationSpellToRoom(h, told, spell, iVar6, everyone);
  } else if (spell.duration !== 0) {
    if (!fx.doneDisplay) addCastSpellToUser(h, told, spell, local70);
  } else {
    // value * (100 + ability 165 of the caster) / 100, in longs
    const dmg = s16(Math.trunc((local70 * (100 + s16(h.abilityValue(165)))) / 100));
    p.hp = s16(p.hp - dmg);
    p.dirty = true;
    if (!fx.doneDisplay) displaySpellSuccess(h, told, spell, true, dmg);
    fx.doneDisplay = true;
    afterDamage(h, dmg);
  }
  fx.doneDisplay = true;
}

// Resisted damage (target types 1/2/6 =): any duration
export function fxResistedDamage(c: CastRun, fx: CastFx, local70: number, iVar6: number): void {
  const { h, spell, p, told } = c;
  const { multi, scope } = fx;
  if (multi) {
    // An area / party kind, any duration (cast_no_target, ABL_DAMAGEARMOUR has no duration test): every valid marked player, then the
    // room's monsters of the area kinds
    fx.staleDmg = areaMagicDamage(17, h, told, spell, scope(), local70, iVar6, fx.doneDisplay, fx.staleDmg, false);
    fx.doneDisplay = true; // `told=1` once the area is done
    return;
  }
  // value += (int16)(ability165 * value) / 100 (a 16-bit imul, CWD, idiv)
  const v = s16(local70 + Math.trunc(s16(s16(h.abilityValue(165)) * local70) / 100));
  fx.lastLocal70 = v;
  const m = u16(p.spellAccuracy); // player+0xc2
  const gate = h.hasAbility(51);
  let r = 0;
  if (gate) r = Math.min(m >> 1, 75);
  else if (u16(m - 50) !== 0) r = Math.min(u16(m - 50) >> 1, 50);
  const dmg = r !== 0 ? s16(v - Math.trunc(s16(v * r) / 100))
    : gate ? v : s16(v + Math.trunc(s16(v * s16(50 - m)) / 100));
  p.hp = s16(p.hp - dmg);
  p.dirty = true;
  if (!fx.doneDisplay) displaySpellSuccess(h, told, spell, true, dmg);
  fx.doneDisplay = true;
  afterDamage(h, dmg);
}

// Enslave Creature (ABL_ENSLAVE): silly on every target type and duration
export function fxEnslave(c: CastRun, fx: CastFx, local70: number, iVar6: number): void {
  const { h } = c;
  sillySpell(h);
}
