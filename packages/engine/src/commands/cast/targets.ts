/** The no-target cast's target tests: `_IS_VALID_TARGET`, `_IS_VALID_MONSTER_TARGET` and the evil warnings. Moved whole from commands/castNoTarget.ts (SYS-platform-beta/file-splits); that file's header holds the sources. */
import { effectiveLvlDiff } from "../../data/sysopOptions.js";
import type { Player } from "../../types/player.js";
import type { SpellTemplate } from "../../types/templates.js";
import type { MonsterInstance } from "../../types/world.js";
import { getMonsterAbilityValue } from "../../combat/fighter.js";
import { roomKey } from "../../types/templates.js";
import { addEvilPoints, addEvilPointsToPlayer } from "../../combat/evilPoints.js";
import { EvilTimers } from "../../combat/evilTimers.js";
import { ARENA_FLAG } from "../../world/hangup.js";
import { itemSpellImmune, pvpGateAllows } from "../castUserTargetHooks.js";
import { hasAbility as hasAccumulated } from "../../player/abilities.js";
import { liveUserAbilities } from "../../player/stats.js";
import { isEnslaved } from "../../combat/targetSelect.js";
import type { CastHost } from "./shared.js";
import { lead } from "./shared.js";

/**
 * `_IS_VALID_TARGET`: the caster's room and map, then, for a spell of type 0-2 or one carrying
 * ability 52, the PvP gate: refused, a target type 0-2 spell on oneself is valid at once, and anything else
 * is invalid outside the arena (room type 5 while is set; the per-user sysop debug byte is 0
 * no-finding, as quests/host.ts `sysopFlag`). Then the target type: 13 / 10 = the caster, its leader, its followers, and its group
 * slots (+0x69f); 12 / 9 = everyone else (the same tests negated); 3 anyone but the caster; 5, 6 and 11 anyone. Types 1/2 = the caster
 * alone. Driven: f202-blight-* (13, 12), SYS-quests/script-cast-area-instants (the rest).
 */
export function isValidTarget(h: CastHost, c: Player, t: Player, spell: SpellTemplate): boolean {
  if (roomKey(c.room) !== roomKey(t.room)) return false;
  const type = spell.target;
  if (spell.spellType !== 3 || spell.abilities.some((a) => a.id === 52)) {
    if (!pvpAllows(h, t)) {
      if (type >= 0 && type <= 2 && t === c) return true;
      if (!(h.roomType?.() === 5 && (h.arenaSafe?.() ?? ARENA_FLAG))) return false;
    }
  }
  const group = t === c || lead(c) === t.id || lead(t) === c.id || c.partyMembers.includes(t.id);
  // is_valid_target's kind switch: Single / Self / Self-or-Single the caster alone; line (3) anyone but the caster; Divided
  // Area Incl. You (5), Full Area (11) and Any (6) "take any player"; the attack areas (9, 12) anyone outside the group; the party kinds (10, 13) the group.
  switch (type) {
    case 10:
    case 13:
      return group;
    case 9:
    case 12:
      return !group;
    case 3:
      return t !== c;
    case 5:
    case 6:
    case 11:
      return true;
    default:
      return t === c;
  }
}

function pvpAllows(h: CastHost, t: Player): boolean {
  if (h.pvpAllows) return h.pvpAllows(t);
  const p = h.player;
  return pvpGateAllows({
    range: effectiveLvlDiff(),
    casterLevel: p.level,
    targetLevel: t.level,
    targetEvil: t.evilPoints,
    alreadyEvil: (h.evilTimers?.already(t.id, p.id) ?? 0) !== 0,
  });
}
/** The LVLDIFF option's default (quests/host.ts). */

export function itemImmune(h: CastHost, t: Player, spellId: number): boolean {
  const gd = h.gameData;
  if (t === h.player) return itemSpellImmune(h.wornItemIds().map((id) => (id ? (gd.items.get(id) ?? null) : null)), spellId);
  if (h.itemImmune) return h.itemImmune(t, spellId);
  return itemSpellImmune(t.equipment.map((it) => (it ? (gd.items.get(it.templateId) ?? null) : null)), spellId);
}

export function targetHas(h: CastHost, t: Player, id: number): boolean {
  if (t === h.player) return h.hasAbility(id);
  if (h.targetHasAbility) return h.targetHasAbility(t, id);
  return hasAccumulated(liveUserAbilities(t, h.gameData), id);
}

/**
 * `_IS_VALID_MONSTER_TARGET`. first: a monster with ability 158 takes only a
 * spell of the same 158 value. Then the target type: 0 / 1 / 2 / 7 never take a monster, and the other types not
 * below always do. Types 9 / 12: a monster tracking the caster (+0x1a = the caster's name: the engine's `aggroTarget`)
 * is valid at once, unless it is enslaved (+0x120 bit 0) or carries the +0x114 aggro flag (`lostTargetCounter`), which
 * refuse it at once; otherwise groups 5 and 0x25 refuse a caster under 40 evil, and alignment (+0x106) 4 refuses.
 * Types 10 / 13: only an enslaved monster tracking the caster (its pet). Driven: enigma-1234-mon-* (types 10 / 13 have
 * no monster caller in `_CAST_NO_TARGET`).
 */
export function isValidMonsterTarget(h: CastHost, spell: SpellTemplate, m: MonsterInstance): boolean {
  const gd = h.gameData;
  const t = gd.monsters.get(m.templateId);
  if (!t) return false;
  const own = getMonsterAbilityValue(158, m, t, { spells: gd.spells, items: gd.items });
  if (own !== 0 && (spell.abilities.find((a) => a.id === 158)?.value ?? 0) !== own) return false;
  const tracking = m.aggroTarget === h.player.id;
  switch (spell.target) {
    case 0:
    case 1:
    case 2:
    case 7:
      return false;
    case 9:
    case 12:
      if (tracking) return !isEnslaved(m) && (m.lostTargetCounter ?? 0) === 0;
      if ((t.group === 5 || t.group === 0x25) && h.player.evilPoints < 40) return false;
      return t.alignment !== 4;
    case 10:
    case 13:
      return isEnslaved(m) && tracking;
    default:
      return true;
  }
}

/** `_IS_VALID_TARGET`'s out flag (:0db4): the target is under 40 evil and `_SHOULD_GIVE_EVIL` allows it. */
export function evilTarget(timers: EvilTimers, c: Player, t: Player): boolean {
  return t.evilPoints < 40 && timers.shouldGive(c.id, t.id) !== 0;
}

/** `_IS_VALID_MONSTER_TARGET`'s out flag: a good or neutral monster (+0x106 0 or 4) not tracking the caster. */
export function evilMonster(h: CastHost, m: MonsterInstance): boolean {
  const t = h.gameData.monsters.get(m.templateId);
  return !!t && (t.alignment === 0 || t.alignment === 4) && m.aggroTarget !== h.player.id;
}

/**
 * `_ADD_EVIL_WARNINGS_TO_ROOM(spell, usrnum, give)`. True = refused (the cast ends).
 * `give` set: Branch A's +10 first (`_ADD_EVIL_POINTS(usrnum, -1, 10)`; its refusal is the answer). Then every
 * valid, counted player target (+0x7ae & 0x10) gets a 0-point Branch B call, which prints the dark cloud again and
 * sets the pair's timer (the first evil one also takes the +10 when `give` was clear). Target types 12, 9, 11, 5
 * and 3 then look at the room's monsters: the first evil one decides, when `give` was clear.
 */
export function evilWarningsToRoom(h: CastHost, timers: EvilTimers, spell: SpellTemplate, give: boolean): boolean {
  const p = h.player;
  const deps = { gameData: h.gameData, send: h.send, timers };
  const branchA = (): boolean => {
    const refusal = addEvilPoints(p, 10, deps);
    if (refusal) h.send(refusal);
    return refusal !== null;
  };
  if (give && branchA()) return true;
  const everyone = h.players?.() ?? [p];
  for (const t of everyone) {
    if (!isValidTarget(h, p, t, spell) || !t.castMark) continue;
    if (!give && evilTarget(timers, p, t)) {
      if (branchA()) return true;
      give = true;
    }
    addEvilPointsToPlayer(p, t, 0, 0xb, 0, deps);
  }
  if ([12, 9, 11, 5, 3].includes(spell.target)) {
    for (const m of h.roomMonsters?.() ?? []) {
      if (isValidMonsterTarget(h, spell, m) && evilMonster(h, m) && !give) return branchA();
    }
  }
  return false;
}
