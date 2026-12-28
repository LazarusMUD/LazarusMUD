import type { GameData, SpellTemplate } from "../types/templates.js";
import { s16, u16 } from "../util/int16.js";

/**
 * The engine side of a driven case's `spellPatches` ([{id, offset, width, value}] over a WCCSPELS row, scripts/dll-driver/run-room-cases.py
 * `patch_spells`): the same field writes on a copy of the spell template, so the engine casts the spell the DLL was handed. Offsets are
 * the in-memory spell struct's (castUserTarget.rig.ts `specFromRecord` reads the same words). An offset this table does not name throws:
 * a case must not patch a word the engine side cannot see.
 */
export interface SpellPatch {
  id: number;
  offset: string | number;
  width?: number;
  value: number;
}


export function patchSpell(spell: SpellTemplate, p: SpellPatch): void {
  const off = Number(p.offset);
  const v = p.value;
  const slot = (base: number): number => (off - base) / 2;
  if (off >= 0xa5 && off < 0xa5 + 20 && (off - 0xa5) % 2 === 0) {
    spell.abilities[slot(0xa5)] = { ...spell.abilities[slot(0xa5)], value: s16(v) };
    return;
  }
  if (off >= 0xd3 && off < 0xd3 + 20 && (off - 0xd3) % 2 === 0) {
    spell.abilities[slot(0xd3)] = { ...spell.abilities[slot(0xd3)], id: s16(v) };
    return;
  }
  switch (off) {
    case 0x9f: spell.levelCap = s16(v); break;
    case 0xa1: spell.msgStyle = v & 0xff; break;
    case 0xb9: spell.energy = u16(v); break;
    case 0xbb: spell.level = u16(v); break;
    case 0xbd: spell.min = s16(v); break;
    case 0xbf: spell.max = s16(v); break;
    case 0xc1: spell.spellType = s16(v); break;
    case 0xc3: spell.typeOfResists = v & 0xff; break;
    case 0xc4: spell.difficulty = s16(v); break;
    case 0xc8: spell.target = s16(v); break;
    case 0xca: spell.duration = s16(v); break;
    case 0xcc: spell.typeOfAttack = s16(v); break;
    case 0xd1: spell.mageryA = s16(v); break;
    case 0xe7: spell.castMsgB = v >>> 0; break;
    case 0xc6: spell.durationExtension = u16(v); break;
    case 0xed: spell.maxIncrease = v & 0xff; break;
    case 0xee: spell.lvlsMaxIncr = v & 0xff; break;
    case 0xf1: spell.minIncrease = v & 0xff; break;
    case 0xf2: spell.lvlsMinIncr = v & 0xff; break;
    case 0xf3: spell.durIncrease = v & 0xff; break;
    case 0xf4: spell.lvlsDurIncr = v & 0xff; break;
    case 0xeb: spell.manaCost = s16(v); break;
    case 0xef: spell.mageryB = s16(v); break;
    default: throw new Error(`spellPatches: offset ${p.offset} is not mapped to an engine field`);
  }
}

/** `gd` with copies of the patched spells (the original game data is untouched). */
export function withSpellPatches(gd: GameData, patches: SpellPatch[] | undefined): GameData {
  if (!patches?.length) return gd;
  const spells = new Map(gd.spells);
  const copied = new Set<number>();
  for (const p of patches) {
    const base = spells.get(p.id);
    if (!base) throw new Error(`spellPatches: no spell ${p.id}`);
    if (!copied.has(p.id)) {
      copied.add(p.id);
      spells.set(p.id, { ...base, abilities: base.abilities.map((a) => ({ ...a })) });
    }
    patchSpell(spells.get(p.id)!, p);
  }
  return { ...gd, spells };
}
