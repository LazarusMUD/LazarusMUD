import type { AttackResultData, FighterStruct, Player } from "../types/player.js";
import { critVerb } from "./critWord.js";
import type { GameData } from "../types/templates.js";
import { AttackResult, AttackType } from "../types/common.js";
import { alignmentDraw, resolveAttack, type Rng } from "./resolve.js";
import { glanceVerb, type SwingVerbs } from "./narration.js";
import { playerDamageShield, type ShieldHit } from "./damageShield.js";
import { prf, ptr, int } from "../commands/castNoTarget.js";
import { givenName } from "../player/names.js";
import { dllLine } from "../originals/text.js";
import { u16 } from "../util/int16.js";

/**
 * `attack_user_user`: one player attacks another. Two paths, by the caller
 *  - the ENGAGE (`cmd_any_attack`, `inautocmb` 0): checks, *Combat Engaged*, the victim's and the room's lines, energy 0, the fight
 *    queued (`pvpEngage`);
 *  - the AUTOCOMBAT ROUND (`do_autocombat_for_user`, `inautocmb` 1): the room / target-gone / full-energy / alive / protected-room
 *    gates, then up to six `calculate_attack` blows (`pvpRound`).
 * Driven byte-exact: scripts/dll-driver/configs/attack_user_user.json (`gen-attack-user-user-cases.py`), gate
 * combat/pvpRound.drivenTrace.test.ts. SYS-pvp/combat, knockdown-recovery, damage-shield-vs-player, hit-strings, target-gone-pvpcnt.
 *
 * The world-facing parts are the caller's (`PvpEnv`): the fighter builds, the verbs, `check_kill_user`, `knock_out_user`,
 * `distribute_experience`, the weapon's Steal HP / Auto Use and the output. Lines are emitted in the DLL's order, one `PvpMessage`
 * per `tell_user` / `tell_room`.
 */

/** Who a message goes to: the attacker, the victim, or the room (`exclude` = who of the two the room call leaves out). */
export interface PvpMessage {
  to: "A" | "V" | "R";
  /** Room messages: the two the call excludes (passes usrnum, target / one of them / neither). */
  exclude?: "both" | "attacker" | "victim" | "none";
  /** Room messages: the TRN level (0 always, 0x0a medium, 0x14 high): players with terser combat settings skip the higher ones. */
  level?: number;
  /** The text lines, each with its colour prefix. */
  lines: string[];
  /** A prompt follows (`prf_prompt` before the `tell_user`). */
  prompt?: boolean;
  /** PS_ATKINTERRUPT: btuclo + btuinj, the message and prompt sent at once, then btucli. */
  interrupt?: boolean;
  /** SYS-platform-beta/v15-attack-cue: a victim line that is the blow or engage itself (a frame tag; the text is unchanged). */
  attack?: true;
}

export interface PvpEnv {
  gd: GameData;
  rng: Rng;
  /** DS / 0002: the type the round was commanded with, and the current move (a backstab's decays to Normal after a blow). */
  atkType: AttackType;
  atkMove: AttackType;
  /** move_player_to_fighter for both sides under `atkMove` (attacker AGRP_NONE, victim against the attacker's alignment group). */
  fighters(attacker: Player, victim: Player, atkMove: AttackType): { attacker: FighterStruct; defender: FighterStruct } | null;
  /** The attacker's fighter verbs and weapon text for one blow (the build's 21DB picks). */
  verbs(attacker: Player, atkMove: AttackType): SwingVerbs & { weapon: string };
  emit(m: PvpMessage): void;
  /** check_kill_user(plr): true = the character died (it prints and moves him itself). */
  checkKill(p: Player, who: "attacker" | "victim"): boolean;
  /** knock_out_user(-1, victim): he falls unconscious (it prints). */
  knockOut(victim: Player): void;
  /** The defender fighter's experience words at the kill (`res->exp`); absent = 0. SYS-pvp/kill-aftermath. */
  defenderExp?(): number;
  /** distribute_experience(usrnum, exp, target, NOMONSTER, room, map). */
  distributeExperience?(exp: number): void;
  /** get_encumbrance_percent(-1, plr). */
  encumbrancePct(p: Player): number;
  /**
   * The wielded weapon's branch, not for punch / kick / jumpkick: Steal HP heals the attacker by the damage
   * an Auto Use cast returns 2 when it killed. Absent = no weapon effects.
   */
  weaponBlow?(attacker: Player, victim: Player, damage: number, killed: boolean): { killedByCast?: boolean } | void;
  /** `plr->autoengage` (+0x697). */
  autoEngage(p: Player): boolean;
  /**
   * engage_autocombat(usrnum, target, -1, 0, 0): the fight stays queued, and the kept record's attack type becomes `atkMove`, the
   * move in progress (engage_autocombat). A backstab is spent by the round's first blow, so only a
   * requeue before that point keeps it for the next round. SYS-pvp/backstab-round.
   */
  requeue(atkMove: AttackType): void;
  /**
   * display_autocombat_broken(usrnum, 0): to the attacker; `kill` = kill_autocombat(usrnum, 1) first (the record
   * ends). The dead / afraid gate prints it without ending the record.
   */
  combatOff(kill: boolean): void;
  /** stop_users_exit(target): the victim's pending quit (X) is cancelled. */
  stopUsersExit?(victim: Player): void;
  /** check_confusion(usrnum, plr): true = the round is wasted (it tells the attacker). SYS-pvp/knockout-weapon-hooks. */
  confused?(attacker: Player): boolean;
}

/** get_possessive_pronoun: 'F' her, 'M' his (a player is always one of the two). */
const hisHer = (p: Player): string => (p.gender === 1 ? "her" : "his");

const CLR_HIT = "\x1b[1;31m"; // ANSI_LTRED
const CLR_GLANCE = "\x1b[0;31m"; // ANSI_RED
const CLR_CYAN = "\x1b[0;36m";
const CLR_BROWN = "\x1b[0;33m";
export const TRN_ALWAYS = 0;
export const TRN_MEDIUM = 0x0a;
export const TRN_HIGH = 0x14;

/** calculate_attack's `kind`: the value attack_user_user returns. */
export function attackKind(a: AttackResultData): number {
  if (a.result === AttackResult.Miss || a.result === AttackResult.Nothing) return 0;
  if (a.result === AttackResult.Dodge) return 3;
  if (a.damage <= 0) return 1;
  return a.result === AttackResult.Critical ? 4 : 2;
}

/** `smashrounds`: blows a smashed player stays down. */
export const PVP_SMASH_ROUNDS = 15;

/**
 * The knock-down count-down at the top of every blow: `pvptimer` is an unsigned byte, so a player down with
 * 0 left wraps to 255 and stays down (driven rnd-vdown-t0).
 */
function countDown(p: Player, who: "V" | "A", env: PvpEnv): void {
  if (!knockdownTick(p)) return;
  env.emit({ to: who, lines: [`${CLR_BROWN}${dllLine("1148:9f1")}`] });
  env.emit({ to: "R", exclude: who === "V" ? "victim" : "attacker", level: TRN_ALWAYS, lines: [`${CLR_BROWN}${dllLine("1148:a1e", givenName(p))}`] });
}

/** The rise lines (prints above; prints the same text from its own segment). */

/**
 * One step of the knock-down count (ST2_KNOCKEDDOWN + `pvptimer`, an unsigned byte so `<= 0` is `== 0`): each blow
 *  and each fast cycle (`fast_update_character`) take one off. True = he got up.
 */
export function knockdownTick(p: Player): boolean {
  if (!p.stunned) return false;
  p.stunCounter = (p.stunCounter - 1) & 0xff;
  if (p.stunCounter !== 0) return false;
  p.stunned = false;
  return true;
}

/**
 * The fast cycle's count (`fast_update_character`): after rest and meditation, before the command delay. On the
 * rise the player gets his line (no prompt), then the room, him excluded, at TRN_ALWAYS with each listener's prompt (TELL_PROMPT).
 * Driven: knockdown-fast-update.json (gen-knockdown-fast-cases.py). SYS-pvp/knockdown-recovery.
 */
export function knockdownFastCycle(p: Player, tell: { user(line: string): void; room(line: string): void }): void {
  if (!knockdownTick(p)) return;
  tell.user(`${CLR_BROWN}${dllLine("1130:18b0")}`);
  tell.room(`${CLR_BROWN}${dllLine("1130:18dd", givenName(p))}`);
}

/** A damage shield's lines: the message's three texts, else to the attacker alone. */
function shieldLines(env: PvpEnv, hit: ShieldHit, attacker: Player): void {
  const m = hit.message ? env.gd.messages.get(hit.message) : undefined;
  if (!m) {
    env.emit({ to: "A", lines: [dllLine("1148:a73", hit.damage)] });
    return;
  }
  const withName = [...ptr(0x1e, givenName(attacker)), ...int(hit.damage)];
  env.emit({ to: "V", lines: [prf(m.line1, withName) ?? ""] });
  env.emit({ to: "A", lines: [prf(m.line2, int(hit.damage)) ?? ""] });
  env.emit({ to: "R", exclude: "both", level: TRN_ALWAYS, lines: [prf(m.line3, withName) ?? ""] });
}

/** The pre-blow gates of an autocombat round. */
export interface PvpRoundGate {
  sameRoom: boolean;
  /** RF_PROTECTED outside tournament play, for a non-debugging attacker. */
  protectedRoom: boolean;
  /** The victim is hidden and the attacker does not see hidden (direct attacks only). */
  hiddenUnseen?: boolean;
}

export interface PvpRoundResult {
  /** attack_user_user's return: the last blow's kind, 0 when no blow was struck. */
  kind: number;
  blows: AttackResultData[];
  killed: boolean;
  /** 2 = a damage shield killed the attacker (no re-queue). */
  hurt: number;
}

/**
 * `attack_user_user` with `inautocmb` set (-1705, 1790-2290): one autocombat round.
 */
export function pvpRound(attacker: Player, victim: Player, gate: Pick<PvpRoundGate, "sameRoom" | "protectedRoom">, env: PvpEnv): PvpRoundResult {
  const none: PvpRoundResult = { kind: 0, blows: [], killed: false, hurt: 0 };
  const alive = victim.hp > 0;
  attacker.engagedThisRound = true; // ST2_ATTACKED
  attacker.resting = false;
  attacker.meditating = false;
  if (!gate.sameRoom) {
    if (attacker.autocombatTargetAway) {
      attacker.autocombatAwayCount = ((attacker.autocombatAwayCount ?? 0) + 1) & 0xff;
      if (attacker.autocombatAwayCount > 1) {
        env.combatOff(true);
        return none;
      }
    }
    env.requeue(env.atkMove);
    return none;
  }
  if (attacker.energy < attacker.maxEnergy) {
    env.requeue(env.atkMove);
    return none;
  }
  attacker.autocombatTargetAway = false;
  if (attacker.hp <= 0 || attacker.afraid) {
    env.combatOff(false);
    return none;
  }
  if (gate.protectedRoom) {
    env.combatOff(true);
    return none;
  }
  victim.engagedThisRound = true;
  victim.sneaking = false;
  victim.resting = false;
  victim.meditating = false;
  env.stopUsersExit?.(victim);
  // check_confusion: SYS-pvp/knockout-weapon-hooks (its draws are untraced; the driven rig runs unconfused players)
  if (env.confused?.(attacker)) {
    attacker.energy = 0;
    env.requeue(env.atkMove);
    return none;
  }
  let atkMove = env.atkMove;
  alignmentDraw(env.rng, 0, 100); // pick_random_attack_move: no visible effect
  let f = env.fighters(attacker, victim, atkMove);
  if (!f) return none; // internal_error("attacking")
  let verbs = env.verbs(attacker, atkMove);
  const blows: AttackResultData[] = [];
  let stop = false;
  let killed = false;
  let hurt = 0;
  let last: AttackResultData | null = null;
  while (!stop && !killed && blows.length <= 5) {
    hurt = 0;
    const res = resolveAttack(f.attacker, f.defender, atkMove, env.rng);
    last = res;
    blows.push(res);
    countDown(victim, "V", env);
    countDown(attacker, "A", env);
    if (res.attackCost > attacker.energy) {
      env.requeue(atkMove);
      return { kind: 0, blows, killed: false, hurt: 0 };
    }
    attacker.hidden = false;
    attacker.sneaking = false;
    if (atkMove === AttackType.Backstab) atkMove = AttackType.Normal;
    attacker.energy -= res.attackCost;
    if (res.attackCost > attacker.energy) stop = true;
    victim.hp -= res.damage;
    const kind = attackKind(res);
    if (res.damage > 0) {
      for (const hit of playerDamageShield(victim, env.gd, env.rng)) {
        attacker.hp -= hit.damage;
        hurt = 1;
        shieldLines(env, hit, attacker);
      }
      const crit = (v: string) => (kind === 4 ? critVerb(env.gd, v) : v);
      env.emit({ to: "A", lines: [`${CLR_HIT}You ${crit(verbs.hit[0])} ${givenName(victim)} for ${res.damage} damage!`], prompt: true });
      env.emit({ to: "V", lines: [`${CLR_HIT}${givenName(attacker)} ${crit(verbs.hit[1])} you for ${res.damage} damage!`], prompt: true, attack: true });
      killed = env.checkKill(victim, "victim");
      env.emit({ to: "R", exclude: "both", level: TRN_MEDIUM,
        lines: [`${CLR_HIT}${givenName(attacker)} ${crit(verbs.hit[2])} ${givenName(victim)} for ${res.damage} damage!`] });
      if (killed) {
        stop = true;
        // res->exp = def->expval, which move_player_to_fighter zeroes for a player: a PvP
        // kill pays no exp, so no caller supplies defenderExp (SYS-platform-beta/same-account-pvp-exp, s269).
        const exp = env.defenderExp?.() ?? 0;
        if (exp > 0) env.distributeExperience?.(exp);
      } else if (victim.hp <= 0 && alive) {
        env.knockOut(victim);
      }
      if (attacker.weapon && atkMove !== AttackType.Punch && atkMove !== AttackType.Kick && atkMove !== AttackType.Jumpkick) {
        const fx = env.weaponBlow?.(attacker, victim, res.damage, killed);
        if (fx?.killedByCast) {
          stop = true;
          killed = true;
        }
      }
      if (hurt) {
        if (attacker.hp < 0) stop = true;
        if (env.checkKill(attacker, "attacker")) {
          hurt = 2;
          stop = true;
        }
      }
      if (atkMove === AttackType.Smash) {
        const atkwt = u16(env.encumbrancePct(attacker) + attacker.level + attacker.stats.str);
        const defwt = u16(env.encumbrancePct(victim) + victim.level + victim.stats.str);
        if (atkwt > defwt) {
          victim.stunned = true;
          victim.stunCounter = PVP_SMASH_ROUNDS;
          env.emit({ to: "A", lines: [`${CLR_HIT}${dllLine("1148:ac0", givenName(victim))}`] });
          env.emit({ to: "V", lines: [`${CLR_HIT}${dllLine("1148:adf")}`] });
          env.emit({ to: "R", exclude: "both", level: TRN_ALWAYS, lines: [`${CLR_HIT}${dllLine("1148:aff", givenName(victim))}`] });
        }
      }
    } else if (kind === 1) {
      const vpos = hisHer(victim);
      env.emit({ to: "A", lines: [`${CLR_GLANCE}${dllLine("1148:b53", glanceVerb(verbs.miss[0]), givenName(victim), vpos)}`], prompt: true });
      env.emit({ to: "V", lines: [`${CLR_GLANCE}${dllLine("1148:b80", givenName(attacker), glanceVerb(verbs.miss[0]))}`], prompt: true, attack: true });
      env.emit({ to: "R", exclude: "both", level: TRN_HIGH,
        lines: [`${CLR_GLANCE}${dllLine("1148:bad", givenName(attacker), glanceVerb(verbs.miss[0]), givenName(victim), vpos)}`] });
    } else if (kind === 3) {
      const apos = hisHer(attacker);
      env.emit({ to: "A", lines: [`${CLR_CYAN}${dllLine("1148:c04", givenName(victim))}`], prompt: true });
      env.emit({ to: "V", lines: [`${CLR_CYAN}${dllLine("1148:830", givenName(attacker), verbs.miss[1], apos, verbs.weapon)}`], prompt: true, attack: true });
      env.emit({ to: "R", exclude: "both", level: TRN_HIGH,
        lines: [`${CLR_CYAN}${dllLine("1148:864", givenName(attacker), verbs.miss[2], givenName(victim), apos, verbs.weapon, givenName(victim))}`] });
    } else {
      env.emit({ to: "A", lines: [`${CLR_CYAN}You ${verbs.miss[0]} ${givenName(victim)}!`], prompt: true });
      env.emit({ to: "V", lines: [`${CLR_CYAN}${givenName(attacker)} ${verbs.miss[1]} you!`], prompt: true, attack: true });
      env.emit({ to: "R", exclude: "both", level: TRN_HIGH, lines: [`${CLR_CYAN}${givenName(attacker)} ${verbs.miss[2]} ${givenName(victim)}!`] });
    }
    if (!stop) {
      alignmentDraw(env.rng, 0, 100); // pick_random_attack_move
      f = env.fighters(attacker, victim, atkMove);
      if (!f) return { kind: 0, blows, killed, hurt };
      verbs = env.verbs(attacker, atkMove);
    }
  }
  if (!killed && hurt !== 2 && env.autoEngage(attacker)) env.requeue(atkMove);
  else if (hurt !== 2 && env.autoEngage(attacker)) env.combatOff(true);
  return { kind: last ? attackKind(last) : 0, blows, killed, hurt };
}

export interface PvpEngageCtx {
  sameRoom: boolean;
  protectedRoom: boolean;
  /** The victim is hidden and the attacker lacks ST_SEEHIDDEN. */
  hiddenUnseen: boolean;
  /** A Colliseum room with arenasafe on: no level-range or evil checks. */
  arenaExempt: boolean;
  /** pvp_level_range_ok (or a debugging sysop). */
  levelRangeOk: boolean;
  /** add_evil_points(usrnum, target, 10, 11, KIND_ATTACK): a refusal string ends the attack (it was told); null = go on. */
  addEvil(): string | null;
  /** `announce`: tell the victim and the room. */
  announce: boolean;
  /** is_combatting_user(target, usrnum): the victim already fights the attacker (a backstab then becomes a plain attack). */
  victimFightsAttacker: boolean;
}

export interface PvpEngageResult {
  engaged: boolean;
  /** A backstab on a victim who already fights the attacker: atktype / atkmove become MOVE_NORMAL. */
  backstabToNormal?: boolean;
  /** The victim asked for attack interrupts (PS_ATKINTERRUPT): his pending output is dropped and his message sent at once. */
  interrupt?: boolean;
}

/**
 * `attack_user_user` without `inautocmb` (-1790): the attack command. No blow is struck: the fight is
 * queued with the attacker's energy at 0, so the first blow comes with the next combat round.
 */
export function pvpEngage(attacker: Player, victim: Player, ctx: PvpEngageCtx, env: Pick<PvpEnv, "emit" | "atkType" | "requeue" | "combatOff" | "stopUsersExit">): PvpEngageResult {
  const no: PvpEngageResult = { engaged: false };
  if (ctx.hiddenUnseen) {
    env.emit({ to: "A", lines: [`\x1b[1;31;40m${dllLine("1148:8a6", givenName(victim))}`] });
    return no;
  }
  attacker.engagedThisRound = true;
  attacker.resting = false;
  attacker.meditating = false;
  if (!ctx.sameRoom) return no;
  attacker.autocombatTargetAway = false;
  if (attacker.hp <= 0 || attacker.afraid) return no;
  if (ctx.protectedRoom) {
    env.combatOff(true);
    return no;
  }
  if (!ctx.arenaExempt) {
    if (!ctx.levelRangeOk) {
      env.emit({ to: "A", lines: [dllLine("1148:8bf")] });
      return no;
    }
    const refusal = ctx.addEvil();
    if (refusal !== null) return no;
  }
  victim.engagedThisRound = true;
  victim.sneaking = false;
  victim.resting = false;
  victim.meditating = false;
  const out: PvpEngageResult = { engaged: true };
  if (env.atkType === AttackType.Backstab) {
    env.emit({ to: "A", lines: [`${CLR_BROWN}${dllLine("1148:914")}`] });
    if (ctx.victimFightsAttacker) out.backstabToNormal = true;
  } else {
    env.emit({ to: "A", lines: [`${CLR_BROWN}${dllLine("1148:914")}`] });
    if (ctx.announce) {
      if (victim.pvpInterrupt) out.interrupt = true;
      env.emit({ to: "V", lines: [`${CLR_BROWN}${dllLine("1148:950", givenName(attacker))}`], prompt: true, attack: true, ...(out.interrupt ? { interrupt: true } : {}) });
      env.emit({ to: "R", exclude: "both", level: TRN_ALWAYS, lines: [`${CLR_BROWN}${dllLine("1148:969", givenName(attacker), givenName(victim))}`] });
    }
  }
  attacker.energy = 0;
  env.requeue(env.atkType);
  env.stopUsersExit?.(victim);
  return out;
}
