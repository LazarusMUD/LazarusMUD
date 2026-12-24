/** The no-target cast's area and party loops: the players and monsters an area spell reaches, and the instant damage arms over them. Moved whole from commands/castNoTarget.ts (SYS-platform-beta/file-splits); that file's header holds the sources. */
import type { Player } from "../../types/player.js";
import type { MonsterTemplate, SpellTemplate } from "../../types/templates.js";
import type { MonsterInstance } from "../../types/world.js";
import { genrnd } from "../../combat/resolve.js";
import { killExp } from "../../combat/killExp.js";
import { getMonsterAbilityValue, monsterHasAbility } from "../../combat/fighter.js";
import { s16, u16 } from "../../util/int16.js";
import type { CastHost, AreaScope, Told } from "./shared.js";
import { spellColour, roomColour, abilityData } from "./shared.js";
import { displayMonsterTargetLines, displayArea } from "./display.js";
import { isValidTarget, evilTarget, isValidMonsterTarget, targetHas } from "./targets.js";
import { spellRandomModifier } from "./durations.js";

/**
 * The player loops' test (every handler's "aimed at an area" arm): counted by `count_valid_targets` (+0x7ae & 0x10), still `is_valid_target`, and not a
 * hidden evil target of an evil spell for a caster with the evil warnings on (`evil && evilspell && flags & CVTF_ONLYHIDDEN && PS_EVILWARN && hidden`).
 */
export function areaPlayer(h: CastHost, spell: SpellTemplate, sc: AreaScope, t: Player): boolean {
  const p = h.player;
  if (!t.castMark || !isValidTarget(h, p, t, spell)) return false;
  return !(evilTarget(sc.timers, p, t) && sc.evilSpell && sc.onlyHidden && p.evilWarnings && t.hidden);
}

/** `_CHECK_KILL_USER(t, usrnum)` for a player of an area loop (the caster itself on the kinds that include it); true = the death pipeline ran. */
export const killedUser = (h: CastHost, t: Player): boolean => (t === h.player ? h.checkKillUser() : (h.checkKillUserOf?.(t) ?? false));
/** `knock_out_user(-1, t)`: line to the room. */
export const knockDown = (h: CastHost, t: Player): void => void (t === h.player ? h.dropsToGround() : h.dropsToGroundOf?.(t));

/** `_DISPLAY_SPELL_SUCCESS(usrnum, -1, spell, caster, monster name, value)`: the caster block and the room line, once per cast (`told`). */
export function monsterDisplay(h: CastHost, told: Told, spell: SpellTemplate, m: MonsterInstance, value: number): void {
  for (const l of displayMonsterTargetLines(h.gameData, told, spell, h.playerName(), m.name, value, spellColour(spell, h.player))) {
    if (l.to === "caster") {
      h.send(l.text);
      if (l.prompt) h.prompt();
    } else h.sendToRoom(roomColour(spell) + l.text);
  }
}

/** The monster's magic resistance, at least 1: ability 0x24 plus the template's (`get_monster_ability_value(ABL_MAGICRESIST) + kmon->magicres`). */
const monsterMr = (h: CastHost, m: MonsterInstance, t: MonsterTemplate): number => Math.max(1, s16(getMonsterAbilityValue(0x24, m, t, abilityData(h)) + t.magicResist));

/**
 * A surviving monster may turn on the caster: a non-Angel (group 37) on `genrdn(1,100) < followpct` (its INSTANCE chance, +0x108; `strcpy(following, caster);
 * friendly = 0`), an Angel already following the caster just stops being friendly.
 */
export function monsterMayFollow(h: CastHost, m: MonsterInstance, t: MonsterTemplate): void {
  const p = h.player;
  if (t.group !== 37) {
    if (genrnd(h.rng, 1, 100) < (m.follow ?? 0)) {
      m.dirty = true;
      m.aggroTarget = p.id;
      m.lostTargetCounter = 0;
    }
  } else if (m.aggroTarget === p.id) m.lostTargetCounter = 0;
}

/** After a monster lost HP: `_CHECK_KILL_MONSTER` (a kill pays template experience x multiplier and ends autocombat against it), else it may follow. */
export function monsterKilledOrFollows(h: CastHost, m: MonsterInstance, t: MonsterTemplate): void {
  if (h.checkKillMonster ? h.checkKillMonster(m) : m.hp <= 0) {
    h.distributeExperience?.(m, killExp(t));
    h.killAutocombatAgainstMonster?.(m);
  } else monsterMayFollow(h, m, t);
}

/** The room's monsters in slot order that `_IS_VALID_MONSTER_TARGET` passes, with their templates (none for the party kinds). */
export function areaMonsters(h: CastHost, spell: SpellTemplate, sc: AreaScope): { m: MonsterInstance; t: MonsterTemplate }[] {
  if (!sc.monsters) return [];
  const out: { m: MonsterInstance; t: MonsterTemplate }[] = [];
  for (const m of h.roomMonsters?.() ?? []) {
    const t = h.gameData.monsters.get(m.templateId);
    if (t && isValidMonsterTarget(h, spell, m)) out.push({ m, t });
  }
  return out;
}

/**
 * Abilities 1 (line) and 17 of an INSTANT spell aimed at an area or a party (
 * cast_no_target; the area arm of the switch, v2.c 3cd5 onward). Returns the `dmg` the next ability / target inherits (the player branch of 17 never
 * clears it). `skipCaster`: ability 1's loop skips the caster unless the kind includes it (line, the party kinds).
 *
 * Players first, in usrnum order: those marked by `_COUNT_VALID_TARGETS` (+0x7ae & 0x10) that `_IS_VALID_TARGET` still passes. A hidden evil
 * target is skipped when the spell is evil and only hidden targets were evil and the caster has the evil warnings on. Each takes
 * `peramt * (100 - modifier) / 100` (longs), less its resistance (17): with Anti-Magic (51) `mr / 2` capped at 75, else `(mr - 50) / 2` capped at 50 (`mr`
 * is the unsigned +0xc2, so any mr but 50 gives a reduction, and mr under 50 wraps to the cap); no reduction = the full amount with Anti-Magic, else
 * amount * (50 - mr) / 100 more. Every product is 16-bit (`imul; cwd; idiv`). The display runs per target until a handler has told, the kill check
 * pays no experience (exp 0), and a blow that only drops HP to 0 or below knocks down (tested against `peramt`, not the damage).
 *
 * Then, for the area kinds, the room's monsters in slot order: the caster's spell-damage bonus (165) is added to `amount` (17; it CARRIES OVER from the last
 * player and compounds from monster to monster), the reduction is the monster's magic resistance (ability 0x24 + template MR, at least 1; Anti-Magic as above)
 * and one GENRDN(1,100) is drawn that never resists (its test is `> 999`). The monster loses the HP, the display runs for the first one only, a kill
 * pays template experience x multiplier and ends autocombat against it, and a survivor that is not an Angel (group 37) turns on the caster on a roll under
 * its INSTANCE follow chance (+0x108, a second draw); an Angel already following the caster stops being friendly.
 * Driven: scripts/dll-driver/gen-cast-area-attack.py -> castAreaAttack.drivenDiff.test.ts.
 */
export function areaMagicDamage(
  kind: 1 | 17,
  h: CastHost,
  told: Told,
  spell: SpellTemplate,
  sc: AreaScope,
  amount0: number,
  peramt: number,
  alreadyTold: boolean,
  stale: number,
  skipCaster: boolean,
): number {
  const p = h.player;
  let amount = amount0;
  let dmg = stale;
  const a165 = (): number => s16(h.abilityValue(165));
  for (const t of sc.everyone) {
    if ((skipCaster && t === p) || !areaPlayer(h, spell, sc, t)) continue;
    amount = s16(Math.trunc((peramt * (100 - spellRandomModifier(h, spell, t))) / 100)); // (long)peramt * (100 - (long)mod) / 100
    if (kind === 1) {
      dmg = amount; // line : `share`, nothing else
    } else {
      const mr = u16(t.spellAccuracy);
      const anti = targetHas(h, t, 51);
      if (anti) {
        dmg = mr >> 1;
        if (dmg > 75) dmg = 75;
      } else {
        if (u16(mr - 50) !== 0) dmg = u16(mr - 50) >> 1;
        if (dmg > 50) dmg = 50;
      }
      if (dmg === 0) dmg = anti ? amount : s16(s16(Math.trunc(s16(amount * s16(50 - mr)) / 100)) + amount);
      else dmg = s16(amount - Math.trunc(s16(amount * dmg) / 100));
    }
    t.hp = s16(t.hp - dmg);
    t.dirty = true;
    if (!alreadyTold) displayArea(h, told, spell, t, dmg);
    // check_kill_user pays nothing (exp 0): a kill is the target's own death pipeline
    if (killedUser(h, t)) continue;
    if (t.hp <= 0 && s16(t.hp + peramt) > 0) knockDown(h, t);
  }
  // the monsters (the area kinds)
  let toldMonster = alreadyTold;
  for (const { m, t } of areaMonsters(h, spell, sc)) {
    if (kind === 1) {
      dmg = peramt; // the monster loses the full share
    } else {
      amount = s16(amount + Math.trunc(s16(a165() * amount) / 100)); // get_user_ability_value(SPELLDAMAGE) * amount / 100 + amount
      const anti = monsterHasAbility(51, m, t, abilityData(h));
      const mres = monsterMr(h, m, t);
      dmg = 0;
      if (anti) {
        dmg = Math.trunc(mres / 2);
        if (dmg > 75) dmg = 75;
        else if (dmg < 0) dmg = 0;
      } else {
        if (mres - 50 > 0) dmg = Math.trunc((mres - 50) / 2);
        if (dmg > 50) dmg = 50;
      }
      if (dmg === 0) dmg = anti ? amount : s16(s16(Math.trunc(s16(amount * s16(50 - mres)) / 100)) + amount);
      else dmg = s16(amount - Math.trunc(s16(amount * dmg) / 100));
    }
    m.dirty = true;
    genrnd(h.rng, 1, 100); // resroll: `> 999` never holds, so the monster never resists
    if (!toldMonster) monsterDisplay(h, told, spell, m, dmg);
    toldMonster = true;
    m.hp = s16(m.hp - dmg);
    monsterKilledOrFollows(h, m, t);
  }
  return dmg;
}
