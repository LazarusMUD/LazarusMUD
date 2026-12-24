import type { CommandContext } from "./dispatch.js";
import type { FighterStruct, Player } from "../types/player.js";
import type { GameData, ItemTemplate } from "../types/templates.js";
import type { WorldState } from "../world/state.js";
import { AttackType } from "../types/common.js";
import { buildPlayerFighter, NO_ALIGNMENT_CLASS, playerAlignmentClass } from "../combat/fighter.js";
import { heldDynamicMap, userAbilityMap } from "../player/stats.js";
import { getLightLevel } from "./light.js";
import { playerSwingVerbs } from "../combat/narration.js";
import { pvpRound, TRN_ALWAYS, type PvpEnv, type PvpMessage } from "../combat/pvpRound.js";
import { killAutocombat, NO_TARGET_RECORD } from "../player/autocombat.js";
import { protectedOutsideTournament } from "../world/roomAttributes.js";
import { updateEncumbrance } from "../player/encumbrance.js";
import { defaultRng, type Rng } from "../combat/resolve.js";
import { checkConfusion } from "../player/confusion.js";
import { autoUsePlayerTarget } from "./consume.js";
import { givenName } from "../player/names.js";
import { dll, dllLine } from "../originals/text.js";
import { ABL_AUTOUSE, ABL_STEALHP } from "@lazarus/game-model";

/**
 * The live side of `attack_user_user` (combat/pvpRound.ts): the fighter builds, the verbs and the delivery of its messages
 * through the attacker's and the victim's command contexts. SYS-pvp/combat.
 */

/** move_player_to_fighter for one side of a PvP blow: `atkMove` the current move, `atkType` the round's (a backstab's first blow). */
export function buildPvpFighter(p: Player, gd: GameData, world: WorldState, atkType: AttackType, atkMove: AttackType, opponentAlignClass: number): FighterStruct {
  const cls = gd.classes.get(p.classId);
  const race = gd.races.get(p.raceId);
  const weapon = p.weapon ? (gd.items.get(p.weapon.templateId) ?? null) : null;
  const room = world.getRoom(p.room);
  return buildPlayerFighter(p, weapon, cls?.combatMultiplier ?? 1, cls ?? null,
    race && cls ? userAbilityMap(p, race, cls, gd, true) : undefined, {
      slotValues: heldDynamicMap(p, gd),
      flag6e3: p.offGuard === true,
      lightLevel: room ? getLightLevel(p, room.template, world, gd) : undefined,
      attackType: atkMove,
      initiatingType: atkType,
      opponentAlignClass,
      items: gd.items,
      partyRank: p.partyRank,
    });
}

/** The weapon text `move_player_to_fighter` loads: the martial moves' own, the weapon's name, else fists. */
function weaponText(gd: GameData, p: Player, mv: AttackType): string {
  if (mv === AttackType.Punch) return dll("1148:69e");
  if (mv === AttackType.Kick) return dll("1148:6ba");
  if (mv === AttackType.Jumpkick) return dll("1148:6d4");
  const w = p.weapon ? gd.items.get(p.weapon.templateId) : undefined;
  return w?.name ?? "fists";
}

/** Deliver one `attack_user_user` message: to a session (with its prompt), or to the room minus the excluded. */
export function deliverPvp(ctx: CommandContext, victim: Player, m: PvpMessage): void {
  const text = m.lines.join("\r\n");
  const vctx = ctx.contextFor?.(victim.id);
  if (m.to === "A") {
    ctx.send(text);
    if (m.prompt) ctx.sendPrompt?.();
  } else if (m.to === "V") {
    ctx.heardActing?.(victim.id, [ctx.player.id]); // party-sneak-member-seen-acting
    if (m.interrupt && ctx.interruptPlayer) ctx.interruptPlayer(victim.id, text, m.attack);
    else if (vctx) {
      vctx.send(text, undefined, m.attack);
      if (m.prompt) vctx.sendPrompt?.();
    }
  } else if (m.exclude === "victim") {
    vctx?.sendToRoom(text, true, m.level ?? 0);
  } else if (m.exclude === "attacker") {
    ctx.sendToRoom(text, true, m.level ?? 0);
  } else if (m.exclude === "both") {
    ctx.sendToRoom(text, true, m.level ?? 0, false, victim.id);
  } else {
    ctx.sendToRoom(text, false, m.level ?? 0);
  }
}

/**
 * The victim's `_CHECK_KILL_USER`; a death it causes is recorded as the attacker's name, the one the fight's lines showed him
 * (SYS-platform-beta/death-history). Cleared when he survives.
 */
function checkVictimKill(ctx: CommandContext, victim: Player): boolean {
  victim.pendingDeathCause = givenName(ctx.player);
  const killed = ctx.contextFor?.(victim.id)?.checkKillUser?.() ?? false;
  victim.pendingDeathCause = undefined;
  return killed;
}

export function pvpEnvFor(ctx: CommandContext, victim: Player, atkType: AttackType): PvpEnv & { requeued: boolean } {
  const gd = ctx.gameData;
  const env = {
    requeued: false,
    gd,
    rng: ctx.rng ?? defaultRng,
    atkType,
    atkMove: atkType,
    fighters: (a: Player, v: Player, mv: AttackType) => ({
      attacker: buildPvpFighter(a, gd, ctx.world, atkType, mv, NO_ALIGNMENT_CLASS),
      defender: buildPvpFighter(v, gd, ctx.world, atkType, mv, playerAlignmentClass(a.evilPoints)),
    }),
    verbs: (a: Player, mv: AttackType) => {
      const weapon = a.weapon ? gd.items.get(a.weapon.templateId) : undefined;
      return { ...playerSwingVerbs(gd, ctx.rng ?? defaultRng, mv, weapon), weapon: weaponText(gd, a, mv) };
    },
    emit: (m: PvpMessage) => deliverPvp(ctx, victim, m),
    checkKill: (p: Player, who: "attacker" | "victim") =>
      who === "attacker" ? (ctx.checkKillUser?.() ?? false) : checkVictimKill(ctx, victim),
    knockOut: () => ctx.contextFor?.(victim.id)?.dropsToGround?.(),
    encumbrancePct: (p: Player) => {
      updateEncumbrance(p, gd);
      return p.encumbrance;
    },
    autoEngage: () => true, // plr->autoengage: set to 1 by create_player and nowhere else
    // engage_autocombat(usrnum, target, -1, 0, 0) (engage_autocombat): the entry is melee at the victim again (casting 0
    // spellnum 0) whatever a weapon's Auto Use cast inside the round wrote. The attack type it copies from atkmove: SYS-pvp/backstab-round
    requeue: (mv: AttackType) => {
      env.requeued = true;
      const p = ctx.player;
      if (p.combatRecord?.spell) {
        p.combatRecord = { monster: NO_TARGET_RECORD, type: mv, player: victim.id };
        p.autocombatPlayer = victim.id;
        p.autocombatMonster = null;
        p.combatTarget = NO_TARGET_RECORD;
      } else if (p.combatRecord) p.combatRecord = { ...p.combatRecord, type: mv };
      p.attackType = mv;
    },
    combatOff: (kill: boolean) => {
      ctx.send(`\x1b[0;33m${dllLine("1188:484")}`);
      ctx.sendPrompt?.();
      if (kill) killAutocombat(ctx.player);
    },
    stopUsersExit: () => ctx.contextFor?.(victim.id)?.stopUsersExit?.(),
    // the weapon branch (the caller has checked a weapon and no punch / kick / jumpkick): Steal Hit Points heals
    // the attacker by the damage up to his maximum, then Auto Use runs `use_player_target(itm, usrnum, target, DIR_AUTOUSE)` on a victim
    // still alive; its 2 (a cast killed) ends the round as a kill
    weaponBlow: (a: Player, v: Player, damage: number, killed: boolean) =>
      pvpWeaponBlow(gd, a, damage, killed, (item) => autoUsePlayerTarget(ctx, item, v)),
    confused: (a: Player) => pvpConfused(gd, ctx.rng ?? defaultRng, a, env.emit),
  };
  return env;
}

/**
 * The weapon branch (the caller has checked a weapon and no punch / kick / jumpkick): Steal Hit Points heals the
 * attacker by the damage up to his maximum, then Auto Use runs `use_player_target(itm, usrnum, target, DIR_AUTOUSE)` on a victim still
 * alive (`autoUse`, commands/consume.ts); its 2 (a cast killed) ends the round as a kill. SYS-pvp/knockout-weapon-hooks.
 */
export function pvpWeaponBlow(gd: GameData, a: Player, damage: number, killed: boolean, autoUse: (item: ItemTemplate) => number): { killedByCast?: boolean } | void {
  const item = a.weapon ? gd.items.get(a.weapon.templateId) : undefined;
  if (!item) return;
  if (item.abilities.some((ab) => ab.id === ABL_STEALHP)) a.hp = Math.min(a.hp + damage, a.maxHp);
  if (!killed && item.abilities.some((ab) => ab.id === ABL_AUTOUSE) && autoUse(item) === 2) return { killedByCast: true };
}

/**
 * `check_confusion(usrnum, plr)` in the round: one GENRDN(0,100) when the attacker has ability 71
 * confused = his line (no prompt), the room's (him excluded, TRN_ALWAYS, their prompts), add_delay(1). SYS-pvp/knockout-weapon-hooks.
 */
export function pvpConfused(gd: GameData, rng: Rng, a: Player, emit: (m: PvpMessage) => void): boolean {
  const r = checkConfusion(a, gd, rng);
  if (!r.confused) return false;
  emit({ to: "A", lines: r.toUser });
  emit({ to: "R", exclude: "attacker", level: TRN_ALWAYS, lines: r.toRoom });
  return true;
}

/**
 * `do_autocombat_for_user`'s melee-at-a-player arm: the attacker dead =; the target gone from
 * the game =; else `attack_user_user(unum, target, TRUE)` with `inautocmb` set. `engaged` = it re-queued the fight.
 */
export function pvpAutocombatTurn(ctx: CommandContext, victim: Player | undefined): { engaged: boolean } {
  const p = ctx.player;
  if (p.hp <= 0 || !victim || victim.hungUp) {
    ctx.send(`\x1b[0;33m${dllLine("1188:484")}`);
    ctx.sendPrompt?.();
    return { engaged: false };
  }
  const type = p.combatRecord?.type ?? AttackType.Normal;
  const env = pvpEnvFor(ctx, victim, type);
  // each in-round engage_autocombat is one more ring slot (no already-queued check): SYS-melee-combat/autouse-ring-duplicates
  const requeue = env.requeue;
  env.requeue = (mv: AttackType) => {
    requeue(mv);
    ctx.world.autocombatRing?.enqueue(p.id);
  };
  const room = ctx.world.getRoom(p.room);
  const sameRoom = p.room.map === victim.room.map && p.room.x === victim.room.x && p.room.y === victim.room.y && p.room.z === victim.room.z;
  // tournament: SYS-death-respawn/tournament-mode (D-020); no sysop debug in the engine (D-016)
  pvpRound(p, victim, { sameRoom, protectedRoom: !!room && protectedOutsideTournament(room) }, env);
  return { engaged: env.requeued };
}
