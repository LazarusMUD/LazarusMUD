import { tournamentOn } from "../data/sysopOptions.js";
import type { Player } from "../types/player.js";
import type { GameData, SpellTemplate } from "../types/templates.js";
import { CastingType } from "../types/common.js";
import { genrnd } from "../combat/resolve.js";
import { monsterHasAbility } from "../combat/fighter.js";
import { loadMapEnabled } from "../player/loadValidation.js";
import { worldAnchors } from "../data/worldData.js";
import { recalc, terminatePlayerSpell } from "../world/timedEffects.js";
import { roomKey } from "../types/templates.js";
import { effectiveSpellLevel } from "./spellMath.js";
import { EvilTimers } from "../combat/evilTimers.js";
import { ARENA_FLAG } from "../world/hangup.js";
import { givenName } from "../player/names.js";
import { hasAbilitySource } from "../player/abilities.js";
import { dynamicAbilityMap } from "../player/stats.js";
import { clearDragSlotOnly } from "../player/dragState.js";
import { classRecord } from "../data/emptyCacheSlot.js";
import { ROOM_LEVEL_MEDIUM } from "../player/prefs.js";
import { dll, dllf, dllLine } from "../originals/text.js";
import { s16, u16 } from "../util/int16.js";
import type { CastHost, Told, AreaScope, CastFx, CastRun, AbilityFx } from "./cast/shared.js";
import { NO_TARGET_TYPES, AREA_TARGETS, PARTY_TARGETS, NOOP_IDS, TABLE_IDS, TELEPORT_IDS, MULTI_INSTANT_IDS, HANDLED_IDS, YELLOW, CastMode, abilityData, NONE, lead, sillySpell, spellHasAbility, RED, DARK_CYAN, TOLD, CYAN } from "./cast/shared.js";
import { displayGarbage, displayArea, displaySpellSuccess } from "./cast/display.js";
import { targetHas, evilWarningsToRoom, isValidTarget, itemImmune, evilTarget, isValidMonsterTarget, evilMonster } from "./cast/targets.js";
import { terminateMemberSlot, spellRandomModifier, addDurationSpellToRoom, addCastSpellToUser } from "./cast/durations.js";
import { areaPlayer, killedUser, knockDown, areaMonsters, monsterDisplay, monsterKilledOrFollows, monsterMayFollow } from "./cast/area.js";
import { fxDamage, fxResistedDamage, fxEnslave } from "./cast/fxDamage.js";
import { fxFallThrough, fxHunger, fxStat, fxThirst, fxAlterHp } from "./cast/fxStat.js";
import { fxSummon, fxOpenDoor, fxTeleRoom, fxTeleMap, fxClearRoomItem, fxTextBlock, fxOnEnding, fxOnEndingChance } from "./cast/fxTravel.js";

/**
 * `_CAST_NO_TARGET(spell, usrnum, mode)` for the non-command modes: 1 = a quest
 * script's `cast` op, 2 = a termination recast. SYS-quests/script-cast.
 *
 * Sourced from the decompile plus the capstone disassembly of the 50-entry ability dispatch the decompile lost
 * (table; handlers resume at the slot loop), and of the cast-on-ending tail it also lost
 * . Diffed against driven `_PERFORM_MATCHED_ACTION(usrnum, "cast S")` calls
 * (scripts/dll-driver/gen-script-cast-cases.py -> quests/castNoTarget.drivenTrace.test.ts).
 *
 * The port covers what `castPorted` admits; everything else keeps its script blocks off (quests/host.ts
 * `blockIsLive`), so a script never half-runs. Target type 13 (the caster and its group) is ported for heals 18/150
 * and the teleport tail; target type 12 (the room's players outside the group, and its monsters) for a lasting
 * damage spell (`_ADD_DURATION_SPELL_TO_ROOM`: 1234 kill enigma, block 9675). Both driven with other players and
 * patched monster instances seeded (gen-script-cast-area-cases.py). Mode 0 (the CAST command's, 2026-10-21,
 * SYS-spells/cast-mode0-port) adds its own gates: confusion, dead/afraid, the bind abilities, the type 0-2 branch, the
 * round flag and the fizzle (driven: the b2 key's forced=0 blocks). Not ported:
 * - the custom reason of `_DISPLAY_PROTECTED_REASON` (room+0x5e9, F-127): none of the 103 shipped Protected rooms
 *   carries one, so the protected-room refusal always prints the DS line.
 * - SYS-quests/script-cast-dormant (2026-10-23, recovered source cast_no_target; driven: scripts/dll-driver/gen-cast-no-target-dormant.py
 *   castUserTarget.drivenDiff.test.ts, and gen-script-cast-dormant-cases.py -> quests/script.drivenTrace.test.ts): the handlers 6, 8 (oneself and a
 *   lasting area), 11, 12, 15, 16, 81, 88, 161 (the doors) and the 163 component check, every spell type, target type 6 (Any counts every player of
 *   the room), castMsgB 0 / a record the table lacks (the built-in lines), a worn item's Negate word.
 * - SYS-quests/script-cast-area-instants and SYS-spells/area-instant-handlers-monster-only (2026-10-23; driven: gen-cast-area-attack.py "S" and "E" blocks ->
 *   castAreaAttack.drivenDiff.test.ts, the target-codes rows of the mode-0 / b2 keys, gen-cast-no-target-dormant.py block L): the INSTANT arms of every area
 *   (3 5 9 11 12) and party (10 13) kind for abilities 1, 8, 11, 15, 16, 17, 18, 19, 20, 73, 84, 148, 150, 161 and the silly ones; target types 3 / 5 / 9 / 10 / 11
 *   (`is_valid_target`'s kind switch); ability 120 on the built-in lines. Still refused by `castPorted`: an instant 15 in an ability slot after the first (its display
 *   targets that slot's usrnum, sic; no-finding: all 26 shipped ability-15 spells are lasting) and a spell whose display prints a `%s` from the DLL's memory (1212).
 * - SYS-quests/script-cast-area-lasting (2026-10-23; driven: gen-cast-area-lasting.py -> castAreaAttack.drivenDiff.test.ts, key cal.json, 1,515 cases): every LASTING
 *   area / party spell (the 45 shipped ones refused until then, every dispatch-table id on every kind and spell type 0 / 3, the element x type grid of the per-target
 *   power scaling, slot refresh / full tables / hidden targets, the teleport tail). `addDurationSpellToRoom` scales the power per player (`get_spell_random_modifier`)
 *   and per monster (its defence ability of the element) for spell types 0-2.
 * - SYS-spells/area-instant-cure-poison-recast: Area Cure Poison ends another player's poison spell with chain 1, so its 151 recast is cast AS that player (`recastAs`).
 * - SYS-spells/resist-line-carry-over: the resist line a finished cast left in the global PRF buffer is `takeUnflushedPrf` (the CAST command and the script op send it
 *   ahead of the prompt / next line; the autocombat tick's leftover rides the next tell_user of ANY player in the DLL, which the engine does not reproduce:
 *   SYS-spells/tick-resist-leftover-any-player).
 */

// Moved to commands/cast/ (same names, same text); re-exported so no caller changes.
export type { CastHost, Told } from "./cast/shared.js";
export { CastMode, blue, spellColour, roomColour, TOLD, AREA_TARGETS, spellHasAbility } from "./cast/shared.js";
export type { Word } from "./cast/display.js";
export { ptr, int, prf, displayDefaultLines, displayArea, displayMonsterTargetLines } from "./cast/display.js";

/**
 * The spells this port reproduces whole (see the header). `seen` guards the 151 chain; `textBlockLive` is the
 * script gate for a 148 block.
 */
export function castPorted(
  gd: GameData,
  spellId: number,
  textBlockLive: (block: number) => boolean,
  seen = new Set<number>(),
): boolean {
  const spell = gd.spells.get(spellId);
  if (!spell || seen.has(spellId)) return true; // a missing spell is never cast (the script op skips it)
  seen.add(spellId);
  // A target type the mode-0 gate refuses (before any cost or draw) runs
  // as ported whatever its shape (driven: cast_no_target_mode0.json target-codes; bare `cast glit`, F-203)
  if (!NO_TARGET_TYPES.has(spell.target)) return true;
  // Every spell type: 0-2 are one branch of the DLL (the evil gate, the round flag, the protected room), 3 and the rest the other; a
  // castMsgB of 0 or with no message record takes the built-in lines, with ability 120's opening each of them
  // (driven: cast-no-target-dormant, SYS-quests/script-cast-dormant and SYS-quests/script-cast-area-instants).
  // The target block's line 2 reaches other players on every party kind and area kind but the lasting type 12 (driven that way), so a garbage line 2 refuses the spell (1212 gnaj explosion: its odd-style
  // line 2 prints a `%s` read from the value word, the DLL's memory at DS:value; SYS-spells/area-instant-handlers-monster-only).
  const area = AREA_TARGETS.has(spell.target);
  const party = PARTY_TARGETS.has(spell.target);
  if (displayGarbage(gd, spell, party || (area && !(spell.target === 12 && spell.duration !== 0)))) return false; // (a lasting type 12 keeps its line 2 unchecked, as driven since F-202) // stack-garbage text (SYS-quests/script-cast-dormant)
  // A 122 / 153 removal on a group or area spell ends other players' slots: only spells with no 151 recast (no member-side cast)
  const removalOk = (a: { id: number; value: number }) =>
    (a.id !== 122 && a.id !== 153) || a.value === 0 || !gd.spells.get(a.value)?.abilities.some((x) => x.id === 151 && x.value !== 0);
  if ((area || party) && spell.duration === 0) {
    // An INSTANT spell on an area or a party (cast_no_target: every handler's "aimed at an area" arm): the fireball family (1 / 17), the
    // steal / energy / heal / mana / poison arms over the room's players (and monsters, but for the party kinds), the silly ones, Dispel (silly on
    // an area, the caster's own on a Full Party), a 148 block, the doors; the rest of its slots are display-only / no-op ids, the 151 / 164 chain, or
    // ids with no handler (an instant spell with one is silly, once per slot). Driven: SYS-spells/area-attack-instant (12),
    // SYS-spells/area-instant-handlers-monster-only and SYS-quests/script-cast-area-instants (the other kinds and arms).
    if (!spell.abilities.every(removalOk)) return false;
    const ok = (a: { id: number; value: number }) => {
      if (!a.id || NOOP_IDS.has(a.id) || !TABLE_IDS.has(a.id)) return true;
      if (a.id === 151) return !a.value || castPorted(gd, a.value, textBlockLive, seen);
      if (a.id === 148) return !a.value || textBlockLive(a.value);
      if (party && TELEPORT_IDS.has(a.id)) return true;
      return MULTI_INSTANT_IDS.has(a.id);
    };
    return spell.abilities.every(ok);
  }
  // A LASTING spell on an area or a party (cast_no_target, every handler's "aimed at an area" arm; F-202 and SYS-quests/script-cast-area-lasting): an id outside the
  // dispatch table, damage 1 and the heal / energy / hunger / thirst / mana / poison / cure-poison arms are the room add (`add_duration_spell_to_room`, scaled per target for
  // spell types 0-2), the display-only and silly ids tell nothing or print the silly lines, a 151 / 164 pair is the cast-on-ending store, 148 a block, 140 / 141 the teleport tail.
  if (area || party) {
    if (!spell.abilities.every(removalOk)) return false;
    const lastingOk = (a: { id: number; value: number }) => {
      if (!a.id || NOOP_IDS.has(a.id) || !TABLE_IDS.has(a.id)) return true;
      if (a.id === 148) return !a.value || textBlockLive(a.value);
      return true;
    };
    return spell.abilities.every(lastingOk);
  }
  // Target types 1, 2 and 6 (Self, Self or Single, Any): the effect lands on the caster; Any counts every player of the room
  // (`is_valid_target`), which only matters for the per-target share and the resist rolls (driven: the cast-no-target-dormant any-* blocks)
  if (spell.target !== 1 && spell.target !== 2 && spell.target !== 6) return false;
  for (const a of spell.abilities) {
    if (TABLE_IDS.has(a.id) && !NOOP_IDS.has(a.id) && !HANDLED_IDS.has(a.id)) return false;
    if (a.id === 151 && a.value && spell.duration === 0 && !castPorted(gd, a.value, textBlockLive, seen)) return false;
    if (a.id === 148 && a.value && !textBlockLive(a.value)) return false;
    // an instant Alter Hunger displays with its SLOT INDEX as the target usrnum (sic): slot 0 is the caster, a later slot another player
    // the port has no usrnum for. no-finding: all 26 shipped ability-15 spells are lasting (castNoTargetReach.census.test.ts)
    if (a.id === 15 && spell.duration === 0 && spell.abilities.indexOf(a) !== 0) return false;
  }
  return true;
}

/** `_PERFORM_SPELL_TERMINATION_PLAYER` on slot `k` (already the caller's choice), its text, its recast. */
export function terminateSlot(h: CastHost, k: number, recast: boolean): void {
  const p = h.player;
  const s = p.activeSpells[k]!;
  p.activeSpells[k] = null;
  const out = terminatePlayerSpell(h.gameData, p, s, { recast, rng: h.rng });
  if (out.wearOff) {
    h.send(out.wearOff);
    h.prompt();
  } else h.bareColour?.(YELLOW); // the wear-off colour is PRF'd before the (empty) line is tested
  if (out.recastSpellId) castNoTarget(h, out.recastSpellId, CastMode.Recast);
}

/** `terminate_user_poison_spell(usernum, plr)`: the first active spell of the poison element ends (recast on the caster; a gone record just clears). */
function terminatePoisonSpell(h: CastHost, t: Player): void {
  const gd = h.gameData;
  for (let k = 0; k < t.activeSpells.length; k++) {
    const s = t.activeSpells[k];
    if (!s) continue;
    const sp = gd.spells.get(s.spellId);
    if (!sp) {
      t.activeSpells[k] = null;
      continue;
    }
    if (sp.typeOfAttack === 6) {
      if (t === h.player) terminateSlot(h, k, true);
      else terminateMemberSlot(h, t, k, true); // chain 1: the 151 recast is cast AS that player (35, 633)
      return;
    }
  }
}

/**
 * The INSTANT arms of abilities 8 (Steal Hit Points), 11 (Alter Energy), 18 (Heal), 19 (Poison), 20 (Cure Poison) and 150 (Heal Mana) on an area or a
 * party (cast_no_target, ABL_STEALHP 3428 / ABL_ENERGY 3623 / ABL_HEAL 3879 / ABL_POISON 4103 / ABL_CUREPOISON 4307 / ABL_HEALMANA 4013): the
 * players of the room first (counted, valid, not a hidden evil target), then, for the area kinds, its monsters in slot order. `peramt` is the slot's value or
 * the divided share, `amount` its value or the roll (the monsters of 19 / 20 use `amount`, the rest `peramt`). The display runs per player until a handler has
 * told (`alreadyTold`). Returns false when the arm printed (line with nobody else: 18 / 150; the caller
 * does not set `told`).
 * Driven: scripts/dll-driver/gen-cast-area-attack.py "E" blocks -> castAreaAttack.drivenDiff.test.ts.
 */
function areaInstant(id: number, h: CastHost, told: Told, spell: SpellTemplate, sc: AreaScope, peramt: number, amount: number, alreadyTold: boolean): boolean {
  const p = h.player;
  let toldNow = alreadyTold;
  if ((id === 18 || id === 150) && sc.nplayers <= 1 && spell.target === 3) {
    h.send(dllLine("1170:607"));
    return false;
  }
  for (const t of sc.everyone) {
    if (!areaPlayer(h, spell, sc, t)) continue;
    const mod = (): number => s16(Math.trunc((peramt * (100 - spellRandomModifier(h, spell, t))) / 100)); // (long)peramt * (100 - (long)mod) / 100
    switch (id) {
      case 8: {
        // the caster gains what the victim loses, up to his own maximum; the knock-out test adds peramt, not the share (sic)
        const share = mod();
        t.hp = s16(t.hp - share);
        p.hp = s16(p.hp + share);
        if (p.hp > p.maxHp) p.hp = p.maxHp;
        t.dirty = true;
        p.dirty = true;
        if (!toldNow) displayArea(h, told, spell, t, share);
        if (killedUser(h, t)) continue;
        if (t.hp <= 0 && s16(t.hp + peramt) > 0) knockDown(h, t);
        break;
      }
      case 11: {
        const share = mod();
        t.energy = u16(t.energy + share);
        t.dirty = true;
        if (!toldNow) displayArea(h, told, spell, t, share);
        killedUser(h, t); // only matters for a player who was already dead
        break;
      }
      case 18: {
        const gain = Math.max(0, t.hp + peramt > t.maxHp ? t.maxHp - t.hp : peramt);
        t.hp += gain;
        t.dirty = true;
        if (!toldNow) displayArea(h, told, spell, t, peramt);
        break;
      }
      case 19:
        if (targetHas(h, t, 21)) break; // Poison Immunity
        if (s16(t.poison ?? 0) < peramt) t.poison = peramt;
        t.dirty = true;
        if (!toldNow) displayArea(h, told, spell, t, peramt);
        break;
      case 20:
        if (targetHas(h, t, 21)) break;
        terminatePoisonSpell(h, t);
        t.poison = s16((t.poison ?? 0) - peramt); // not kept at 0 or above (sic)
        t.dirty = true;
        if (!toldNow) displayArea(h, told, spell, t, peramt);
        break;
      case 150: {
        const gain = u16(t.sp + peramt) > u16(t.maxSp) ? t.maxSp - t.sp : peramt;
        t.sp = Math.max(0, t.sp + gain);
        t.dirty = true;
        if (!toldNow) displayArea(h, told, spell, t, gain);
        break;
      }
    }
  }
  const amountNow = peramt;
  for (const { m, t } of areaMonsters(h, spell, sc)) {
    switch (id) {
      case 8: {
        m.dirty = true;
        // The resist test is `resroll <= min(mr / 2, 98)` with mr from `get_monster_ability_value(..., kmon) + kmon->magicres` and a `kmon` the handler never sets
        // . Driven (e-8-resist, e-8-ab36: 62 cases over template MR 0-150, ability 0x24 0-150, 12 seeds): the DLL's monsters NEVER resist
        // whatever the roll, so the roll is drawn and the line branch and the zeroed peramt are unreachable (F-280)
        genrnd(h.rng, 1, 100);
        if (!toldNow) monsterDisplay(h, told, spell, m, amountNow);
        toldNow = true;
        m.hp = s16(m.hp - amountNow);
        p.hp = s16(p.hp + amountNow);
        if (p.hp > p.maxHp) p.hp = p.maxHp;
        p.dirty = true;
        monsterKilledOrFollows(h, m, t);
        break;
      }
      case 11:
        m.dirty = true;
        m.energy = u16(m.energy + peramt);
        break;
      case 18: {
        const share = m.hp + peramt > m.maxHp ? m.maxHp - m.hp : peramt;
        if (share === 0) break;
        m.dirty = true;
        m.hp += share;
        if (!toldNow) monsterDisplay(h, told, spell, m, peramt);
        toldNow = true;
        break;
      }
      case 19:
        if (monsterHasAbility(21, m, t, abilityData(h))) break;
        m.dirty = true;
        if (s16(m.poisonDamage) < amount) m.poisonDamage = amount;
        if (!toldNow) monsterDisplay(h, told, spell, m, amount);
        toldNow = true;
        monsterMayFollow(h, m, t);
        break;
      case 20:
        m.dirty = true;
        if (s16(m.poisonDamage) < amount) m.poisonDamage = s16(m.poisonDamage - amount); // the test is inverted (sic)
        if (m.poisonDamage < 0) m.poisonDamage = 0;
        if (!toldNow) monsterDisplay(h, told, spell, m, amount);
        toldNow = true;
        break;
    }
  }
  return true;
}

/**
 * The DLL's PRF buffer is one global: `_COUNT_VALID_TARGETS` only `_PRF`s ("prf only buffers the text; the caller
 * sends it"), and the next `_TELL_USER` / `_TELL_ROOM` of ANY recipient carries it (F-263). `pending` holds that text until the next send of the cast; a cast whose
 * handlers tell nobody afterwards (the Alter Energy / Thirst instants) never sends it: the top-level cast hands it on as `takeUnflushedPrf` (SYS-spells/resist-line-carry-over).
 */
const PRF = { depth: 0, pending: "", lastToUser: "" };

/** `raw` with every send carrying the pending buffer first (the prototype chain keeps the rest of the host, live fields included). */
function bufferedHost(raw: CastHost): CastHost {
  const take = (): string => {
    const t = PRF.pending;
    PRF.pending = "";
    return t;
  };
  const out = Object.create(raw) as CastHost;
  out.send = (text) => {
    // `_TELL_USER` leaves prfbuf as it was (it only resets PRFPTR): a tell with nothing prf'd resends this (resendLastTell)
    PRF.lastToUser = take() + text;
    raw.send(PRF.lastToUser);
  };
  out.sendToRoom = (text, level) => raw.sendToRoom(take() + text, level);
  if (raw.sendTo) out.sendTo = (p, text) => raw.sendTo!(p, take() + text);
  if (raw.sendToRoomExcept) out.sendToRoomExcept = (text, also) => raw.sendToRoomExcept!(take() + text, also);
  if (raw.bareColour) {
    out.bareColour = (sgr, to) => {
      const t = take();
      if (t) (to && to !== raw.player ? raw.sendTo?.(to, t.slice(0, -1)) : raw.send(t.slice(0, -1)));
      raw.bareColour!(sgr, to);
    };
  }
  return out;
}

/**
 * The text a finished top-level cast left in the DLL's PRF buffer (`prfbuf` is global and only `tell_user` / `clrprf` empty it): the resist line of a cast that told nobody
 * afterwards. The caller's next output carries it (SYS-spells/resist-line-carry-over): the CAST command's `prf_prompt` + `tell_user` (execute_input, stage 6), a
 * script block's next `tell_user`, an item use's reply. `takeUnflushedPrf` hands it over once; a caller that never takes it drops it at the next cast.
 */
const UNFLUSHED = { text: "" };
export function takeUnflushedPrf(): string {
  const t = UNFLUSHED.text;
  UNFLUSHED.text = "";
  return t;
}

/** True = the cast went off (the script op passes); false = refused (the line fails). */
export function castNoTarget(host: CastHost, spellId: number, mode: CastMode): boolean {
  if (PRF.depth === 0) UNFLUSHED.text = "";
  PRF.depth++;
  try {
    return castNoTargetBuffered(bufferedHost(host), spellId, mode);
  } finally {
    if (--PRF.depth === 0) {
      UNFLUSHED.text = PRF.pending;
      PRF.pending = "";
    }
  }
}

/**
 * `_CAST_NO_TARGET` in its four phases, in the DLL's order: `castOpen` (refusals, `_COUNT_VALID_TARGETS`, mode gates)
 * `castSpend` (resources, fizzle, spend, magnitude, the 122 / 153 pre-pass), the effects loop (here: one `ABILITY_FX` handler per
 * ability slot over the shared `CastFx`), `castFinish` (teleport, recalcs, the 151 on-ending cast). STRICT tier: the genrnd draws
 * (resist, fizzle, magnitude, Open Door, on-ending) keep their order and count.
 */
function castNoTargetBuffered(h: CastHost, spellId: number, mode: CastMode): boolean {
  const c = castOpen(h, spellId, mode);
  if (typeof c === "boolean") return c;
  const { spell, group, area, everyone, counted, timers, evilFlags } = c;

  const r = castSpend(c);
  if (typeof r === "boolean") return r;
  const { roll, perTarget } = r;
  const { evilSpell } = c;

  const fx: CastFx = {
    roll,
    multi: area || group,
    scope: () => ({ everyone, evilSpell, onlyHidden: (evilFlags & 2) !== 0, timers, monsters: area, nplayers: counted.length }),
    doneDisplay: false,
    teleRoom: 0,
    teleMap: 0,
    onEnding: 0,
    onEndingChance: 100,
    lastLocal70: roll,
    staleDmg: 0,
  };
  for (const a of spell.abilities) {
    const local70 = a.value !== 0 ? a.value : roll; // [bp-0x6e]
    fx.lastLocal70 = local70;
    const iVar6 = a.value !== 0 ? a.value : perTarget; // [bp-0x6c]
    if (NOOP_IDS.has(a.id)) continue;
    if (!TABLE_IDS.has(a.id)) {
      fxFallThrough(c, fx, local70, iVar6);
      continue;
    }
    ABILITY_FX.get(a.id)?.(c, fx, local70, iVar6, a.id);
  }

  return castFinish(c, fx, mode);
}

/**
 * Phase 4 of `_CAST_NO_TARGET`: the teleport (140 / 141), `_UPDATE_ROOM_USERS_STATS`, the 151 on-ending cast (its genrnd) and the
 * autocombat tail.
 */
function castFinish(c: CastRun, fx: CastFx, mode: CastMode): boolean {
  const { h, gd, spell, p, told, group, everyone, valid, counted, resistedSelf } = c;
  // `+0x6e6 = -1` (the engine has no drag slot to clear), then type 13 moves the caster and every
  // group slot that passes the party test (`inParty`; a slot not in game is scrubbed to -1; no room test), and any
  // other type stops the caster's followers and moves the caster alone.
  if (fx.teleRoom !== 0 && fx.teleMap !== 0 && loadMapEnabled(fx.teleMap, undefined, worldAnchors(h.gameData))) {
    if (!fx.doneDisplay) {
      if (group) displayArea(h, told, spell, p, fx.lastLocal70);
      else displaySpellSuccess(h, told, spell, true, fx.lastLocal70);
    }
    // `plr->dragging = -1` (teleport tail, before the switch): the drag slot (+0x6e6) clears, the dragging bit stays (F-260)
    clearDragSlotOnly(p);
    if (spell.target === 13) {
      // only TGT_FULLPARTY takes the group along (teleport tail: `switch (spl->target)`); a Divided Party (10) moves the caster alone (driven: k-tele-t10)
      h.teleport(fx.teleRoom, fx.teleMap);
      for (let k = 0; k < p.partyMembers.length; k++) {
        const id = p.partyMembers[k];
        const f = id === NONE ? undefined : h.playerById?.(id);
        if (!f) {
          p.partyMembers[k] = NONE;
          continue;
        }
        if ((lead(f) === lead(p) || lead(f) === p.id || lead(p) === id) && (lead(p) !== NONE || lead(f) !== NONE)) {
          h.teleportPlayer?.(f, fx.teleRoom, fx.teleMap);
        }
      }
    } else {
      h.stopFollowing?.();
      h.teleport(fx.teleRoom, fx.teleMap);
    }
  }
  // `_UPDATE_ROOM_USERS_STATS(spell, usrnum)`: `_CALCULATE_SECONDARY_STATS` on every counted valid player (+0x7ae & 0x10)
  // BEFORE the 151 recast reads the caster's spellcasting (driven: cast-no-target-ac-recast-151). The engine recalcs the caster alone.
  if (valid.includes(p) && !resistedSelf) h.recalc();
  // ... and, for the types that count other players (Any, the areas), every OTHER counted player (+0x7ae & 0x10), usrnum order
  for (const t of everyone) if (t !== p && counted.includes(t) && t.castMark) (h.recalcPlayer ?? ((x: Player) => recalc(gd, x)))(t);
  if (fx.onEnding !== 0 && genrnd(h.rng, 0, 100) < fx.onEndingChance && gd.spells.has(fx.onEnding)) castNoTarget(h, fx.onEnding, mode);
  h.recalc();
  autocombatTail(c);
  return true;
}

// Steal Hit Points (ABL_STEALHP): silly on oneself and on a lasting area; an instant area / party spell takes the victims' HP for the caster
// (players, then the area kinds' monsters, each of which may resist: a genrnd(1,100) <= min(MR / 2, 98)). Driven: the area key's "E" blocks
function fxStealHp(c: CastRun, fx: CastFx, local70: number, iVar6: number): void {
  const { h, spell, told } = c;
  const { multi, scope } = fx;
  if (spell.duration !== 0 || !multi) {
    sillySpell(h);
    return;
  }
  areaInstant(8, h, told, spell, scope(), iVar6, local70, fx.doneDisplay);
  fx.doneDisplay = true;
}

// Alter Energy Level (ABL_ENERGY). Self: duration 0 adds the amount to the caster's combat energy (word +0xba, no display, no
// told); lasting = the ADD (refresh 1). Area: lasting = the room add; instant = each valid player's share and the area kinds' monsters' energy.
function fxEnergy(c: CastRun, fx: CastFx, local70: number, iVar6: number): void {
  const { h, spell, p, told, group, area, everyone } = c;
  const { multi, scope } = fx;
  if (spell.duration === 0) {
    if (multi) {
      areaInstant(11, h, told, spell, scope(), iVar6, local70, fx.doneDisplay);
      fx.doneDisplay = true;
    } else p.energy = u16(p.energy + local70);
  } else {
    if (!fx.doneDisplay) {
      if (group || area) addDurationSpellToRoom(h, told, spell, iVar6, everyone);
      else addCastSpellToUser(h, told, spell, local70);
    }
    fx.doneDisplay = true;
  }
}

// Freedom (ABL_FREEDOM): an area spell is silly. Self: instant = the display, then every active spell holding (74) or paralysing
// (75) the caster ends (the first such ability of each spell, `perform_spell_termination_player(..., 1)`; a slot whose spell record is
// gone just clears); lasting = the ADD
function fxFreedom(c: CastRun, fx: CastFx, local70: number, iVar6: number): void {
  const { h, gd, spell, p, told, group, area } = c;
  if (group || area) {
    sillySpell(h);
    return;
  }
  if (spell.duration !== 0) {
    if (!fx.doneDisplay) addCastSpellToUser(h, told, spell, local70);
    fx.doneDisplay = true;
    return;
  }
  if (!fx.doneDisplay) displaySpellSuccess(h, told, spell, true, local70);
  fx.doneDisplay = true;
  for (let k = 0; k < p.activeSpells.length; k++) {
    const s = p.activeSpells[k];
    if (!s) continue;
    const sp = gd.spells.get(s.spellId);
    if (!sp) {
      p.activeSpells[k] = null;
      p.dirty = true;
    } else if (sp.abilities.some((x) => x.id === 74 || x.id === 75)) terminateSlot(h, k, true);
  }
}

// Poison (target types 1/2/6 =): skipped under ability 21; poison = max
function fxPoison(c: CastRun, fx: CastFx, local70: number, iVar6: number): void {
  const { h, spell, p, told, everyone } = c;
  const { multi, scope } = fx;
  if (multi) {
    // an area / party kind (ABL_POISON): instant = the players' and the area kinds' monsters' poison rises (the immune are skipped), the display
    // per player until told; lasting = the same without the display, then the room add
    if (spell.duration === 0) areaInstant(19, h, told, spell, scope(), iVar6, local70, fx.doneDisplay);
    else {
      const sc = scope();
      for (const t of everyone) {
        if (!areaPlayer(h, spell, sc, t) || targetHas(h, t, 21) || s16(t.poison ?? 0) >= iVar6) continue;
        t.poison = iVar6;
        t.dirty = true;
      }
      for (const { m, t } of areaMonsters(h, spell, sc)) {
        if (monsterHasAbility(21, m, t, abilityData(h))) continue;
        m.dirty = true;
        if (s16(m.poisonDamage) < local70) m.poisonDamage = local70;
      }
      if (!fx.doneDisplay) addDurationSpellToRoom(h, told, spell, iVar6, everyone);
    }
    fx.doneDisplay = true;
    return;
  }
  if (h.hasAbility(21)) return;
  if (s16(p.poison ?? 0) < local70) p.poison = local70;
  p.dirty = true;
  if (!fx.doneDisplay) {
    if (spell.duration === 0) displaySpellSuccess(h, told, spell, true, local70);
    else addCastSpellToUser(h, told, spell, local70);
  }
  fx.doneDisplay = true;
}

// Dispel (target types 1/2/6/13 =): a lasting spell is silly, and so is any area kind (the Full Party's is the caster's own)
function fxDispel(c: CastRun, fx: CastFx, local70: number, iVar6: number): void {
  const { h, gd, spell, p, told, area } = c;
  if (spell.duration !== 0 || area || spell.target === 10) {
    sillySpell(h);
    return;
  }
  if (!fx.doneDisplay) displaySpellSuccess(h, told, spell, true, local70);
  fx.doneDisplay = true;
  // every active spell carrying ability `value` (-1 = all; the roll 0 of 310/213/645 = an empty slot) ends
  for (let k = 0; k < p.activeSpells.length; k++) {
    const s = p.activeSpells[k];
    if (!s) continue;
    const sp = gd.spells.get(s.spellId);
    if (!sp) {
      p.activeSpells[k] = null;
      p.dirty = true;
    } else if (local70 === -1 || spellHasAbility(sp, local70)) terminateSlot(h, k, true);
  }
}

// Heal (self): clamped to max HP (signed), no floor
function fxHeal(c: CastRun, fx: CastFx, local70: number, iVar6: number): void {
  const { h, spell, p, told, everyone } = c;
  const { roll, multi, scope } = fx;
  if (multi && spell.duration !== 0) {
    // a lasting area / group heal is the room add (ABL_HEAL: `add_duration_spell_to_room(spl, peramt,...)` unless told; F-264)
    if (!fx.doneDisplay) addDurationSpellToRoom(h, told, spell, iVar6, everyone);
  } else if (multi) {
    // every counted target in usrnum order, the delta floored at 0 (driven: over max HP stays; a resisted member with a stale mark is
    // healed: f202-rain-*-stale-mark), the display per target until a handler has displayed; the area kinds then heal the room's monsters. Divided Area
    // Not You with nobody else counted prints and tells nothing
    if (!areaInstant(18, h, told, spell, scope(), iVar6, local70, fx.doneDisplay)) return;
  } else if (spell.duration !== 0) {
    if (!fx.doneDisplay) addCastSpellToUser(h, told, spell, local70);
  } else {
    const amt = p.hp + local70 > p.maxHp ? p.maxHp - p.hp : local70;
    p.hp += amt;
    p.dirty = true;
    if (!fx.doneDisplay) displaySpellSuccess(h, told, spell, false, roll);
  }
  fx.doneDisplay = true;
}

// Heal Mana (self): the same on mana, unsigned clamp, floored at 0
function fxHealMana(c: CastRun, fx: CastFx, local70: number, iVar6: number): void {
  const { h, spell, p, told, everyone } = c;
  const { roll, multi, scope } = fx;
  if (multi && spell.duration !== 0) {
    if (!fx.doneDisplay) addDurationSpellToRoom(h, told, spell, iVar6, everyone); // a lasting area heal is the room add
  } else if (multi) {
    // the same clamp per counted target (driven: mana over max drops to max); players only, the display carries the gain
    if (!areaInstant(150, h, told, spell, scope(), iVar6, local70, fx.doneDisplay)) return;
  } else if (spell.duration !== 0) {
    if (!fx.doneDisplay) addCastSpellToUser(h, told, spell, local70);
  } else {
    const amt = u16(p.sp + local70) > u16(p.maxSp) ? p.maxSp - p.sp : local70;
    p.sp = Math.max(0, p.sp + amt);
    p.dirty = true;
    if (!fx.doneDisplay) displaySpellSuccess(h, told, spell, false, roll);
  }
  fx.doneDisplay = true;
}

// Cure Poison (self): end the first poison-category spell, then poison -= value
function fxCurePoison(c: CastRun, fx: CastFx, local70: number, iVar6: number): void {
  const { h, spell, p, told, everyone } = c;
  const { multi, scope } = fx;
  if (multi) {
    // an area / party kind (ABL_CUREPOISON): instant = each valid, un-immune player's poison spell ends and its poison drops by the share (no floor)
    // the area kinds' monsters' poison is lowered (the test is inverted); lasting = the room add
    if (spell.duration === 0) areaInstant(20, h, told, spell, scope(), iVar6, local70, fx.doneDisplay);
    else if (!fx.doneDisplay) addDurationSpellToRoom(h, told, spell, iVar6, everyone);
    fx.doneDisplay = true;
    return;
  }
  if (spell.duration !== 0) {
    if (!fx.doneDisplay) addCastSpellToUser(h, told, spell, local70);
  } else {
    terminatePoisonSpell(h, p); // the first active spell whose record +0xcc (TypeOfAttack) is 6
    p.poison = Math.max(0, s16((p.poison ?? 0) - local70));
    p.dirty = true;
    if (!fx.doneDisplay) displaySpellSuccess(h, told, spell, false, iVar6);
  }
  fx.doneDisplay = true;
}

// Remove Curse (self): the display, then every worn item with 82, or 83 below the level (silly on any area or party kind)
function fxRemoveCurse(c: CastRun, fx: CastFx, local70: number, iVar6: number): void {
  const { h, gd, spell, p, told } = c;
  const { multi } = fx;
  if (spell.duration !== 0 || multi) {
    sillySpell(h);
    return;
  }
  if (!fx.doneDisplay) displaySpellSuccess(h, told, spell, true, local70);
  fx.doneDisplay = true;
  for (const id of h.wornItemIds()) {
    const t = id ? gd.items.get(id) : undefined;
    if (!t) continue;
    const major = t.abilities.find((x) => x.id === 83)?.value ?? 0;
    if (t.abilities.some((x) => x.id === 82) || (major > 0 && u16(p.level) > u16(major))) h.removeArmour(id);
  }
  // The wielded-weapon block re-reads worn slot 20 (the stale loop index), past the array: no-op.
}

/** The effects loop's cases by ability id (TABLE_IDS less the no-ops). */
const ABILITY_FX = new Map<number, AbilityFx>([
  [1, fxDamage],
  [17, fxResistedDamage],
  [15, fxHunger],
  [44, fxStat],
  [45, fxStat],
  [46, fxStat],
  [47, fxStat],
  [48, fxStat],
  [49, fxStat],
  [16, fxThirst],
  [6, fxEnslave],
  [8, fxStealHp],
  [11, fxEnergy],
  [12, fxSummon],
  [161, fxOpenDoor],
  [81, fxFreedom],
  [88, fxAlterHp],
  [19, fxPoison],
  [73, fxDispel],
  [18, fxHeal],
  [150, fxHealMana],
  [20, fxCurePoison],
  [84, fxRemoveCurse],
  [140, fxTeleRoom],
  [141, fxTeleMap],
  [143, fxClearRoomItem],
  [148, fxTextBlock],
  [151, fxOnEnding],
  [164, fxOnEndingChance],
]);

/**
 * Phase 2 of `_CAST_NO_TARGET`: the resources (energy, mana, level), the fizzle roll (drawn in every mode), the first pass over the abilities
 * (163 components, 52 evil), the mode-0 round and fizzle, the spend, the magnitude roll, and the 122 / 153 pre-pass. A boolean is the
 * cast's return; else the roll and its per-target share.
 */
function castSpend(c: CastRun): { roll: number; perTarget: number } | boolean {
  const { h, gd, spell, p, command, ac, told, name, kai: kaiClass, everyone, timers, count, reEngage, gate } = c;
  // Resources (energy +0xba, mana +0x5f7, level).
  const kai = kaiClass;
  if (p.energy < u16(spell.energy) || p.sp < spell.manaCost || u16(p.level) < u16(spell.level)) {
    if (ac) {
      // silent: the energy is spent when there is that much, then mana short = energy 0; re-engaged
      if (u16(spell.energy) <= u16(p.energy)) p.energy -= u16(spell.energy);
      reEngage(p.sp < spell.manaCost);
      return false;
    }
    if (p.energy < u16(spell.energy)) {
      // its own tell_user, then the shared one with nothing prf'd: it resends the line (_TELL_USER only resets PRFPTR
      // cast_no_target), so the player sees it twice (SYS-spells/cmt-energy-refusal-doubled)
      // the first carries any pending resist line, and so does the resend (driven c-energy-short-cmd-t11)
      h.send(`${RED}${dllLine("1170:4f8", kai ? dll("1170:519") : dll("1170:529"))}`);
      h.send(PRF.lastToUser);
    } else if (p.sp < spell.manaCost) h.send(`${RED}${dllLine("1170:659", kai ? dll("1170:675") : dll("1170:68e"))}`);
    else h.send(`${RED}${dllLine("1170:6a6")}`);
    return false;
  }

  const fizzleRoll = genrnd(h.rng, 0, 100); // the fizzle roll: drawn in every mode, only mode 0 reads it
  // Ability 52: the same gate for a spell of any type, once per slot holding it.
  for (const a of spell.abilities) {
    // Ability 163 (use_spell_component, in the same first pass, slot order): no component = the energy and mana are spent, the
    // caster and the room are told, and the cast ends (return 0; no fizzle roll, no recalculation)
    if (a.id === 163 && !(h.consumeComponent?.(u16(a.value)) ?? false)) {
      p.energy -= spell.energy;
      p.sp -= Math.max(spell.manaCost, 0);
      h.send(`${DARK_CYAN}${dllLine("1170:34f")}`);
      h.prompt();
      h.sendToRoom(`${DARK_CYAN}${dllLine("1170:394", name, spell.name)}`, ROOM_LEVEL_MEDIUM); // TRN_MEDIUM
      return false;
    }
    if (a.id === 52) c.evilSpell = true;
    if (a.id === 52 && gate() && evilWarningsToRoom(h, timers, spell, true)) return false;
  }

  // Mode 0,. Any type but 0-2 first needs this round's cast (+0x6ed & 4, granted by the ENERGY tick) and
  // spends it, plain text (no refusal red). Then a difficulty under 200 fizzles when min(spellcasting + difficulty, 98)
  // <= the roll; a kai never fizzles (local_25 is set at for class magic type 5).
  if (command) {
    if (!(spell.spellType >= 0 && spell.spellType <= 2)) {
      if (!p.castAvailableThisRound) {
        h.send(dllLine("1170:4f8", kai ? dll("1170:519") : dll("1170:529")));
        return false;
      }
      p.castAvailableThisRound = false;
    }
    const sum = s16(p.spellcasting + spell.difficulty);
    if (!kai && s16(spell.difficulty) < 200 && (sum < 99 ? sum : 98) <= fizzleRoll) {
      h.send(`${DARK_CYAN}${dllLine("1170:1aa", spell.name)}`); // both verbs
      h.prompt();
      h.sendToRoom(`${DARK_CYAN}${dllLine("1170:394", name, spell.name)}`, ROOM_LEVEL_MEDIUM); // TRN_MEDIUM (driven R:..:10)
      p.energy -= spell.energy;
      p.sp -= Math.max(Math.trunc(spell.manaCost / 2), 0);
      h.recalc();
      autocombatTail(c); // the fizzle joins (no 151 recast is set yet)
      return true;
    }
  }

  p.energy -= spell.energy;
  p.sp -= Math.max(spell.manaCost, 0);

  // The magnitude: bounds scale as trunc(incr * level / lvls); one draw.
  const lvl = effectiveSpellLevel(p.level, spell.levelCap);
  const scale = (incr: number, lvls: number) => (lvls === 0 ? 0 : Math.trunc((incr * lvl) / lvls));
  const max = spell.max + scale(spell.maxIncrease, spell.lvlsMaxIncr);
  const min = Math.min(spell.min + scale(spell.minIncrease, spell.lvlsMinIncr), max);
  const roll = genrnd(h.rng, 0, max - min + 1) + min;
  const perTarget = spell.target >= 11 ? roll : Math.trunc(roll / count);

  // The Remove-spell / Terminate-spell pre-pass (abilities 122 / 153 with a spell id). Target types 1 / 2 / 6
  // the first of the caster's active spells it names ends, and the whole cast returns at once. Types 3 / 5
  // 9-13: every in-game player `_IS_VALID_TARGET` passes, marked (+0x7ae & 0x10) and in the caster's room, loses EVERY slot holding
  // it: the display once per entry (`_DISPLAY_SPELL_SUCCESS(usrnum, usrnum, ..., member name, roll)`: the caster's own blocks,
  // the told flags shared with the cast), the termination, `_CALCULATE_SECONDARY_STATS`, and the member's mark cleared, so it
  // gets no lasting add below. The cast goes on. Driven: f202-chant-*-blight*, f202-blight-*-chant*.
  for (const a of spell.abilities) {
    if ((a.id !== 122 && a.id !== 153) || a.value === 0) continue;
    if ([3, 5, 9, 10, 11, 12, 13].includes(spell.target)) {
      let shown = false; // local_39
      for (const t of everyone) {
        if (!isValidTarget(h, p, t, spell) || !t.castMark || roomKey(t.room) !== roomKey(p.room)) continue;
        for (let k = 0; k < t.activeSpells.length; k++) {
          const s = t.activeSpells[k];
          if (!s || s.spellId !== a.value) continue;
          if (!gd.spells.has(s.spellId)) {
            t.activeSpells[k] = null;
            continue;
          }
          if (!shown) displaySpellSuccess(h, told, spell, true, roll);
          shown = true;
          if (t === p) terminateSlot(h, k, a.id === 122);
          else terminateMemberSlot(h, t, k);
          if (t === p) h.recalc();
          else (h.recalcPlayer ?? ((x: Player) => recalc(gd, x)))(t);
          t.castMark = false;
        }
      }
      continue;
    }
    if (![1, 2, 6].includes(spell.target)) continue;
    for (let k = 0; k < p.activeSpells.length; k++) {
      const s = p.activeSpells[k];
      if (!s || s.spellId !== a.value) continue;
      if (!gd.spells.has(s.spellId)) {
        p.activeSpells[k] = null;
        continue;
      }
      displaySpellSuccess(h, told, spell, true, roll);
      terminateSlot(h, k, a.id === 122);
      h.recalc();
      return true;
    }
  }
  return { roll, perTarget };
}

/** -6773: under the autocombat tick, mana short of another cast = energy 0 (675a), then the record re-engages. */
function autocombatTail(c: CastRun): void {
  if (c.ac) c.reEngage(c.p.sp < c.spell.manaCost);
}

/**
 * Phase 1 of `_CAST_NO_TARGET`: the mode-0 gates, the protected room, the target kind, `_COUNT_VALID_TARGETS` (its resist draws) and the
 * mode gates (the evil warnings, the CAST command's engage, the magery). A boolean is the cast's return; else the run goes on.
 */
function castOpen(h: CastHost, spellId: number, mode: CastMode): CastRun | boolean {
  const gd = h.gameData;
  const spell = gd.spells.get(spellId);
  if (!spell) return false;
  const p = h.player;
  const command = mode === CastMode.Command;
  const ac = h.autocombat === true;
  /** 66bc: under the autocombat tick a refused cast keeps the record (energy 0 first when asked). */
  const reEngage = (zeroEnergy: boolean): void => {
    if (zeroEnergy) p.energy = 0;
    h.engageAutocombat?.(spell.id);
  };
  // Mode 0 (the CAST command) only, : confusion (its own lines; the tick re-engages with energy 0), then a
  // dead or afraid caster returns silently (the tick: *Combat Off*, and no re-engage). SYS-spells/autocombat-cast-no-target.
  if (command && h.checkConfusion?.()) {
    if (ac) reEngage(true);
    return false;
  }
  if (command && (p.hp < 1 || p.afraid)) {
    if (ac) h.displayAutocombatBroken?.();
    return false;
  }
  // `_CLEAR_SPELL_TOLD_FLAGS`: the two told flags are DLL globals, not locals. A nested cast (a 148 block's `cast`) clears
  // them at its start and its display sets them, so the outer cast's own display, which comes after the block, is
  // already told (driven: content-1508-4..7, the 627 -> block 1500 -> 628 chain).
  const told = TOLD;
  told.caster = false;
  told.room = false;
  const name = h.playerName();

  // Mode 0, : MageBind (79) fails any cast, KaiBind (159) a kai's, in the refusal red (DS:0x3ba, the same
  // SGR as 0x62a), each after `_CLEAR_SPELL_TOLD_FLAGS`.
  const kaiClass = classRecord(gd, p.classId)?.castingType === CastingType.Kai;
  if (command && h.hasAbility(79)) {
    h.send(`${RED}${dllLine("1170:3d4")}`);
    if (ac) reEngage(true); // joined_r0x1060216c, as confusion
    return false;
  }
  if (!classRecord(gd, p.classId)) return false; // get_class_data(0) finds the cache's empty slot (data/emptyCacheSlot.ts)
  if (command && kaiClass && h.hasAbility(159)) {
    h.send(`${RED}${dllLine("1170:3e7")}`);
    if (ac) reEngage(true);
    return false;
  }

  // The protected-room refusal (every mode, before the target check): a spell of type 0-2 or with
  // ability 52 in a Protected room prints (after the line erase; no shipped room has a custom
  // `_DISPLAY_PROTECTED_REASON` text, F-127) and still spends its energy when the caster has that much. The sysop
  //  bypass is not player-reachable (no-finding: as world/roomAttributes.ts `isProtectedRoom`); tournament
  // mode (` == 2`) also skips the gate (SYS-death-respawn/tournament-mode). Driven in mode 2: the protected
  // blocks of world/spellRecast.truthTable.test.ts; mode 1 is SYS-status-effects/protected-room-script-cast.
  if (
    ((spell.spellType >= 0 && spell.spellType <= 2) || spell.abilities.some((a) => a.id === 52)) &&
    h.protectedRoom?.() &&
    !tournamentOn()
  ) {
    h.send(dllLine("1170:3fa"));
    if (u16(spell.energy) <= u16(p.energy)) p.energy -= u16(spell.energy);
    return false;
  }

  if (!NO_TARGET_TYPES.has(spell.target)) {
    h.send(`\x1b[1;31;40m${dllLine("1170:43f")}`); // bold red (driven: script cast unprotected-1)
    return false;
  }

  // every mode but the recast drops the caster's sneak and rest bits (+0x6e2 & ~0x404) and hide (+0x5ec)
  // before the count, so a refused "no effect" cast still unhides (driven: buff-532-hidden)
  if (mode !== CastMode.Recast) {
    p.sneaking = false;
    p.resting = false;
    p.hidden = false;
  }

  // _COUNT_VALID_TARGETS: every in-game player in usrnum order (types 12 / 13; the single-target types
  // see the caster alone, `_IS_VALID_TARGET` refusing it for 3, 9 and 12). An invalid player's +0x7ae & 0x10 is cleared. A valid
  // one resists when a worn item's Negate word names the spell (no draw), else on GENRDN(1,100) <= min(its
  // +0xc2 >> 1, 98), drawn for typeOfResists 2 and for 1 when the TARGET has ability 51 (Anti-Magic: the Witchunter class). A
  // resisted one gets in the caster's buffer and keeps its mark as it was (driven f202-*-stale-mark)
  // the rest are counted and marked. Type 12 then counts the room's monsters (room slot order), with no resist.
  const group = PARTY_TARGETS.has(spell.target);
  const area = AREA_TARGETS.has(spell.target);
  const anyT = spell.target === 6; // TGT_ANY counts every player of the room (is_valid_target), though its effects land on the caster (F-264)
  // `count_valid_targets` walks every player of the game whatever the kind: an invalid one (a self cast's every other player) loses its +0x7ae & 0x10 mark
  const everyone = h.players?.() ?? [p];
  const valid: Player[] = [];
  const counted: Player[] = [];
  // The flags byte `_COUNT_VALID_TARGETS` hands back ([bp-0x4b], -43106): bit 0 = a target
  // whose casting is evil (`_IS_VALID_TARGET`'s out flag), bit 1 cleared once such a target is visible (not
  // hidden, or the caster sees hidden: 0x6e3 & 0x20 = ability 57). It gates `_ADD_EVIL_WARNINGS_TO_ROOM` below.
  const timers = h.evilTimers ?? new EvilTimers();
  let evilFlags = 2;
  for (const t of everyone) {
    const ok = isValidTarget(h, p, t, spell);
    if (!ok) {
      if (t === p) h.markCounted?.(p, false);
      t.castMark = false;
      continue;
    }
    valid.push(t);
    let resisted = itemImmune(h, t, spell.id);
    if (!resisted && (spell.typeOfResists === 2 || (spell.typeOfResists === 1 && targetHas(h, t, 51)))) {
      resisted = genrnd(h.rng, 1, 100) <= Math.min(u16(t.spellAccuracy) >> 1, 98);
    }
    if (resisted) {
      PRF.pending += `${CYAN}${dllf("1170:1e2", t === p ? name : givenName(t))}`; // DS:0x1cd +, the target's +0x1e (buffered, F-263)
    } else {
      if (evilTarget(timers, p, t)) {
        evilFlags |= 1;
        if (!t.hidden || hasAbilitySource(dynamicAbilityMap(p, gd), 57)) evilFlags &= ~2; // caster->status & ST_SEEHIDDEN: any source
      }
      counted.push(t);
      t.castMark = true;
      if (t === p) h.markCounted?.(p, true);
    }
    // every valid player target of a spell whose type is not 3 drops its sneak and rest bits
    // (+0x6e2 & ~0x404), resisted or not and in every mode (the recast's caster too).
    if (spell.spellType !== 3) {
      t.sneaking = false;
      t.resting = false;
    }
  }
  const monsters = area ? (h.roomMonsters?.() ?? []).filter((m) => isValidMonsterTarget(h, spell, m)) : [];
  for (const m of monsters) {
    if (!evilMonster(h, m)) continue;
    evilFlags |= 1;
    evilFlags &= ~2;
  }
  let count = counted.length + monsters.length;
  const resistedSelf = valid.includes(p) && !counted.includes(p);
  if (count === 0) {
    h.send(dllLine("1170:46a"));
    return false;
  }

  const gate = () =>
    !(h.roomType?.() === 5 && (h.arenaSafe?.() ?? ARENA_FLAG)) && (evilFlags & 1) !== 0 && (evilFlags & 2) === 0;
  /** `evilspell` (cast_no_target): set by an Evil-in-Combat slot (52), or by the modes-1/2 evil gate of an attack type. Area damage skips a hidden evil target when set. */
  let evilSpell = false;
  // Mode 0, : only a spell of type 0-2 has a gate here. Its evil warnings give the points when the
  // spell is instant (duration +0xca == 0) and the CAST command runs it (clear); an instant one from the
  // command then engages autocombat with the spell (*Combat Engaged*, the room line, energy 0 at, the no-target
  // record) instead of casting. The autocombat tick's cast goes on to the resources. The magery check and the modes-1/2 evil
  // gate below are skipped (`_CMD_CAST` ran `_USER_CAN_USE_SPELL` already).
  if (command) {
    if (spell.spellType >= 0 && spell.spellType <= 2) {
      if (gate() && evilWarningsToRoom(h, timers, spell, !ac && spell.duration === 0)) return false;
      if (!ac && spell.duration === 0) {
        h.send(`${YELLOW}${dllLine("1170:4bc")}`); // DS:0x492
        h.sendToRoom(`${YELLOW}${dllLine("1170:4ce", name)}`);
        reEngage(true); // skips the stats refresh of 66d8
        return true;
      }
    }
  } else if (spell.mageryA !== 0) {
    // A magery-bound spell outside its class's magic type (class+0x40) or below its magic level (class+0x42,
    // extracted as `spellMultiplier`) is refused silently (modes 1 and 2).
    const cls = classRecord(gd, p.classId);
    if (!cls || cls.castingType !== spell.mageryA || cls.spellMultiplier < spell.mageryB) return false;
  }

  // The evil gate (modes 1 and 2): a spell of type 0-2 with an evil, visible target runs
  // `_ADD_EVIL_WARNINGS_TO_ROOM(spell, usrnum, 1)`, outside an arena room while the arena flag is set. A refusal
  // ends the cast. SYS-evil-points/pvp-branch-b.
  if (!command && spell.spellType >= 0 && spell.spellType <= 2 && gate()) {
    evilSpell = true;
    if (evilWarningsToRoom(h, timers, spell, true)) return false;
  }
  return {
    h, gd, spell, p, command, ac, told, name, kai: kaiClass, group, area, everyone, valid, counted, timers, evilFlags, count, resistedSelf,
    evilSpell, reEngage, gate,
  };
}
