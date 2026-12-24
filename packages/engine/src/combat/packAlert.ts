import type { MonsterInstance } from "../types/world.js";
import type { CommandContext } from "../commands/dispatch.js";
import { dllLine } from "../originals/text.js";

/** Vanilla monster ability 146 (`mons guards`, ABL_GUARDED). */
export const PACK_ALERT_ABILITY = 146;

/**
 * F-120 melee producer from `attack_user_monster`.
 *
 * The struck template's ability rows are scanned in order and every ability-146 row OVERWRITES the one guard
 * number (`guardnum = abilvals[i]`, v2.c `local_34`), so only the LAST ability-146 row's known number names the
 * guard kind. With a guard kind, the struck monster and every other same-room instance of that kind follow the
 * attacker; the last such room slot takes the attack, and only the attacker is told the protect line
 * (`tell_user(unum)`). Live s213 (fixtures/live/s213, 2026-11-02): #444 dwarf (rows 424,417,396,418,426) with a
 * #424 and a #426 in the room armed the #426 and the dwarf only ('s Following field empty on the #424), and the bystander
 * saw no protect line. A dead monster leaves the room list in its killing swing (check_kill_monster,
 * ), so the DLL never meets an hp <= 0 occupant here; the engine's skip only guards that state
 * (no-finding: unreachable in the DLL, SYS-monster-movement/pack-alert-residuals).
 */
export function applyMeleePackAlert(ctx: CommandContext, struck: MonsterInstance): MonsterInstance | null {
  const template = ctx.gameData.monsters?.get(struck.templateId);
  let guardTemplateId = 0;
  for (const ability of template?.abilities ?? []) {
    if (ability.id === PACK_ALERT_ABILITY) guardTemplateId = ability.value;
  }
  if (guardTemplateId === 0) return null;

  // The struck monster receives the same target write (+0x1a) as its guards. Do not bypass F-102's
  // ordinary arm predicate for monsters without this ability.
  struck.aggroTarget = ctx.player.id;

  let redirect: MonsterInstance | null = null;
  for (const candidate of ctx.world.monstersInRoom(struck.room)) {
    // the struck monster itself is never its own guard (an ability-146 value naming its own template).
    if (candidate === struck || candidate.hp <= 0 || candidate.templateId !== guardTemplateId) continue;
    candidate.aggroTarget = ctx.player.id;
    candidate.lostTargetCounter = 0;
    redirect = candidate;
  }

  if (!redirect) return null;
  ctx.send(dllLine("1148:cd5", redirect.name, struck.name));
  return redirect;
}
