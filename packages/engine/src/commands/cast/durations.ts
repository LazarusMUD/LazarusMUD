/** The no-target cast's lasting spells: the duration adds on a player, a monster and a room, and another member's slot termination. Moved whole from commands/castNoTarget.ts (SYS-platform-beta/file-splits); that file's header holds the sources. */
import type { Player } from "../../types/player.js";
import type { SpellTemplate } from "../../types/templates.js";
import type { MonsterInstance } from "../../types/world.js";
import { getMonsterAbilityValue } from "../../combat/fighter.js";
import { writtenSlot } from "../../world/spellGave.js";
import { recalc, terminatePlayerSpell } from "../../world/timedEffects.js";
import { castSpellDuration } from "../spellMath.js";
import { liveUserAbilities } from "../../player/stats.js";
import { s16 } from "../../util/int16.js";
import type { CastHost, Told } from "./shared.js";
import { spellColour, roomColour, YELLOW, abilityData } from "./shared.js";
import { castFails, displaySpellSuccess, displayArea, displayMonsterTargetLines } from "./display.js";
import { isValidTarget, isValidMonsterTarget } from "./targets.js";

/**
 * `_ADD_CAST_SPELL_TO_USER(target, id, duration, value, spell, usrnum, caster, refresh)`: the
 * duration scaled by the caster's level (`castSpellDuration`, F-133, drawn before the slot search), then the same
 * spell: refreshed in place (refresh 1), or `castFails` and -2 (refresh 0, the stat handlers 44-49: no second
 * application while the first lasts). Else the first empty slot; all ten taken = `castFails` and -1. A hidden
 * target (+0x5ec) takes the spell with no display. Returns the slot index, or the negative failure.
 */
export function addCastSpellToUser(h: CastHost, told: Told, spell: SpellTemplate, value: number, t = h.player, refresh = true): number {
  const p = h.player;
  const duration = castSpellDuration(spell, { level: p.level, ability166: h.abilityValue(166) }, h.rng);
  let k = t.activeSpells.findIndex((s) => s?.spellId === spell.id);
  if (k >= 0 && !refresh) {
    castFails(h, told, spell);
    return -2;
  }
  if (k < 0) k = t.activeSpells.findIndex((s) => s == null);
  if (k < 0) {
    castFails(h, told, spell);
    return -1;
  }
  t.activeSpells[k] = writtenSlot(t.activeSpells[k], spell, { spellId: spell.id, power: value, duration });
  t.dirty = true;
  if (t.hidden) return k;
  if (t === p) displaySpellSuccess(h, told, spell, true, value);
  else displayArea(h, told, spell, t, value);
  return k;
}

/**
 * `_ADD_CAST_SPELL_TO_MONSTER(monster, id, duration, value, spell, usrnum, caster)`: five slots (id
 * +0x13c, power +0x146, duration +0x150), the same spell refreshed in place, else the first empty slot, the
 * dirty flag (+0x135); all five taken = `castFails`. The duration scales as the player's (`castSpellDuration`).
 * The display (`_DISPLAY_SPELL_SUCCESS(usrnum, -1, ..., monster name)`) has no target block: the caster block and the room
 * line (excluding the caster), each once per cast (`told`). Driven: enigma-1234-mon-*, f202-blight-monster-*.
 */
function addCastSpellToMonster(h: CastHost, told: Told, spell: SpellTemplate, m: MonsterInstance, value: number): void {
  const p = h.player;
  const duration = castSpellDuration(spell, { level: p.level, ability166: h.abilityValue(166) }, h.rng);
  let k = m.activeSpells.findIndex((s) => s?.spellId === spell.id);
  if (k < 0) k = m.activeSpells.findIndex((s) => !s || s.spellId === 0);
  if (k < 0) return castFails(h, told, spell);
  m.activeSpells[k] = { spellId: spell.id, power: value, duration };
  m.dirty = true;
  let first = true;
  for (const l of displayMonsterTargetLines(h.gameData, told, spell, h.playerName(), m.name, value, spellColour(spell, p))) {
    if (l.to === "caster") {
      h.send(l.text);
      if (l.prompt) h.prompt();
    } else {
      h.sendToRoom((first ? roomColour(spell) : "") + l.text);
      first = false;
    }
  }
}

/**
 * `_PERFORM_SPELL_TERMINATION_PLAYER(member, ...)` on another player's slot `k` (the group pre-pass of 122 / 153, and `terminate_user_poison_spell` of the area Cure Poison): its
 * wear-off line and prompt to that player (the bare yellow when the line is empty), then, when `recast` (chain 1), the spell cast AS that player
 * (`cast_no_target(spell, usernum, MODE_CHAIN)`, `h.recastAs`), then `calculate_secondary_stats(member)`. The pre-pass's removals name spells with no 151 recast (`castPorted`).
 */
export function terminateMemberSlot(h: CastHost, t: Player, k: number, recast = false): void {
  const s = t.activeSpells[k]!;
  t.activeSpells[k] = null;
  t.dirty = true;
  const out = terminatePlayerSpell(h.gameData, t, s, { recast, rng: h.rng });
  if (out.wearOff) {
    h.sendTo?.(t, out.wearOff);
    h.promptTo?.(t);
  } else h.bareColour?.(YELLOW, t);
  if (out.recastSpellId) h.recastAs?.(t, out.recastSpellId);
  if (recast) (h.recalcPlayer ?? ((x: Player) => recalc(h.gameData, x)))(t);
}

/**
 * `_ADD_DURATION_SPELL_TO_ROOM(spell, value, usrnum)` (add_duration_spell_to_room:1276): every in-game player
 * `_IS_VALID_TARGET` passes whose +0x7ae & 0x10 is set (usrnum order), `_ADD_CAST_SPELL_TO_USER(..., refresh 1)` with the power cut by the player's resistance to
 * the spell's element (`(int)((long)power * (100 - get_spell_random_modifier) / 100)`, nothing for a General spell or the Normal element); then, for types
 * 12 / 9 / 11 / 5 / 3, the room's valid monsters (slot order), `_ADD_CAST_SPELL_TO_MONSTER` with the power cut by the monster's defence ability of the element
 * (types 0-2 only; `(100 - ability) * power / 100` in 16-bit ints). Driven: gen-cast-area-lasting.py -> castAreaAttack.drivenDiff.test.ts (cal.json).
 */
export function addDurationSpellToRoom(h: CastHost, told: Told, spell: SpellTemplate, value: number, everyone: Player[]): void {
  const p = h.player;
  for (const t of everyone) {
    if (isValidTarget(h, p, t, spell) && t.castMark) {
      addCastSpellToUser(h, told, spell, s16(Math.trunc((value * (100 - spellRandomModifier(h, spell, t))) / 100)), t);
    }
  }
  if (![12, 9, 11, 5, 3].includes(spell.target)) return;
  const attack = spell.spellType >= 0 && spell.spellType <= 2;
  const defence = ({ 0: 3, 1: 5, 2: 0x41, 3: 0x42, 5: 0x93, 6: 0x15 } as Record<number, number>)[spell.typeOfAttack];
  for (const m of h.roomMonsters?.() ?? []) {
    if (!isValidMonsterTarget(h, spell, m)) continue;
    let amount = value;
    const t = h.gameData.monsters.get(m.templateId);
    if (attack && defence !== undefined && t) {
      amount = s16(Math.trunc(s16((100 - getMonsterAbilityValue(defence, m, t, abilityData(h))) * value) / 100));
    }
    addCastSpellToMonster(h, told, spell, m, amount);
  }
}

/**
 * `_GET_SPELL_RANDOM_MODIFIER(spell, player)` (get_spell_random_modifier): for spell types 0-2 the target's resistance ability for the
 * spell's element (+0xcc: 0 = 3, 1 = 5, 2 = 0x41, 3 = 0x42, 5 = 0x93, 6 = 0x15; 4 = Normal has none), else 0.
 */
export function spellRandomModifier(h: CastHost, spell: SpellTemplate, t: Player): number {
  if (spell.spellType < 0 || spell.spellType > 2) return 0;
  const id = ({ 0: 3, 1: 5, 2: 0x41, 3: 0x42, 5: 0x93, 6: 0x15 } as Record<number, number>)[spell.typeOfAttack];
  if (id === undefined) return 0;
  return s16(t === h.player ? h.abilityValue(id) : h.targetAbilityValue ? h.targetAbilityValue(t, id) : (liveUserAbilities(t, h.gameData).get(id) ?? 0));
}
