import type { ItemTemplate, SpellTemplate } from "../types/templates.js";
import type { Rng } from "../util/rng.js";
import { genrnd } from "../combat/resolve.js";
import { sillySpellText, type CutUser } from "./castUserTarget.js";
import { dll, dllLine } from "../originals/text.js";
import { ABL_LORE } from "@lazarus/game-model";
import { s16, u16 } from "../util/int16.js";

/**
 * `_CAST_ITEM_TARGET(spell, usr, item, forced = 0)`, the CAST command's carried-item arm (target code 8).
 * Disassembled for the ability table the decompile loses (: 35 ids, handlers at bc6f). Order
 *  1. The spell's target type (+0xc8) must be 6 or 7, else (DS:0x3ba empty + 0xae0), return 0.
 *  2. `_CHECK_CONFUSION`; then a dead caster (+0xb0 < 1) or the +0x7ae & 0x80 flag returns 0 silently (clear).
 *  3. `_CLEAR_SPELL_TOLD_FLAGS`; a kai caster always succeeds (class +0x40 == 5). Forced (any nonzero; 1 = USE item ON item
 *     `use_item_target`): a spell with a magery (+0xd1) needs the class's magery (+0x40) and magery level (+0x42 >= spell +0xef), else
 *     return 0 silently; then the cast succeeds whatever the roll (cast_item_target, the `manual` arm). The resources, the round
 *     flag and the component scan still apply. Driven 2026-10-24 (SYS-spells/cast-item-component-residuals). No production caller passes it
 *     yet: USE item ON item is unwired (SYS-item-activation/content); no shipped item's ability-43 spell targets an item (census 2026-10-24).
 *  4. The resources (energy +0xb9, mana +0xeb, level +0xbb): the red line (DS:0x62a) and return 1.
 *  5. `GENRDN(0,100)`; spell types 0-2 test the chance at once, other types first take the round flag (+0x6ed & 4
 *     with, return 0). Chance = min(spellcasting + difficulty, 98) > roll; difficulty >= 200 lands.
 *  6. The ability 0xa3 component scan (`use_spell_component`) per ability slot, in slot order, after the
 *     roll and before either outcome: the host's `consumeComponent` spends one use of the first carried copy with uses left; a miss
 *     charges the energy and the full mana, tells the caster DS:0x34f (+ prompt) and the room
 *     at TRN_MEDIUM, and returns 0 (the later slots are not scanned, no roll outcome follows). Driven 2026-10-24
 *     (cast_item_component.json, SYS-spells/component-monster-item-target).
 *  7. Lands: energy and full mana off, the amount roll `GENRDN(0, hi - lo + 1)` (no consumer here; drawn), then each of the 10
 *     slots through the table. Fails: energy and half the mana off, + its prompt, and the
 *     room's. Returns 1.
 * Handler 26 (detect magic, song of lore): with the target type 6/7 and duration (+0xca) 0, the template's ability 28
 * value v picks the caster's line: none / v <= 0 (grey, DS:0xc4b), 1 faintly, 2-3 softly, 4-5
 * brightly, above 5 line (bold white, DS:0xb09), the item's TEMPLATE name; then the room's
 * (DS:0x164 empty prefix + 0xc98). Live 2026-10-22 (session 54): every tier, the fail lines and the refusals.
 * Each slot's amount is its own value, or the roll when the value is 0.
 * Silly set 1-3, 7-10, 17, 178: `silly_spell(caster, spell, SK_ITEM)` per slot, whatever the duration.
 * Handler 162 Lore (built s266 SYS-data-extraction/item-lore-hiddesc): duration 0 tells the caster, grey, the
 * item's hidden lines (hiddesc[0..2], each only if non-empty; none unless line 1 is) when the item `level` <= amount (unsigned
 * compare), else; then the room's. A lasting
 * lore is a silly spell. No 1.11p spell carries 162 or a silly id at target 6/7 (spells.json scan), so only BYO content reaches these.
 */
export interface CastItemTargetHost {
  rng: Rng;
  caster: CutUser;
  casterUsr: number;
  /** class casting type (+0x40) */
  castingType: number;
  /** class magery level (+0x42), read only when forced */
  magicLevel?: number;
  confused(): boolean;
  /** item ability `_GET_ITEM_ABILITY_VALUE(id, 0, 0, template)` */
  itemAbilityValue(id: number): number;
  /** Ability 163: spend one use of the first carried copy of item `id` with uses left (`use_spell_component`'s search); false = none usable */
  consumeComponent(id: number): boolean;
  tellUser(text: string, opts?: { prompt?: boolean }): void;
  /** `_TELL_ROOM(..., usr, -1, 10, 1, 1, 0xff)`: the caster's room, the caster excluded */
  tellRoom(text: string): void;
  /** `_SILLY_SPELL`'s audit-log half (no player-visible text); kind 3 = SK_ITEM. */
  sillyLog?(usr: number, spell: SpellTemplate, kind: number): void;
}

const RED = "\x1b[1;31;40m";
const DARK_CYAN = "\x1b[0;36m"; // DS:0x180
const GLOW = "\x1b[1m\x1b[37m"; // DS:0xb09
const GREY = "\x1b[0;37m"; // DS:0xc4b
const CLASS_KAI = 5;
const SK_ITEM = 3;
/** The item table's silly arm: ABL_DAMAGENOARMOUR.. ABL_SHADOWFORM. */
const CIT_SILLY_IDS: ReadonlySet<number> = new Set([1, 2, 3, 7, 8, 9, 10, 17, 178]);

/** The 35 ability ids of the handler table at (0x00-0x18, then 0x1a...). */
export const CIT_TABLE_IDS: ReadonlySet<number> = new Set([
  ...Array.from({ length: 0x19 }, (_, i) => i), 0x1a, 0x35, 0x69, 0x6a, 0x7a, 0x8f, 0x96, 0x99, 0xa2, 0xb2,
]);
/**
 * The table ids the port runs (cast_item_target, read whole 2026-10-22): 26 detect magic (diffed live); the
 * creature effects 4-6, 11-16, 18-24, 53, 105, 106, 150, whose item arms are empty jumps (13:B7BD-B7E2); 0 / 122 / 153, which
 * do nothing on an item; the silly set and 162 Lore (s266, source-transcribed). Ids outside the table do nothing either. Left
 * out, so a spell carrying it is refused: 143 Clear Item (erases the item numbered by the amount from the caster's room),
 * no-finding: data-unreachable, no shipped spell of target type 6/7 carries it (spells.json scan 2026-10-22).
 */
export const CIT_PORTED_HANDLERS: ReadonlySet<number> = new Set([
  0, 26, 122, 153, 4, 5, 6, 11, 12, 13, 14, 15, 16, 18, 19, 20, 21, 22, 23, 24, 53, 105, 106, 150, ...CIT_SILLY_IDS, ABL_LORE,
]);


export function castItemTarget(h: CastItemTargetHost, spell: SpellTemplate, item: ItemTemplate, forced = 0): number {
  const c = h.caster;
  if (spell.target !== 7 && spell.target !== 6) {
    h.tellUser(`${RED}${dllLine("1170:ae0")}`);
    return 0;
  }
  if (h.confused()) return 0;
  if (s16(c.hp) < 1 || (c.f7ae & 0x80) !== 0) return 0; // `_DISPLAY_AUTOCOMBAT_BROKEN` only with set
  const kai = h.castingType === CLASS_KAI;
  let success = kai;
  if (forced) {
    if (spell.mageryA !== 0 && (h.castingType !== spell.mageryA || s16(h.magicLevel ?? 0) < s16(spell.mageryB))) return 0;
    success = true;
  }
  const roundWord = kai ? dll("1170:519") : dll("1170:529");
  if (u16(c.energy) < u16(spell.energy) || s16(c.mana) < s16(spell.manaCost) || u16(c.level) < u16(spell.level)) {
    if (u16(c.energy) < u16(spell.energy)) {
      // the arm's own `_TELL_USER`, then the shared one with nothing prf'd: it resends the line (_TELL_USER only resets PRFPTR,
      // cast_item_target), so the player sees it twice (SYS-spells/cmt-energy-refusal-doubled)
      h.tellUser(`${RED}${dllLine("1170:4f8", roundWord)}`);
      h.tellUser(`${RED}${dllLine("1170:4f8", roundWord)}`);
    } else if (s16(c.mana) < s16(spell.manaCost)) {
      h.tellUser(`${RED}${dllLine("1170:659", kai ? dll("1170:675") : dll("1170:68e"))}`);
    } else {
      h.tellUser(`${RED}${dllLine("1170:6a6")}`);
    }
    return 1;
  }
  const roll = genrnd(h.rng, 0, 100);
  const lands = (): boolean => spell.difficulty >= 200 || Math.min(s16(c.spellcasting + spell.difficulty), 0x62) > roll;
  if (spell.spellType >= 0 && spell.spellType <= 2) {
    if (lands()) success = true;
  } else {
    if ((c.f6ed & 4) === 0) {
      h.tellUser(dllLine("1170:4f8", roundWord)); // DS:0x4f8, no colour prefix (live)
      return 0;
    }
    c.f6ed &= 0xfffb;
    if (lands()) success = true;
  }

  for (const a of spell.abilities.slice(0, 10)) {
    if (a.id !== 163 || h.consumeComponent(u16(a.value))) continue;
    // `use_spell_component`'s failure arm: the energy and the FULL mana go, whatever the roll said
    c.energy = u16(c.energy - u16(spell.energy));
    c.mana = s16(c.mana - Math.max(s16(spell.manaCost), 0));
    h.tellUser(`${DARK_CYAN}${dllLine("1170:34f")}`, { prompt: true });
    h.tellRoom(`${DARK_CYAN}${dllLine("1170:394", c.name, spell.name)}`);
    return 0;
  }

  if (!success) {
    c.energy = u16(c.energy - u16(spell.energy));
    c.mana = s16(c.mana - Math.max(Math.trunc(s16(spell.manaCost) / 2), 0));
    h.tellUser(`${DARK_CYAN}${dllLine("1170:1aa", spell.name)}`, { prompt: true });
    h.tellRoom(`${DARK_CYAN}${dllLine("1170:394", c.name, spell.name)}`);
    return 1;
  }
  c.energy = u16(c.energy - u16(spell.energy));
  c.mana = s16(c.mana - Math.max(s16(spell.manaCost), 0));
  const L = s16(spell.levelCap) > 0 && u16(c.level) > u16(spell.levelCap) ? spell.levelCap : c.level;
  const maxPart = spell.lvlsMaxIncr > 0 ? Math.trunc(s16(spell.maxIncrease * L) / spell.lvlsMaxIncr) : 0;
  const minPart = spell.lvlsMinIncr > 0 ? Math.trunc(s16(spell.minIncrease * L) / spell.lvlsMinIncr) : 0;
  let lo = s16(spell.min + minPart);
  const hi = s16(spell.max + maxPart);
  if (lo > hi) lo = hi;
  const power = s16(genrnd(h.rng, 0, s16(hi - lo + 1)) + lo);
  for (const a of spell.abilities.slice(0, 10)) {
    const amount = a.value === 0 ? power : s16(a.value);
    if (CIT_SILLY_IDS.has(a.id) || (a.id === ABL_LORE && spell.duration !== 0)) {
      h.tellUser(sillySpellText());
      h.sillyLog?.(h.casterUsr, spell, SK_ITEM);
      continue;
    }
    if (a.id === ABL_LORE) {
      const hid = item.hiddenDescription ?? [];
      const recall = u16(item.level ?? 0) <= u16(amount) && (hid[0] ?? "") !== "";
      h.tellUser(
        `${GREY}${recall ? hid.filter((l) => l !== "").join("\r") : dllLine("1170:cac")}`,
      );
      h.tellRoom(dllLine("1170:c98", c.name, spell.name, item.name));
      continue;
    }
    if (a.id === 26 && (spell.target === 6 || spell.target === 7) && spell.duration === 0) {
      const v = s16(h.itemAbilityValue(28));
      const line =
        v <= 0 ? `${GREY}${dllLine("1170:c75")}`
        : v === 1 ? `${GLOW}${dllLine("1170:b3e", item.name)}`
        : v <= 3 ? `${GLOW}${dllLine("1170:b7c", item.name)}`
        : v <= 5 ? `${GLOW}${dllLine("1170:bb8", item.name)}`
        : `${GLOW}${dllLine("1170:bf7", item.name)}`;
      h.tellUser(line);
      h.tellRoom(dllLine("1170:c98", c.name, spell.name, item.name));
    }
  }
  return 1;
}
