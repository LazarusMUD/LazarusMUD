/**
 * Monster on-hit spell (template `attackHitSpell[slot]`) — F-156.
 *
 * `_ATTACK_MONSTER_USER`: in the hit branch with applied damage >= 1, after the hit
 * narration/room tell and BEFORE the kill check, `if (template[0x193 + slot*2] != 0)` it calls
 * `_MONSTER_CAST(mon, tmpl, slot = -1, usrnum, player, spellId)`. No chance roll: every damaging hit of
 * that slot fires it. `_MONSTER_CAST` at slot -1 (100% accuracy, no energy
 * cost, no per-level scaling). Sourced from the disassembly of segment 8 (Ghidra's decompile loses the
 * magnitude arithmetic and claims every dispatch handler returns — it does not), and DIFFED against the
 * driven truth table `scripts/dll-driver/configs/monster_hit_spell.json` (every attackHitSpell id in the
 * content x resist/immunity/race/item/low-HP/full-slot regimes; monsterHitSpell.truthTable.test.ts).
 * The function has exactly THREE draws:
 *
 *   1. GENRDN(0,100) @0008:4849            — the first statement; feeds only `roll < accuracy(100)` -> inert.
 *   2. immune  = spell.level < playerAbility(0x8b)            (no draw)
 *      itemImm = worn-item negate list (no draw; tested FIRST: an item resists with no roll)
 *      resist  = GENRDN(1,100) @0008:4A8C <= min(player[0xc2] >> 1, 0x61)   ONLY when typeOfResists == 2,
 *                or == 1 and the player has ability 0x33
 *      immune || itemImm || resist -> the resisted line (cyan) / room line, and the cast ends.
 *   3. magnitude (4d60-4e7e): r = min + GENRDN(0, (max - min) + 1) @0008:4DF7 (min clamped to max), then
 *      mag = trunc((100 - res) * r / 100), res = the player's resistance ability chosen by typeOfAttack
 *      (spell+0xcc: 0->3, 1->5, 2->0x41, 3->0x42, 5->0x93, 6->0x15, other->none) when spellType (+0xc1) <= 2.
 *      ALWAYS drawn on a non-resisted cast, whether or not any ability uses it.
 *   4. For each of the 10 ability slots j: power = the slot's value, or `mag` when it is 0. An id in the
 *      31-entry dispatch table at 1038:617B runs its handler; EVERY handler ends in `j++` (the loop goes on).
 *      An id outside the table is the default ADD. "ADD" = `_MONSTER_ADD_CAST_SPELL_TO_USER(refresh = 1; 0 for the stat
 *      handlers 44-49)` with (power, spell duration), only while `added` (bVar2) is
 *      clear and duration != 0; a negative return ends the cast silently (return 0 — later slots do not run).
 *        0, 6, 52  no-op
 *        1         duration 0: HP -= power, display(power), kill tail. Else: the gated ADD.
 *        8         duration 0: HP -= power, caster HP += power (capped at its max), display, kill tail.
 *                  Else: nothing.
 *        17        any duration: HP -= resisted(power) (below), display(power — NOT the damage), kill tail.
 *        19        skipped if the player has ability 0x15. Duration != 0: the gated ADD; then
 *                  poison(+0xbe) = max(poison, power); `added` set. (Duration 0 is not in the content.)
 *        44-49     duration != 0: the gated ADD (bypassed once `added`), then the live stat (INT/WIL/STR/HEA/
 *                  AGI/CHR, player+0xa2..+0xac) += power and `_CALCULATE_SECONDARY_STATS`; `added` set.
 *                  Duration 0: nothing. The termination subtracts it again (world/timedEffects.ts).
 *        73        duration 0: display(power), then every occupied slot is cleared and terminated
 *                  (`_PERFORM_SPELL_TERMINATION_PLAYER`, flag 1: wear-off line, reversals, recast draw) in slot
 *                  order. Duration != 0: nothing.
 *        150       duration != 0: the gated ADD. (Duration 0 — the clamped SP add — is not in the content.)
 *        default   the gated ADD; `added` set on success.
 *      Kill tail: `_CHECK_KILL_USER` kills when HP < 1 and HP <= the death threshold; the cast then returns
 *      2 at once (no later slots). Knock-down is the round's own incapacitation
 *      path in the engine (combat/autocombat.ts), not this module.
 *   5. ADD: the SAME spell id already active -> refresh only if its stored power < the new power (display +
 *      store), else -2; otherwise the LAST empty slot; none free -> -1. Success = display(power).
 *
 * Ability 17's resisted damage: m = player[0xc2] (u16). With ability 0x33: r = min(m >> 1, 75).
 * Without: t = (u16)(m - 50); r = 0 when t == 0, else min(t >> 1, 50) — m < 50 WRAPS to 50 (half damage).
 * r != 0: dmg = power - trunc(power * r / 100); r == 0: dmg = power (with 0x33) or
 * power + trunc(power * (50 - m) / 100) (only m = 50/51 reach it).
 *
 * Any other target goes to `_MONSTER_CAST_AREA` (Ghidra's 1,576-byte body stops at the 43-entry
 * ability table — the handlers run to). Sourced from the capstone disassembly and DIFFED
 * against `scripts/dll-driver/configs/monster_hit_spell_area.json` (monsterHitSpellArea.truthTable.test.ts):
 *   a. GENRDN(0,100) @0008:2F50 — success iff < accuracy (100 at slot -1): inert like draw 1.
 *   b. `_MONSTER_COUNT_VALID_TARGETS`, BEFORE the success test: every channel in usrnum order that
 *      is in the game and in the caster's room is a target unless the item-negate scan or the same resist roll
 *      as 2. excludes it (no text). Each target gets player+0x7ae |= 0x10 (`castMark`), which nothing in the monster
 *      path clears but the dispel pre-pass (player casts' count does): the handlers below act on every MARKED player
 *      in the room, so one an earlier cast marked is hit even when this count let him resist. 0 targets -> return 0.
 *   c. magnitude r = min + GENRDN(0, max - min + 1) @0008:3159; per = r for targets 11-13, else trunc(r / count).
 *   d. the ability walk (value or r): ids 1/8/11/12/17-20/143/150 have handlers, 122/153 run a dispel pre-pass,
 *      the rest of the table is `j++`. Ability 1 with target 3/5/9/10/11/12/13 and duration != 0 (once per
 *      cast) = `_MONSTER_ADD_DURATION_SPELL_TO_ROOM`: per target in usrnum order, power
 *      trunc((100 - res) * per / 100) (res as in 3.), then the ADD of 5. with the raw duration; a success
 *      displays to that target. The FIRST failing ADD before any success ends the whole cast (return 0 — later
 *      targets get nothing); after a success failures are skipped.
 *   e. `_MONSTER_UPDATE_ROOM_USERS_STATS` (recalc every marked player), return 1.
 *   Spell 686 (target 1, ability 148 — a `j++` entry here) is therefore inert: three draws, no effect, no text.
 *
 * SUPPORTED: single-target spells (target 0/2/6/8) whose ability ids are the no-ops, 1, 8, 11, 12, 15, 16, 17, 18, 19, 23, 26,
 * 44-49, 73, 95, 150 (duration != 0), or outside the dispatch table (session 58 added 11, 12, 15, 16, 18, 23, 26, 95); area spells
 * whose ability ids are `j++` entries of, 1, 8, 11, 12, 17, 18, 19, 20, 150 and the default by target.
 * Everything else returns `undefined` from `castMonsterHitSpell` and draws nothing — residuals:
 *   - 148 text block (single targets) runs through `opts.runTextBlock` (a host's ScriptHost over the victim, quests/host.ts
 *     `runMonsterCastTextBlock`); without it the spell is not modelled. A script that kills the victim ends the cast here (the DLL does not
 *     notice it: F-290). 20, 81, 84, 88, 140, 141, 143 (single) and 143 (area): no shipped monster casts them (combat/monsterCast.census.test.ts,
 *     SYS-monster-spellcasting/cast-effects-rest).
 * The item-negate scan (`wornItemNegates`): the 20 worn slots, not the wielded weapon (driven G-negate). A dispelled
 * spell's passed 151 recast
 * (`_CAST_NO_TARGET(spell, usrnum, 2)`) runs inline through `opts.recast` (the server's `recastOnPlayer`).
 */
import type { Player } from "../types/player.js";
import type { GameData, MonsterTemplate, SpellTemplate } from "../types/templates.js";
import type { MonsterInstance } from "../types/world.js";
import type { Rng } from "../util/rng.js";
import { alignmentDraw, genrnd } from "./resolve.js";
import { s16 } from "../util/int16.js";
import type { MonsterHitSpellOptions, MonsterHitSpellOutcome, SlotTerms, SpellCaster } from "./monsterHitSpell/types.js";
import { AREA_NOOP_IDS, AREA_ROOM_ADD_TARGETS, HANDLER_DISPATCH_IDS, isAreaTarget, addSpellEffectToMonster, ABILITY_POISON, ABILITY_SUMMON } from "./monsterHitSpell/shared.js";
import { castCore } from "./monsterHitSpell/single.js";
import { castArea } from "./monsterHitSpell/area.js";
// Moved to combat/monsterHitSpell/ (same names, same text); re-exported so no caller changes.
export type { MonsterHitSpellKind, MonsterHitSpellOutcome, MonsterHitSpellArea, MonsterHitSpellTermination, MonsterHitSpellOptions, MonsterTextBlockRun, SpellCaster } from "./monsterHitSpell/types.js";
export { resistedDamage } from "./monsterHitSpell/shared.js";
export { knockDownLine, formatMonsterAreaHitSpell, formatMonsterHitSpell } from "./monsterHitSpell/text.js";
export type { MonsterHitSpellText } from "./monsterHitSpell/text.js";

/**
 * Modelled: the `j++` ids; 1, 8, 17 (the room targets' damage / drain / timed add; at the self targets 1 / 17 and
 * the default put the spell on the monster), 11, 12, 18, 19, 20, 150 (per target class, source order) and 122 / 153 (the room
 * targets' dispel pre-pass). Only 143 (Clear Item) is not: no shipped monster casts it (combat/monsterCast.census.test.ts).
 */
function areaHandlerSupported(id: number, spell: SpellTemplate): boolean {
  if (AREA_NOOP_IDS.has(id)) return true;
  const room = AREA_ROOM_ADD_TARGETS.has(spell.target);
  if (id === 122 || id === 153) return true; // the pre-pass at the room targets; a `j++` table entry elsewhere
  if (id === 1 || id === 17 || id === 8) return true;
  if (id === 143) return false; // Clear Item: unported (no shipped spell cast by a monster has it)
  return true; // 11, 12, 18, 19, 20, 150 and the default by target: ported (SYS-monster-spellcasting/cast-effects)
}

function handlerSupported(id: number, duration: number, scripted = false): boolean {
  if (!HANDLER_DISPATCH_IDS.has(id)) return true; // default ADD
  switch (id) {
    case 148: // ABL_TEXTBLOCK: runs only where the caller wires a script host (`MonsterHitSpellOptions.runTextBlock`)
      return scripted;
    case 1:
    case 8:
    case 17:
    case 44:
    case 45:
    case 46:
    case 47:
    case 48:
    case 49:
    case 73:
    case 12:
    case 95:
    case 11:
    case 15:
    case 16:
    case 18:
    case 23:
    case 26:
      return true;
    case 19:
    case 150:
      return duration !== 0;
    default:
      return false;
  }
}

/** Whether `castMonsterHitSpell` models this spell (see the header for the supported set). */
export function monsterHitSpellSupported(spell: SpellTemplate, opts: Pick<MonsterHitSpellOptions, "runTextBlock" | "textBlockLive"> = {}): boolean {
  if (isAreaTarget(spell.target)) return spell.abilities.every((a) => areaHandlerSupported(a.id, spell));
  const scripted = !!opts.runTextBlock && spell.abilities.every((a) => a.id !== 148 || textBlocksLive(spell, a.value, opts.textBlockLive));
  return spell.abilities.every((a) => handlerSupported(a.id, spell.duration, scripted));
}

/** Whether the 148 ability's block (or, for value 0, every block of the spell's rolled range) is one the host can run whole. */
function textBlocksLive(spell: SpellTemplate, value: number, live: ((block: number) => boolean) | undefined): boolean {
  if (!live) return true;
  if (value !== 0) return live(value);
  for (let b = spell.min; b <= spell.max; b++) if (!live(b)) return false;
  return true;
}

/**
 * One `_MONSTER_CAST(slot = -1)` at `player`. Returns `undefined` (no draws, no change) for a spell outside
 * the supported set; otherwise the draws are spent in the DLL order, active spells / poison / the caster's HP
 * are updated in place, and the outcome carries the HP damage (applied by the caller) and the display calls.
 */
export function castMonsterHitSpell(
  player: Player,
  gameData: GameData,
  spellId: number,
  rng: Rng,
  opts: MonsterHitSpellOptions = {},
): MonsterHitSpellOutcome | undefined {
  const spell = gameData.spells.get(spellId);
  if (!spell) return undefined;
  if (!monsterHitSpellSupported(spell, opts)) {
    opts.onUnmodelled?.(spellId);
    return undefined;
  }

  // 1. GENRDN(0,100): feeds only `roll < accuracy(100)` at slot -1 — inert, so the playable RNG skips it.
  alignmentDraw(rng, 0, 100);
  return castCore(spell, player, gameData, rng, opts, undefined);
}

/**
 * One `_MONSTER_CAST(slot >= 0)` — a type-2 action slot of `_ATTACK_MONSTER_USER`. The
 * spell is the slot's `accuracy` word; the cast chance its `minDamage`, the cast level its `maxDamage`, the
 * cost its `energyCost` (see `SlotTerms`). Draws, in order: GENRDN(0,100) (always, first — a slot with no spell
 * record then returns 0); for an area spell `_MONSTER_CAST_AREA`'s own; else, short of energy -> return 1 with
 * nothing else; the resist roll only on `roll < chance`; then as `castMonsterHitSpell` with min/max/duration
 * scaled by the cast level (-4dd0: max += level * spell+0xed / +0xee, min += level * +0xf1 / +0xf2
 * duration += (level / +0xf4) * +0xf3, each only when the divisor byte is not 0). Resisted or missed: the cost
 * halved (at least 1) is paid; a miss prints. Landed: the full cost is paid, and refunded when
 * the ADD fails (return 0). Returns `undefined` (no draws) for a spell outside the supported set
 * (SYS-monster-spellcasting/cast-effects).
 */
export function castMonsterSlotSpell(
  player: Player,
  gameData: GameData,
  caster: Pick<MonsterInstance, "energy" | "hp" | "maxHp">,
  template: Pick<MonsterTemplate, "accuracy" | "minDamage" | "maxDamage" | "energyCost">,
  slot: number,
  rng: Rng,
  opts: MonsterHitSpellOptions = {},
): MonsterHitSpellOutcome | undefined {
  const spellId = template.accuracy[slot] ?? 0;
  const spell = gameData.spells.get(spellId);
  if (spell && !monsterHitSpellSupported(spell, opts)) {
    opts.onUnmodelled?.(spellId);
    return undefined;
  }
  const roll = genrnd(rng, 0, 100);
  if (!spell) return { spellId, kind: "silent", displays: [], damage: 0, killed: false, result: 0 };
  const castLevel = template.maxDamage[slot] ?? 0;
  const terms: SlotTerms = { roll, accuracy: template.minDamage[slot] ?? 0, cost: template.energyCost[slot] ?? 0, castLevel, caster };
  return castCore(spell, player, gameData, rng, { caster, ...opts, castLevelWord: castLevel }, terms);
}

/**
 * The between-round cast, run by `_ATTACK_MONSTER_USER` after its action loop unless
 * the victim died there. It reads the template's second spell table — +0x1ab spell ids, +0x1b5
 * thresholds, +0x1ba cast levels (the extract's `spells` / `spellAccuracy` / `spellCastLevels`): when the first id is
 * not 0, GENRDN(0,100) and the first slot whose threshold the roll is below (none -> nothing). then
 * dispatches on the spell's target: 0 / 8 = `_MONSTER_CAST(slot -1, spell)` at the victim; 3, 5-7, 9-13 =
 * `_MONSTER_CAST_AREA(slot -1, spell, level & 0xff)` directly (its own draws only, min/max scaled by the level);
 * 1 / 2 / 4 = the monster's own cast (self buffs, heals, summons: SYS-monster-spellcasting
 * cast-effects, returned as `undefined` after the selection draw, like a spell outside the modelled set).
 * Its return is ignored: a kill inside it does not stop the morale draw that follows.
 */
export function castMonsterBetweenRounds(
  player: Player,
  gameData: GameData,
  caster: SpellCaster,
  template: Pick<MonsterTemplate, "spells" | "spellAccuracy" | "spellCastLevels" | "index">,
  rng: Rng,
  opts: MonsterHitSpellOptions = {},
): MonsterHitSpellOutcome | undefined {
  if (!(template.spells[0] ?? 0)) return undefined;
  const roll = genrnd(rng, 0, 100);
  const k = [0, 1, 2, 3, 4].find((i) => roll < (template.spellAccuracy[i] ?? 0) % 256);
  if (k === undefined) return undefined;
  return castMonsterSpellByNumber(player, gameData, caster, template, template.spells[k] ?? 0,
    (template.spellCastLevels[k] ?? 0) & 0xff, rng, opts);
}

/**
 * `monster_cast_spell_by_number`: a monster casts a spell by number at a cast level
 * from the between-round table (`player` = the one it fights), at creation (`createSpellNumber`, level 1) and at death
 * (`deathSpellNumber`, level 1) with no player (`player` null: the single-target forms then do nothing). By the spell's
 * target: 1 / 2 / 4 = the monster's own cast ({@link castMonsterSelfSpell}); 0 / 8 = `_MONSTER_CAST(slot -1, spell)` at
 * `player`; 3, 5-7, 9-13 = `_MONSTER_CAST_AREA(slot -1, spell, level)` (its own draws only, min/max scaled by the level,
 * on `opts.occupants`); anything above 13 and a missing record do nothing. Returns undefined for no cast (and for an
 * area / single spell outside the modelled set, reported through `opts.onUnmodelled`).
 */
export function castMonsterSpellByNumber(
  player: Player | null,
  gameData: GameData,
  caster: SpellCaster,
  template: Pick<MonsterTemplate, "index">,
  spellId: number,
  level: number,
  rng: Rng,
  opts: MonsterHitSpellOptions = {},
): MonsterHitSpellOutcome | undefined {
  const spell = gameData.spells.get(spellId);
  if (!spell || spell.target < 0 || spell.target > 13) return undefined;
  if ([1, 2, 4].includes(spell.target)) return castMonsterSelfSpell(spell, caster, level, rng, opts);
  // by-number dispatch: 0 / 8 go to `_MONSTER_CAST`, every other target (6 and 7 included) to `_MONSTER_CAST_AREA`
  const single = spell.target === 0 || spell.target === 8;
  if (!(single ? monsterHitSpellSupported(spell, opts) : spell.abilities.every((a) => areaHandlerSupported(a.id, spell)))) {
    opts.onUnmodelled?.(spell.id);
    return undefined;
  }
  const o = { caster, genIndex: template.index, ...opts };
  if (single) return player ? castMonsterHitSpell(player, gameData, spell.id, rng, o) : undefined;
  return castArea(spell, gameData, rng, opts.occupants ?? (player ? [player] : []), { ...o, castLevelWord: level, ...(player ? { victim: player } : {}) }, undefined);
}

/**
 * `monster_cast_self_spell`: the monster casts on itself. The value is rolled between
 * the spell's min and max, each raised by `level * increase / levels` (no raise when the levels word is 0; min cut to
 * max): `GENRDN(0, max - min + 1) + min`. The room is told ("<monster> casts <spell> on itself", the victim included:
 * `monster_display_spell_success(-1, ...)` has no exception). A spell with a duration goes into the monster's first
 * slot holding it, else its first free one (`add_spell_effect_to_monster`, all five taken = not
 * stored), and each Poison ability (19) adds its value to the monster's poison. An instant spell runs each Summon ability
 * (12). An ability value of 0 is the rolled value.
 */
export function castMonsterSelfSpell(
  spell: SpellTemplate,
  caster: SpellCaster,
  level: number,
  rng: Rng,
  opts: MonsterHitSpellOptions = {},
): MonsterHitSpellOutcome {
  const maxadd = spell.lvlsMaxIncr > 0 ? Math.trunc((level * spell.maxIncrease) / spell.lvlsMaxIncr) : 0;
  const minadd = spell.lvlsMinIncr > 0 ? Math.trunc((level * spell.minIncrease) / spell.lvlsMinIncr) : 0;
  const maxval = spell.max + maxadd;
  const minval = Math.min(spell.min + minadd, maxval);
  const value = genrnd(rng, 0, maxval - minval + 1) + minval;
  const out: MonsterHitSpellOutcome = {
    spellId: spell.id, kind: "applied", displays: [], damage: 0, killed: false, result: 1, self: { value, summons: [], after: [] },
  };
  const abval = (a: { value: number }): number => (a.value === 0 ? value : a.value);
  if (spell.duration !== 0) {
    addSpellEffectToMonster(caster, spell.id, spell.duration, value);
    for (const a of spell.abilities) {
      if (a.id === ABILITY_POISON) {
        if (caster.dirty !== undefined) caster.dirty = true;
        caster.poisonDamage = s16((caster.poisonDamage ?? 0) + abval(a));
      }
    }
  } else {
    for (const a of spell.abilities) {
      if (a.id !== ABILITY_SUMMON) continue;
      out.self!.summons.push(abval(a));
      out.self!.after.push(...(opts.summon?.(abval(a), { genIndex: 0 }) ?? []));
    }
  }
  return out;
}
