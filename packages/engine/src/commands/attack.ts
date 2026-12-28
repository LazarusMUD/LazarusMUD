import { updateEncumbrance } from "../player/encumbrance.js";
import { AttackType } from "../types/common.js";
import type { CommandHandler } from "./dispatch.js";
import { userHasAbility } from "./specialAttack.js";
import { addEvilPoints } from "../combat/evilPoints.js";
import { protectedOutsideTournament } from "../world/roomAttributes.js";
import { applyMeleePackAlert } from "../combat/packAlert.js";
import { findActionTarget } from "./actionTarget.js";
import { ambiguityLines } from "./items.js";
import type { Player } from "../types/player.js";
import { pvpGateAllows } from "./castUserTargetHooks.js";
import { addEvilPointsToPlayer } from "../combat/evilPoints.js";
import { pvpEngage } from "../combat/pvpRound.js";
import { pvpEnvFor } from "./pvpMelee.js";
import { markEngaged } from "../combat/offGuard.js";
import { seesHidden } from "../player/seeHidden.js";
import { updateDynamicStats } from "../player/stats.js";
import { effectiveLvlDiff } from "../data/sysopOptions.js";
import { arenaSafeIn } from "../world/hangup.js";
import { refuseMagicalTarget, refuseRequiredWeapon } from "./specialAttack.js";
import { givenName } from "../player/names.js";
import { drawEngageLock } from "../combat/targetSelect.js";
import { defaultRng } from "../util/rng.js";
import { dropResidue } from "./colors.js";
import { breakAutocombat, insideAutocombat, NO_TARGET_RECORD } from "../player/autocombat.js";
import { roomKey } from "../types/templates.js";
import { dllLine } from "../originals/text.js";

const MARTIAL_ARTS_ABILITY = 0x1d; // 29 — `_CMD_ATTACK` gates the martial branch on it

// Capture: `a` toggles combat on/off. No "Attack what?" or line messages.
// capture-23 lines 1456-1479: `a` → *Combat Off* → *Combat Engaged*
// With args: targets specific monster by name
// Without args: auto-targets first monster in room
export const attackCommand: CommandHandler = {
  name: "attack",
  // F-107: `kill` and `k` were invented. `KIL`..`KILLBLOW` parse to 0x3d
  // `_CMD_KILLBLOW`, a STUB that returns 0, and `k` is not a spelling at all —
  // the oracle answers `You say "kill"` / `You say "k"` for both.
  priority: 10,
  execute(ctx) {
    if (tooAfraid(ctx)) return;
    if (!ctx.args) return bareAttack(ctx);

    // F-019 (oracle hverbone, Newhaven Arena with a filthbug present): `a <absent target>` falls to speech (`You say "a zzz"`) —
    // room-independent, NOT the invented line. A present target engages. In combat the
    // lookup still comes first: `attack zzz` is speech and the fight goes on, no *Combat Off* (live 2026-10-22, trigger-routing
    // residuals capture).
    const found = anyAttackLookup(ctx);
    if (found.kind === "none") return { fallthrough: true } as const;
    if (found.kind === "done") return;
    if (found.kind === "player") return attackPlayer(ctx, found.player, verbAttackType(ctx));
    const target = found.monster;

    // F-101 / cmd_attack: type 5 by default, but an UNARMED player who has ability 0x1d (29, martial arts)
    // attacks with a martial type instead: 1 (punch) in the open, 4 (backstab) while hidden or sneaking. Wielding a weapon
    // short-circuits the whole branch, so an armed player is always 5 regardless of stealth. The punch itself comes from
    // `effectiveAttackType`'s unarmed+martial-class default; the stealth promotion depends on state at command time.
    const type = verbAttackType(ctx);
    if (breakForEngage(ctx, target, type)) return;
    ctx.player.attackType = type;
    engageMonster(ctx, target); // F-161's HitMagic gate runs inside, after the pack alert
  },
};

type Ctx = Parameters<CommandHandler["execute"]>[0];

/**
 * A bare ATTACK, `_CMD_ANY_ATTACK` MARGC < 2: the moved bit, resting and meditating end, hide and sneak
 * too unless the verb's attack type is 4; *Combat Off* only inside autocombat (`_DISPLAY_AUTOCOMBAT_BROKEN(usr, 0)`), then
 * `_KILL_AUTOCOMBAT(usr, 1)` (energy clamped to its max) and `_RESTART_AUTOCOMBAT(usr, 0)` over
 * the player's autocombat record: no record, nothing; a type-4 record with a two-handed weapon (type 1 / 3) prints
 * and becomes 5, and the restart swings 5 unless hidden and not sneaking; the record's monster in this room
 * `_ATTACK_USER_MONSTER(usr, it, 0)` (the engage, *Combat Engaged*, or a refusal); elsewhere or killed line
 * . Live (harness/bareAttack.oracle.test.ts): never engaged -> nothing; after BREAK -> *Combat Engaged*
 * in combat -> *Combat Off* then *Combat Engaged*; after moving away or a kill ->. F-162. The bare PUNCH / KICK
 * JUMPKICK / SMASH / BACKSTAB verbs take this path with their own attack type (`cmd_any_attack` MARGC < 2, live
 * s121-live/group1.json, harness/bareVerbs.oracle.test.ts).
 */
export function bareAttack(ctx: Ctx, verbType: AttackType = verbAttackType(ctx)): void {
  const p = ctx.player;
  p.movedSinceTick = false;
  p.resting = false;
  p.meditating = false;
  if (verbType !== AttackType.Backstab) {
    p.hidden = false;
    p.sneaking = false;
  }
  breakAutocombat(p, ctx.send, ctx.sendPrompt);
  restartAutocombat(ctx);
}

/**
 * `_RESTART_AUTOCOMBAT(usr, 0)` over the player's autocombat record, after the caller's `_KILL_AUTOCOMBAT`. Bare
 * ATTACK and the bare martial / SMASH / BACKSTAB verbs reach it through `bareAttack`; bare BASH calls it straight.
 */
export function restartAutocombat(ctx: Ctx): void {
  const p = ctx.player;
  // `_RESTART_AUTOCOMBAT(usr, 0)` restarts only a melee record (+6 == 0): a spell record is bare CAST's (commands/cast.ts)
  const rec = p.combatRecord;
  if (!rec || rec.spell !== undefined) return;
  let type = rec.type;
  if (type === AttackType.Backstab) {
    const w = p.weapon ? ctx.gameData.items.get(p.weapon.templateId) : undefined;
    if (w && (w.weaponType === 1 || w.weaponType === 3)) {
      ctx.send(dllLine("1188:4a9"));
      rec.type = type = AttackType.Normal;
    }
    if (!p.hidden || p.sneaking) type = AttackType.Normal;
  }
  // A killed monster's record no longer matches this room either (live 2026-10-19: a cow killed in 1236, then `a` -> 503). The
  // DLL reuses monster slots, so a new monster in the dead one's slot and room would be engaged: the engine's ids are never
  // reused (no-finding: slot reuse is the host's allocation, not a game rule the engine can observe).
  const monster = ctx.world.getMonster(rec.monster);
  if (!monster || roomKey(monster.room) !== roomKey(p.room)) { // no HP test: a monster a shield left at 0 stays in its slot (shield-kill-monster-swing)
    ctx.send(dllLine("1188:503"));
    return;
  }
  if (refuseEngage(ctx, monster, { restart: true })) return;
  p.attackType = type;
  engageMonster(ctx, monster);
}
type Target = import("../types/world.js").MonsterInstance;

/** cmd_attack's atkmove: 4 when unarmed with ability 29 and hidden or sneaking, else 5 (the punch is the fighter's default). */
function verbAttackType(ctx: Ctx): AttackType {
  const p = ctx.player;
  const unarmedMartial = !p.weapon && userHasAbility(ctx, MARTIAL_ARTS_ABILITY);
  return unarmedMartial && (p.hidden || p.sneaking) ? AttackType.Backstab : AttackType.Normal;
}

/**
 * cmd_any_attack's first test, after its `update_dynamic_stats`, after the verb's own ability gate and before any target lookup: a player under
 * the Flee ability (+0x7ae & 0x80) loses the just-arrived bit, resting and meditating, and is told so. True = refused.
 */
export function tooAfraid(ctx: Ctx): boolean {
  const p = ctx.player;
  updateDynamicStats(p, ctx.gameData); // just before: a held grant lands (SYS-rest-meditate/derived-refresh-window)
  if (!p.afraid) return false;
  p.movedSinceTick = false;
  p.resting = false;
  p.meditating = false;
  ctx.send(dllLine("11b8:34"));
  return true;
}

/**
 * `_CMD_ANY_ATTACK`'s monster branch once the target is found: the protected-room refusal comes first (no
 * *Combat Off*, the fight goes on), then *Combat Off* inside autocombat (`_DISPLAY_AUTOCOMBAT_BROKEN(usr, 0)`) and
 * `_KILL_AUTOCOMBAT(usr, 1)`, then `_ATTACK_USER_MONSTER`'s own refusals. Every attack verb with an argument comes here; an
 * unfound target returned 0 before any of it (live 2026-10-22: `attack zzz` in combat is speech and the swings continue).
 * True = refused.
 */
export function breakForEngage(ctx: Ctx, target: Target, attackType: AttackType): boolean {
  // cmd_any_attack: before the room test, the just-arrived bit, resting and meditating end, and every move
  // but a backstab (atkmove 4) brings a hidden or sneaking player into the open
  const p = ctx.player;
  p.movedSinceTick = false;
  p.resting = false;
  p.meditating = false;
  if (attackType !== AttackType.Backstab) {
    p.hidden = false;
    p.sneaking = false;
  }
  const attackerRoom = ctx.world.getRoom(ctx.player.room);
  if (attackerRoom && protectedOutsideTournament(attackerRoom)) return refuseEngage(ctx, target);
  breakAutocombat(ctx.player, ctx.send, ctx.sendPrompt);
  return refuseEngage(ctx, target);
}

/**
 * The refusals every attack verb shares once its target is found (`_CMD_ANY_ATTACK` monster branch, then
 * `_ATTACK_USER_MONSTER`): the protected room, then the evil-points gate. True when the attack is refused.
 */
export function refuseEngage(ctx: Ctx, target: Target, opts: { restart?: boolean } = {}): boolean {
  // F-122 (leg C) / `_CMD_ANY_ATTACK` (monster-target
  // branch `local_e==2`): when the attacking player's CURRENT room is Protected (room
  // data offset 0x55b, bit 0x1), the attack verb refuses BEFORE `_ATTACK_USER_MONSTER`
  // is ever entered — no combat state, no *Combat Engaged*, no RNG, no evil-points. Every
  // attack verb (attack, bash, smash, backstab, punch, kick, jumpkick) reaches this branch.
  // It prints the hardcoded refusal string
  // (dll-strings, plain literal, NO ANSI codes) unless the room carries a custom
  // reason text block (`_DISPLAY_PROTECTED_REASON`, room offset 0x5e9/0x5eb) — that per-room
  // override is unmodeled (F-127; like F-042 it needs the external description-file subsystem).
  // Non-sysop live-confirmed 2026-08-29 (hwarorc @ room 205, fixture f122/f122-legsBC-nonsysop.json);
  // the sysop bypass is not player-reachable (no-finding, reset to 0 each login).
  // `_RESTART_AUTOCOMBAT` calls `_ATTACK_USER_MONSTER` directly, past `_CMD_ANY_ATTACK`'s text, but that function tests the
  // room itself (tournament == 2 and sysop exempt: SYS-death-respawn/tournament-mode): a restart
  // there does nothing at all. Driven: attack_user_monster.json prot-* rows.
  const attackerRoom = ctx.world.getRoom(ctx.player.room);
  if (attackerRoom && protectedOutsideTournament(attackerRoom)) {
    if (!opts.restart) ctx.send(dllLine("1170:3fa"));
    return true;
  }
  // past the room test the target's +0x120 |= 2 (held wander leg, world/wander.ts), before the evil gate, so a
  // refused attack sets it too. The round sets it again (combat/autocombat.ts). Driven: attack_user_monster.json eng-* rows.
  target.flags120 = (target.flags120 ?? 0) | 2;
  // before the evil gate: poison and regeneration, unless it had them in this SLOW pass. Driven: su-*.
  ctx.world.monsterSlowPass.update(target);

  // F-100 / `_ATTACK_USER_MONSTER` (1090, DLL): attacking a GOOD (alignment 0) or
  // NEUTRAL (4) monster awards evil points unless the monster's lock (+0x1a, `SAMEAS` with the
  // player's name: `aggroTarget`) is this player, or the monster swung at this player in the latest
  // ENERGY tick (+0x126, `swungAt`). `_ADD_EVIL_POINTS` Branch A refuses the action outright when
  // warnings are on / the player is already too evil — a refusal ABORTS the attack (no
  // *Combat Engaged*, no combat state, no lock).
  const align = ctx.gameData.monsters?.get(target.templateId)?.alignment;
  if ((align === 0 || align === 4) && target.aggroTarget !== ctx.player.id && target.swungAt !== ctx.player.id) {
    const refusal = addEvilPoints(ctx.player, 10, {
      gameData: ctx.gameData,
      send: ctx.send,
    });
    if (refusal) {
      ctx.send(refusal);
      return true;
    }
  }
  return false;
}

/**
 * `_ATTACK_USER_MONSTER`'s engage, shared by every attack verb: autocombat on, the pack alert
 * (27191/27210), *Combat Engaged* and the room line, then the engage draw 3F17 (27299-27311). On a pass the
 * attacker's name goes into the lock +0x1a (`aggroTarget`); a fail leaves it as it was. The draw is the command's,
 * so a second `attack` before the first round finds the lock already set (SYS-monster-ai/lock-lifecycle-residuals).
 * The HitMagic gate (F-161) runs AFTER the pack alert, on the redirected monster (: ability 0x1c is read from
 * the re-read monster's template), so a refusal follows the protect line and engages nothing
 * (SYS-melee-combat/pack-redirect-hitmagic). `attackType` is the verb's, set on the player once the gate passes.
 */
export function engageMonster(ctx: Ctx, target: Target, attackType: AttackType = ctx.player.attackType ?? AttackType.Normal): void {
  // re-reads the monster from param_2, which the pack alert rewrote: the gate, the room line, the energy and the lock
  // draw below are the guard's on a redirect (driven: attack_user_monster.json eng-*-guard)
  // the required-weapon gate (ability 158) reads the struck monster first, before any redirect
  if (refuseRequiredWeapon(ctx, target)) return;
  const engaged = applyMeleePackAlert(ctx, target) ?? target;
  if (refuseMagicalTarget(ctx, ctx.gameData.monsters?.get(engaged.templateId), attackType)) return;
  ctx.player.attackType = attackType;
  ctx.player.combatTarget = engaged.instanceId;
  ctx.player.autocombatPlayer = null; // record +0 = -1
  ctx.player.engageSeq = ++ctx.world.engageCounter; // `_ENGAGE_AUTOCOMBAT`: to the back of the ring
  // `_ENGAGE_AUTOCOMBAT(usr, -1, monster, 0, 0)` writes the record with the (pack-redirected) monster and the attack type
  ctx.player.combatRecord = { monster: engaged.instanceId, type: ctx.player.attackType ?? AttackType.Normal };

  ctx.send(`\x1b[0;33m${dllLine("1148:914")}`);
  announceAttack(ctx, engaged.name);
  // (attack_user_monster): the player's energy empties, and a monster at full energy (+0x16 == +0x112) drops
  // to 0 too, so the first round is the next ENERGY pass, both sides refilled (live: fixtures/combat/engage-first-round.json)
  ctx.player.energy = 0;
  if (engaged.energy === engaged.maxEnergy) {
    engaged.energy = 0;
    engaged.dirty = true; // +0x135
  }
  const template = ctx.gameData.monsters?.get(engaged.templateId);
  if (template) drawEngageLock(template, engaged, ctx.player, ctx.rng ?? defaultRng);
}

/**
 * `_ATTACK_USER_MONSTER`'s engage: every attack type but the sneak (4) tells the room
 * (yellow), the attacker excluded. Live aplus3.json (2026-10-14).
 */
export function announceAttack(ctx: Ctx, monsterName: string): void {
  if (ctx.player.attackType === AttackType.Backstab) return;
  ctx.sendToRoom(`\x1b[0;33m${dllLine("1148:d4c", givenName(ctx.player), monsterName)}`, true, 0, false, undefined, undefined, [ctx.player.id]); // party-sneak-member-seen-acting
}

/** `cmd_any_attack`'s lookup mask: SRCH_CHARMLAST | SRCH_NOTSELF | SRCH_USERS | SRCH_MONSTERS. */
const ANY_ATTACK_MASK = 0x800 | 0x80 | 0x02 | 0x01;

export type AnyAttackFind =
  | { kind: "monster"; monster: Target }
  | { kind: "player"; player: Player }
  | { kind: "done" } // the which-one list was shown
  | { kind: "none" }; // returns 0: speech

/**
 * `cmd_any_attack`'s target lookup, shared by every attack verb with an argument: `find_action_target` over
 * the room's monsters (an enslaved one last) and the other players. An ambiguous name prints the which-one list
 * (`terminate_multiple_matches(0)`); otherwise `terminate_multiple_matches(1)` CLRPRFs (prf-residue census).
 */
export function anyAttackLookup(ctx: Ctx): AnyAttackFind {
  updateEncumbrance(ctx.player, ctx.gameData); // only brings encumpct up to date before the lookup
  const r = findActionTarget(ctx, ctx.args, ANY_ATTACK_MASK);
  if (r.code & 0x20) {
    ctx.send(ambiguityLines(r.options).join("\n"));
    return { kind: "done" };
  }
  dropResidue(ctx);
  if (r.code === 2 && r.monster) return { kind: "monster", monster: r.monster };
  if (r.code === 1 && r.player) return { kind: "player", player: r.player };
  return { kind: "none" };
}

/**
 * `cmd_any_attack`'s player branch, then `attack_user_user`'s direct attack (
 * combat/pvpRound.ts `pvpEngage`): the refusals, the evil points, *Combat Engaged* and the engage. The self test is
 * unreachable here: SRCH_NOTSELF never returns the attacker. No sysop debug in the engine (no-finding: D-016, admin panel).
 */
export function attackPlayer(ctx: Ctx, victim: Player, attackType: AttackType): void | { fallthrough: true } {
  const p = ctx.player;
  const room = ctx.world.getRoom(p.room);
  if (!room) return;
  p.movedSinceTick = false;
  p.resting = false;
  p.meditating = false;
  if (attackType !== AttackType.Backstab) {
    p.hidden = false;
    p.sneaking = false;
  }
  // outside tournament play. The room's own protmsg is unmodelled (F-127; no shipped room has one).
  if (protectedOutsideTournament(room)) return void ctx.send(dllLine("1170:3fa"));
  breakAutocombat(p, ctx.send, ctx.sendPrompt);
  // a hidden target only for one who sees it (find_action_target has already left such a target out)
  if (victim.hidden && !seesHidden(p, ctx.gameData)) return { fallthrough: true };
  victim.resting = false;
  victim.meditating = false;
  // attack_user_user: its own hidden test cannot fire after the lookup's; ST2_ATTACKED, rest/meditate off
  markEngaged(p);
  p.resting = false;
  p.meditating = false;
  // attack_user_user's direct-attack path (combat/pvpRound.ts `pvpEngage`): its own hidden and protected-room tests cannot fire
  // after cmd_any_attack's, and the victim is in the room (the lookup)
  const out = pvpEngage(p, victim, {
    sameRoom: true,
    protectedRoom: false,
    hiddenUnseen: false,
    arenaExempt: room.template.roomType === COLLISEUM && arenaSafeIn(ctx.world),
    levelRangeOk: pvpGateAllows({
      range: effectiveLvlDiff(),
      casterLevel: p.level,
      targetLevel: victim.level,
      targetEvil: victim.evilPoints,
      alreadyEvil: ctx.world.evilTimers.already(victim.id, p.id) !== 0,
    }),
    // add_evil_points(usrnum, target, 10, 11, KIND_ATTACK): a refusal ends the attack
    addEvil: () => {
      const refusal = addEvilPointsToPlayer(p, victim, 10, 11, 0, { gameData: ctx.gameData, send: ctx.send, timers: ctx.world.evilTimers });
      if (refusal) ctx.send(refusal);
      return refusal;
    },
    announce: true,
    victimFightsAttacker: victim.autocombatPlayer === p.id && insideAutocombat(victim),
  }, pvpEnvFor(ctx, victim, attackType));
  if (!out.engaged) return;
  // engage_autocombat(usrnum, target, -1, 0, 0): a melee record at the player, with the attack type in progress
  const type = out.backstabToNormal ? AttackType.Normal : attackType;
  p.attackType = type;
  p.combatTarget = NO_TARGET_RECORD;
  p.autocombatMonster = null;
  p.autocombatPlayer = victim.id;
  p.combatRecord = { monster: NO_TARGET_RECORD, type, player: victim.id };
  p.engageSeq = ++ctx.world.engageCounter;
}

/** Room type 5, the Colliseum (`ROOM_COLLISEUM`). */
const COLLISEUM = 5;
