/**
 * The spell scaling every cast path shares (level cap, value scaling, duration, magnitude) and the spellbook lookup, moved
 * out of commands/cast.ts so the cast arms and the script host read them without importing the CAST verb back
 * (SYS-platform-beta/engine-runtime-import-cycles). Sources at each function.
 */
import type { SpellTemplate } from "../types/templates.js";
import type { CommandContext } from "./dispatch.js";
import type { Rng } from "../util/rng.js";
import { genrnd } from "../combat/resolve.js";
import { ljnsame } from "./items.js";
import { s16, u16 } from "../util/int16.js";


/**
 * The level every spell scaling uses (`_ADD_CAST_SPELL_TO_USER` and
 * `_CAST_NO_TARGET` — identical code): the caster's level, capped at the WORD
 * `spell+0x9f` when that word is > 0 as a signed int and the level is above it (unsigned
 * compare). The word spans LevelCap + N03, so a padding N03 lifts the cap (F-133).
 */
export function effectiveSpellLevel(level: number, levelCap: number): number {
  return s16(levelCap) > 0 && u16(level) > u16(levelCap) ? levelCap : level;
}

/**
 * DLL spell value scaling (duration step — `_ADD_CAST_SPELL_TO_USER`)
 *   eff = base + increase * trunc(effLevel / lvlsIncr)      (guard: lvlsIncr != 0)
 * 16-bit signed arithmetic throughout (effLevel is idiv'd as a signed word).
 */
export function scaleSpellValue(
  base: number, increase: number, lvlsIncr: number, level: number, levelCap: number,
): number {
  if (lvlsIncr === 0) return s16(base);
  const effLevel = s16(effectiveSpellLevel(level, levelCap));
  return s16(base + s16(increase * Math.trunc(effLevel / lvlsIncr)));
}

/**
 * The stored duration of a cast spell — the whole `_ADD_CAST_SPELL_TO_USER` tail
 * (F-133; oracle: driver tables `configs/spell_duration_*.json`, diffed by
 * `harness/spellDuration.truthTable.test.ts`). Only runs when there is a caster:
 *   1. step scaling (`scaleSpellValue`);
 *   2. random extension: ext = int16(spell[0xc6] * effLevel); if dur < ext (signed) the
 *      DLL draws GENRDN(dur, ext+1) → [dur, ext] from the shared genrnd stream. MBBSEmu
 *      reads the args as UNSIGNED words and clamps max<min to min, so a negative dur
 *      draws but keeps its value (the draw still consumes the stream);
 *   3. ability 166 (0xa6) of the CASTER: dur = trunc(dur * (100 + a166) / 100) in 32-bit
 *      (`_LXMUL_`/`_LDIV_`), stored as a word.
 * No caster (a null caster pointer) = the raw base duration, untouched.
 * The draw comes AFTER the magnitude roll in `_CAST_NO_TARGET` (the caller).
 */
export function castSpellDuration(
  spell: Pick<SpellTemplate, "duration" | "durIncrease" | "lvlsDurIncr" | "levelCap" | "durationExtension">,
  caster: { level: number; ability166: number } | null,
  rng: Rng,
): number {
  if (caster === null) return s16(spell.duration);
  let dur = scaleSpellValue(spell.duration, spell.durIncrease, spell.lvlsDurIncr, caster.level, spell.levelCap);
  const ext = s16((spell.durationExtension ?? 0) * s16(effectiveSpellLevel(caster.level, spell.levelCap)));
  if (dur < ext) dur = s16(genrnd(rng, u16(dur), Math.max(u16(ext + 1), u16(dur))));
  return s16(Math.trunc((dur * (100 + s16(caster.ability166))) / 100));
}

/**
 * The cast magnitude (`_CAST_NO_TARGET`), rolled once at cast and
 * stored in the active-spell slot (player+0x54). Bounds scale as trunc(incr*level/lvls)
 * — multiply-then-divide, unlike duration's incr*floor(level/lvls) — with level capped
 * at levelCap; max < min clamps min down to max; then GENRDN(0,(max-min)+1)+min, a
 * draw from the shared genrnd stream after the fizzle roll.
 */
export function spellMagnitudeBounds(spell: SpellTemplate, level: number): { min: number; max: number } {
  const effLevel = effectiveSpellLevel(level, spell.levelCap);
  const scale = (incr: number, lvls: number) => (lvls === 0 ? 0 : Math.trunc((incr * effLevel) / lvls));
  const max = spell.max + scale(spell.maxIncrease, spell.lvlsMaxIncr);
  const min = Math.min(spell.min + scale(spell.minIncrease, spell.lvlsMinIncr), max);
  return { min, max };
}

export function rollSpellMagnitude(spell: SpellTemplate, level: number, rng: Rng): number {
  const { min, max } = spellMagnitudeBounds(spell, level);
  return rng.roll(0, max - min) + min;
}

/**
 * `_FIND_SPELL_IN_SPELLBOOK(usr, text, &words, 1, &count)` over the rest of the line. Each pass
 * walks the book in slot order: a spell with a short name (+0xf5) matches it exactly (`SAMEAS`), which ends the walk, or else
 * (the CAST caller's flag is set) by `_LJNSAME`, the typed text as a prefix of any word of the full name; a spell with no short
 * name matches by `_LJNSAME`, exactly when `SAMEAS` agrees. Every `_LJNSAME` hit is an option and the last hit is the result.
 * A pass with no hit drops the last word (`LASTWD`) and tries again, down to one word. `words` = how many words the name took;
 * the rest are the target. An exact hit zeroes the option count, so only several inexact hits list (`ambiguous`).
 * `prefix` is the finder's param_5: CAST passes 1; `_EXECUTE_INPUT`'s spell-word test passes 0, so there a spell
 * with a short name answers only to that short name. Driven: castGates.drivenTrace.test.ts D-* cases.
 */
export function findSpellInSpellbook(
  ctx: Pick<CommandContext, "player" | "gameData">,
  text: string,
  prefix = true,
): { spell?: SpellTemplate; words: number; ambiguous: string[]; count: number; options: string[] } {
  const all = text.split(/\s+/).filter(Boolean);
  for (let k = all.length; k >= 1; k--) {
    const typed = all.slice(0, k).join(" ");
    const options: string[] = [];
    let spell: SpellTemplate | undefined;
    let exact = false;
    for (let slot = 0; slot < ctx.player.spellbook.length; slot++) {
      const id = ctx.player.spellbook[slot];
      if (id == null || id === 0) continue;
      const t = ctx.gameData.spells.get(id);
      if (!t) {
        ctx.player.spellbook[slot] = null; // a slot whose spell has no record is zeroed (driven: L-unknown-id-in-book)
        continue;
      }
      if (t.shortName && t.shortName.toLowerCase() === typed.toLowerCase()) {
        spell = t;
        exact = true;
        break;
      }
      if ((prefix || !t.shortName) && ljnsame(typed, t.name)) {
        options.push(t.name);
        spell = t;
        if (t.name.toLowerCase() === typed.toLowerCase()) {
          exact = true;
          break;
        }
      }
    }
    // `count` is what the finder adds to its caller's shared match counter: every inexact hit (an exact one zeroes it)
    if (spell) return { spell, words: k, ambiguous: !exact && options.length > 1 ? options : [], count: exact ? 0 : options.length, options };
  }
  return { words: 0, ambiguous: [], count: 0, options: [] };
}

/** `_GET_SPELL_MATCH_TYPE(spell)`: the `_FIND_ACTION_TARGET` mask for the spell's target type (+0xc8). */
export function spellMatchType(spell: SpellTemplate): number {
  switch (spell.target) {
    case 0:
    case 1:
    case 2:
      return spell.spellType >= 0 && spell.spellType <= 2 ? 0x82 : 2;
    case 3:
    case 5:
    case 9:
    case 10:
    case 11:
    case 12:
    case 13:
      return 0;
    case 4:
      return 0x801;
    case 7:
      return 0x14;
    case 8:
      return 0x803;
    default:
      return 0xf837;
  }
}
