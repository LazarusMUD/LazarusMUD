import { noAttackItemHolds } from "./beingAttacked.js";
import { downAtPlayerRound, smashKnockDown } from "./smashDown.js";
import { DEFAULT_DEATH_THRESHOLD, AttackType, MAX_SWINGS } from "../types/common.js";
import type { Player } from "../types/player.js";
import type { GameData, MonsterTemplate } from "../types/templates.js";
import { roomKey } from "../types/templates.js";
import type { Currency, MonsterInstance } from "../types/world.js";
import type { RoomCoords } from "../types/common.js";
import { checkMonsterConfusion } from "../world/monsterConfusion.js";
import { huntStep } from "../world/hunting.js";
import { moveMonsterDll } from "../world/moveMonster.js";
import type { Subsystem } from "../loop.js";
import { distributeKillExperience, endAutocombat, instanceKillExp, killAutocombatAgainstMonster } from "./killCredit.js";
import type { Clock } from "../util/rng.js";
import { defaultClock } from "../util/rng.js";
import type { WorldState } from "../world/state.js";
import { killMonster, killStampMinute } from "../world/monsterDeath.js";
import { type PlayerFighterContext, buildMonsterFighter, buildPlayerFighter, effectiveAttackType, playerAlignmentClass } from "./fighter.js";
import type { Rng, RoundResult } from "./resolve.js";
import { defaultRng, genrnd, resolveAttack, resolveRound } from "./resolve.js";
import { AGGRO_ALIGN_SKIP } from "./aggro.js";
import { applyRoundLock, applySwingLock, lockTargetAfterRound, runMonsterPass, swingOnEnslaved } from "./targetSelect.js";
import { heldDynamicMap, userAbilityMap } from "../player/stats.js";
import { endEnslavement } from "../world/monsterSpells.js";
import { isProtectedRoom, protectedOutsideTournament } from "../world/roomAttributes.js";
import { NO_TARGET_RECORD } from "../player/autocombat.js";
import { getLightLevel } from "../commands/light.js";
import { markEngaged, closeRound } from "./offGuard.js";
import { attackMonsterMonster } from "./monsterVsMonster.js";
import { damageShield } from "./damageShield.js";
import { autoUseAfterLock } from "./weaponAutoUse.js";
import { monsterKillLines } from "./combatEvents.js";
import { clearedPlayer } from "./clearedPlayer.js";
import { knockOutIfDowned } from "../player/knockOut.js";
import { checkConfusion } from "../player/confusion.js";
import { deathThresholdIn } from "../world/colliseum.js";
import { clearSearchIfDown } from "../world/hiddenSearch.js";
import { clearDownedSlot } from "../world/playerDeath.js";
import type { MonsterTextBlockRun } from "./monsterHitSpell.js";
import { dllLine } from "../originals/text.js";
import { monsterHasRoundEnergy, monsterEngagesVictim, attacksDowned, monsterAttackHeld, buildMonsterSwingDefender, resolveMonsterRound, settleMonsterBlow } from "./autocombat/monsterRound.js";
import { swingRefused, roundUnhides, swingCount, weaponBranch, roundTailDraws } from "./autocombat/playerRound.js";
import { reachedCheckKill, checkKillReachedDown } from "./autocombat/afterKill.js";
// Moved to combat/autocombat/ (same names, same text); re-exported so no caller changes.
export { attacksDowned, pickActionSlot, buildMonsterSwingDefender, monsterHasRoundEnergy, monsterAttackHeld, monsterEngagesVictim, settleMonsterBlow, resolveMonsterRound } from "./autocombat/monsterRound.js";
export { roundUnhides, weaponBranch, swingRefused, swingCount, roundTailDraws } from "./autocombat/playerRound.js";

export interface CombatEvent {
  type: "playerAttack" | "monsterAttack" | "monsterDeath" | "playerDeath" | "playerIncapacitated" | "xpShare" | "roomText" | "combatBroken" | "partyBroken" | "playerConfused";
  /** playerConfused: `check_confusion`'s lines: `toUser` to the player (no prompt), `text` to the room. */
  toUser?: string[];
  /** roomText: a `_TELL_ROOM` line to everyone in `room` (a pet's swing at a monster); `playerId` is -1. */
  room?: RoomCoords;
  text?: string;
  playerId: number;
  monsterInstanceId?: number;
  monsterName?: string;
  monsterTemplateId?: number;
  actionSlot?: number;
  round?: RoundResult;
  /** monsterAttack: where the casting monster stands (a cast's room lines go there, not to the victim's room after a mid-round death, F-290). */
  monsterRoom?: RoomCoords;
  xpAwarded?: number;
  /** `_ADD_EXPERIENCE` refused the award (XTRALVL gate): print the refusal instead of the gain line. */
  xpRefused?: boolean;
  /** xpShare: a no-target caster's share: the gain line only, the fight goes on. */
  keepsCombat?: boolean;
  /**
   * What the dying instance actually dropped (F-094). The announcement must use this,
   * not the template's currency, which is the per-tier MAXIMUM the spawn roll drew from.
   */
  droppedCurrency?: Currency;
  /** playerIncapacitated: the round already printed the knock-down line where the DLL does (`knockedDown`). */
  alreadyShown?: boolean;
  /**
   * monsterAttack: the victim's character was deleted earlier in this round (a text block's `check_kill_user` with no lives left, F-290) and what
   * the event carries ran over the wiped slot. No session reads the victim's own lines; the caster's room still reads the casts' displays
   * (SYS-monster-spellcasting/deleted-char-tail-text, combat/combatEvents.ts `tellCasterRoomOnly`).
   */
  afterDeletion?: boolean;
}

export type CombatEventHandler = (event: CombatEvent) => void;

export function createCombatSubsystem(
  world: WorldState,
  gameData: GameData,
  onEvent: CombatEventHandler = () => {},
  rng: Rng = defaultRng,
  deathThreshold?: number,
  clock: Clock = defaultClock,
  /** A passed 151 recast on a player inside a monster cast (the server's `recastOnPlayer`). */
  recast?: (player: Player, spellId: number) => void,
  /**
   * A spell record's turn (`_DO_AUTOCOMBAT_FOR_USER` -> `_CAST_MONSTER_TARGET` with set): the server's
   * `castMonsterAutocombat`. `engaged` = it called `_ENGAGE_AUTOCOMBAT`, i.e. the player stays in the ring.
   */
  castAtMonster?: (player: Player, monsterId: number, spellId: number) => { engaged: boolean },
  /**
   * A no-target spell record's turn (`_DO_AUTOCOMBAT_FOR_USER` -> `_CAST_NO_TARGET(spell, usr, 0)` with set): the
   * server's `castNoTargetAutocombat`. SYS-spells/autocombat-cast-no-target.
   */
  castNoTarget?: (player: Player, spellId: number) => { engaged: boolean },
  /**
   * A player-target spell record's turn (`_DO_AUTOCOMBAT_FOR_USER` -> `_CAST_USER_TARGET(spell, usr, target, 0, 0, 1)` with
   * set): the server's `castUserTargetAutocombat`. SYS-spells/cast-user-target-engage.
   */
  castAtPlayer?: (player: Player, targetId: number, spellId: number) => { engaged: boolean },
  /**
   * A monster cast's ability 148 (`monster_cast`): the server's `runMonsterTextBlock` runs the text block over the victim
   * (quests/host.ts `runMonsterCastTextBlock`) and returns its lines for the round's narration. Absent = spells with a 148 are not cast.
   */
  runTextBlock?: (player: Player, block: number, deathThreshold: number) => MonsterTextBlockRun,
  textBlockLive?: (block: number) => boolean,
  /** A CLRPRF of the DLL's global PRF buffer in the pass (the server's `clearPrf`; F-312): a tick cast's leftover resist line is dropped. */
  dropPrf: () => void = () => {},
  /**
   * A weapon's Auto Use cast inside the melee round (`use_monster_target`'s 43 arm, : `user_can_use_spell`, then
   * `cast_monster_target(spl, usr, monster, 1)` with `inautocmb` set): the server's `autoUseCastAtMonster`. The world changes at once;
   * the returned thunks are its output, flushed after the swing's own lines. Absent = no Auto Use (no roll either).
   */
  autoUseCast?: (player: Player, monsterId: number, spellId: number) => (() => void)[],
  /**
   * A melee record at a player (`_DO_AUTOCOMBAT_FOR_USER` -> `attack_user_user(unum, target, TRUE)` with `inautocmb` set,
   * ): the server's `meleeUserTargetAutocombat` (commands/pvpMelee.ts). `engaged` = it re-queued. SYS-pvp/combat.
   */
  meleeAtPlayer?: (player: Player, targetId: number) => { engaged: boolean },
): Subsystem & { /** `_DO_AUTOCOMBAT` alone (driven ring tests: combat/autocombatRingPve.drivenTrace.test.ts). */ playerPass(): void } {
  const threshold = deathThreshold ?? DEFAULT_DEATH_THRESHOLD;
  /**
   * The autocombat ring (`world.autocombatRing`, combat/autocombatRing.ts): `_ENGAGE_AUTOCOMBAT` appends a slot per engage (in-round
   * engages push their own: the closing re-queue, the waits, each Auto Use cast), `_DO_AUTOCOMBAT` runs the slots up to its marker.
   */
  const ring = world.autocombatRing;

  /** `_ATTACK_MONSTER_USER` (the pass has bumped the victim's counter, +0x6de; so has the free attack, combat/departureFreeAttack.ts). */
  function attackFrom(monster: MonsterInstance, template: MonsterTemplate, victim: Player): void {
    if (!monsterHasRoundEnergy(monster, template)) return;
    const round = doMonsterAttack(monster, victim);
    if (!round) return;
    monsterEngagesVictim(victim);
    applyRoundLock(template, monster, lockTargetAfterRound(round, victim, (p) => world.getPlayer(p.id) === p), round.lockRoll);
    // No greet on a first swing: template +0x114 (greetTxt) is read only by `_ASK_MONSTER_A_QUESTION` (
    // GREET/ASK), and live cavechase step 6 shows a rat's first swing at a player outside autocombat with no line.
  }

  function doMonsterAttack(monster: MonsterInstance, player: Player): RoundResult | null {
    const monsterTemplate = gameData.monsters.get(monster.templateId);
    if (!monsterTemplate) return null;
    const playerId = player.id;
    let wasConscious = player.hp > 0;
    let deleted = false; // a script kill's pipeline deleted the character (F-290)
    const monsterDied = false;
    let out: RoundResult | null = null;
    (() => {
      if (monsterDied) return;
      // F-122 (leg B): `_ATTACK_MONSTER_USER` returns 0 (no
      // attack) unconditionally and silently when the attacking monster's CURRENT room is
      // Protected — no per-player bypass. So a monster standing in a Protected room deals no
      // damage and draws no RNG this round (e.g. a monster that pursued its target in, or
      // one homed there). Byte-exact combat replay unaffected — no fixture fights in a
      // Protected room.
      const monsterRoom = world.getRoom(monster.room);
      if (monsterRoom && isProtectedRoom(monsterRoom)) return;
      // ability 185, the carried item that keeps this monster off; no draw.
      if (noAttackItemHolds(player, monster, monsterTemplate, world, gameData)) return;
      // a victim below 1 HP is attacked only by template alignments 1/2/4/5/6, and a group-5
      // monster spares one with fewer than 80 evil points. Any other alignment (0, 3) returns before the engage bit,
      // +0x126 and every draw. Live 2026-10-16 (guard25b, lockdesk1 trace): an alignment-0 prisoner locked on a
      // downed player ran no more rounds; an alignment-2 old man went on fighting one (bleedout2).
      if (player.hp < 1 && !attacksDowned(monsterTemplate, player)) return;
      // a monster missing from its own room's slots (the passes reach it through the victim's room, so only a stale
      // entry there gets here) is put back in its room, which is told; then the victim must share its room (:3351). No draw.
      if (world.relistMonster(monster)) onEvent({ type: "roomText", playerId: -1, room: monster.room, text: dllLine("1148:f4b", monster.name) });
      if (roomKey(monster.room) !== roomKey(player.room)) return;
      // a feared (ability 0x3c) or confused monster runs no round (SYS-monster-ai/confusion).
      if (monsterAttackHeld(monster, monsterTemplate, gameData, rng, (room, text) => onEvent({ type: "roomText", playerId: -1, room, text }))) return;
      // F-128: `_ATTACK_MONSTER_USER` sets the defender's engage bit before the swing loop.
      markEngaged(player);
      monster.staleTicks = 0; // beside the engage bit
      monster.swungAt = player.id; // +0x126; `_ENERGY_UPDATE_MONSTER` clears it every ENERGY tick
      const defenderRoom = world.getRoom(player.room);
      const playerDefender = buildMonsterSwingDefender(
        player,
        monsterTemplate,
        gameData,
        defenderRoom ? getLightLevel(player, defenderRoom.template, world, gameData) : undefined,
      );
      // `_MONSTER_CAST_AREA` targets every in-game player in the room (monsterHitSpell.ts).
      const occupants = world.playersInChannelOrder().filter((p) => roomKey(p.room) === roomKey(player.room));
      const bystanderHp = new Map(occupants.filter((p) => p !== player).map((p) => [p, p.hp]));
      const monsterRound = resolveMonsterRound(
        monster,
        monsterTemplate,
        playerDefender,
        rng,
        gameData,
        {
          player, gameData, occupants, deathThreshold: deathThresholdIn(world, player, threshold), recast, textBlockLive,
          runTextBlock: runTextBlock ? (p, b) => runTextBlock(p, b, deathThresholdIn(world, p, threshold)) : undefined,
          // Summon Creature: `generate_monster` into the caster's room; its text is the cast's tail (the round's narration)
          summon: (id, how) => {
            const where = world.getRoom(monster.room);
            const tail: string[] = [];
            if (where) world.generator?.generate(where, rng, { specific: id, force: true, collect: tail, bareTell: true, ...(how.follow ? { follow: how.follow } : {}) });
            return tail;
          },
          rebuildDefender: (v) => {
            const where = world.getRoom(v.room);
            return buildMonsterSwingDefender(v, monsterTemplate, gameData, where ? getLightLevel(v, where.template, world, gameData) : undefined);
          },
          // F-290: a cast's text block killed the victim. The DLL's `check_kill_user` ran the death pipeline inside the script and the
          // round went on (`monster_cast` returned 1): tell what happened so far, run the pipeline, and hand the round the victim it
          // left (the respawned player; a wiped slot after a deletion, which has no session left to tell).
          onScriptKill: (segment) => {
            const base = { playerId: player.id, monsterInstanceId: monster.instanceId, monsterName: monster.name, monsterTemplateId: monsterTemplate.id, monsterRoom: { ...monster.room } };
            // (a second kill over the wiped slot of a character an earlier one deleted: nobody is left to read this stretch's own lines)
            onEvent({ type: "monsterAttack", ...base, round: segment, ...(deleted ? { afterDeletion: true } : {}) });
            onEvent({ type: "playerDeath", ...base });
            wasConscious = player.hp > 0; // `wasup` of the next iteration reads the record as the pipeline left it
            if (world.getPlayer(player.id) === player) return player;
            deleted = true;
            return clearedPlayer(player);
          },
        },
      );
      out = monsterRound; // the caller's 63A5 lock and rest/meditate break (found by reselectIntegration.oracle.test.ts)
      // After a script kill the round ended over the victim the pipeline left (the same player respawned, or a wiped slot).
      const survivor = monsterRound.victim ?? player;
      const hpBefore = survivor.hp;
      survivor.hp -= monsterRound.totalDamage;

      onEvent({
        type: "monsterAttack",
        playerId: player.id,
        monsterInstanceId: monster.instanceId,
        monsterName: monster.name,
        monsterTemplateId: monsterTemplate.id,
        monsterRoom: { ...monster.room },
        round: monsterRound,
        ...(survivor !== player ? { afterDeletion: true } : {}),
      });

      // Capture evidence (combat-reference.md §4): monsters NEVER forget
      // during same-room combat. 13+ vanilla sessions, 30+ round fights,
      // zero mid-fight forget. The follow-based forget check only applies
      // to pursuit (room transitions), handled in pursuit.ts.

      // `check_kill_user` at HP <= 0, down or dead, already down included: `stop_following(unum, -1)` breaks his party up (the
      // followers' lines come after the round's lines and the knock-down, before a kill line), and a player only down loses his drag slot
      // (`dragging = -1`, the bit stays). Driven: knock_out_monster.json down-* / party-* (SYS-death-respawn/downed-slot-clear-callers).
      const checkKillDown = (q: Player, thr: number) => {
        clearDownedSlot(q, thr);
        onEvent({ type: "partyBroken", playerId: q.id, monsterInstanceId: monster.instanceId, monsterName: monster.name, monsterTemplateId: monsterTemplate.id });
      };

      // An area cast's other victims: the K block's knock-down / `_CHECK_KILL_USER`.
      for (const [q, before] of bystanderHp) {
        // each area victim's `check_kill_user`, a 0-damage hit included, also one already down
        const reached = reachedCheckKill(monsterRound.attacks, q, false);
        if (reached) clearSearchIfDown(q, world.getRoom(q.room));
        const downReach = reached && q.hp <= 0;
        if (q.hp === before) {
          if (downReach) checkKillDown(q, threshold);
          continue;
        }
        const base = { playerId: q.id, monsterInstanceId: monster.instanceId, monsterName: monster.name, monsterTemplateId: monsterTemplate.id };
        if (downReach && !(before > 0 && q.hp > threshold)) checkKillDown(q, threshold); // already down, or dying: before any kill line
        if (q.hp <= threshold && before > threshold) {
          q.combatTarget = null;
          // No lock is cleared for a bystander: the round's clears touch only this monster's
          // +0x1a, and no death path writes another's. A lock left on q ages out on the FAST tick (world/pursuit.ts;
          // live: harness/lockDesk.oracle.test.ts, bystander3).
          onEvent({ type: "playerDeath", ...base });
        } else if (before > 0 && q.hp <= 0) {
          knockOutIfDowned(q, true, threshold); // the K block's `knock_out_user`: no rest / meditate / sneak clear for a bystander
          const alreadyShown = monsterRound.attacks.some((a) =>
            (a.cast ?? a.hitSpell)?.area?.displays.some((d) => d.knockDown && d.player === q));
          onEvent({ type: "playerIncapacitated", ...base, alreadyShown }); // the K block's line
          if (downReach) checkKillDown(q, threshold);
        }
      }

      if (survivor !== player) {
        // The character was deleted by the script kill (F-290): nobody is left to knock down. The round's damage still reaches the wiped slot's
        // `check_kill_user` (HP 0 -> at or below the threshold): it "kills" it again and the deleted connection reads the kill and
        // no-lives lines (the router's deletedKillLines()). Driven: attack-slots.json m835-r2 / m836-r0, SYS-monster-ai/deleted-tail-census-residuals.
        if (hpBefore > threshold && survivor.hp <= threshold) {
          onEvent({ type: "playerDeath", playerId: player.id, monsterInstanceId: monster.instanceId, monsterName: monster.name, monsterTemplateId: monsterTemplate.id, monsterRoom: { ...monster.room } });
        }
        return;
      }

      // `check_kill_user` after a landed blow or a cast's damage handler (..3942), 0 damage included, clears the search
      // flag at HP <= 0: down or dead, and again for a victim who was down already. A round of misses never reaches it.
      const victimReached = checkKillReachedDown(monsterRound.attacks, player, hpBefore);
      if (victimReached) clearSearchIfDown(player, world.getRoom(player.room));

      // The knock-down line is printed inside the round's narration where the DLL prints it (`knockedDown`).
      const alreadyShown = monsterRound.attacks.some((a) => a.knockedDown || (a.cast ?? a.hitSpell)?.knockedDown ||
        (a.cast ?? a.hitSpell)?.area?.displays.some((d) => d.knockDown && d.player === player) ||
        (a.cast ?? a.hitSpell)?.scripts?.some((x) => x.knockedDown));
      const victimThreshold = deathThresholdIn(world, player, threshold); // a safe colliseum kills at HP 0
      const knockedOut = settleMonsterBlow(player, wasConscious, victimThreshold);
      if (knockedOut) {
        onEvent({
          type: "playerIncapacitated",
          playerId: player.id,
          monsterInstanceId: monster.instanceId,
          monsterName: monster.name,
          monsterTemplateId: monsterTemplate.id,
          alreadyShown,
        });
      }
      if (victimReached) checkKillDown(player, victimThreshold);

      if (player.hp <= victimThreshold) {
        // `attack_monster_user` clears `+following` on a hit-spell kill (:3708), a knock-out (:3720) and `check_kill_user` (:3731),
        // not on a kill by a slot or between-round cast (`monster_cast` == 2 only ends the swings, :3433): that lock stays
        // (SYS-melee-combat/monster-follow-after-kill).
        if (!monsterRound.attacks.some((a) => a.cast?.result === 2)) monster.aggroTarget = null;
        player.combatTarget = null;
        player.dirty = true;

        onEvent({
          type: "playerDeath",
          playerId: player.id,
          monsterInstanceId: monster.instanceId,
          monsterName: monster.name,
          monsterTemplateId: monsterTemplate.id,
        });
      }
    })();
    return out;
  }

  // The free attack on a mover (`give_monsters_a_free_attack`) runs this same round from `_MOVE_USER`.
  world.monsterAttack = (monster, victim) => {
    const template = gameData.monsters.get(monster.templateId);
    if (template) attackFrom(monster, template, victim);
  };


  /** The monsters killed this ENERGY tick (each pass skips them); cleared at the start of `update`. */
  const died = new Set<number>();
  /** `attack_user_monster` returned without a re-queue (the dead / afraid break, a protected room): set by `doPlayerAttack`. */
  let slotDropped = false;

  /** `_DO_AUTOCOMBAT`: every player in the queue swings at its own target, whatever the monster is locked on. */
  function playerPass(): void {
    ring.run((id) => {
      const player = world.getPlayer(id);
      // a slot whose player left the game or had `_KILL_AUTOCOMBAT` since it was queued is a freed slot
      if (!player || player.combatTarget === null) return;
      slotTurn(player);
      leaveRing(player);
    });
  }

  /** No slot left (no engage this turn, no duplicate still queued): out of the ring, `is_inside_autocombat` false. */
  function leaveRing(player: Player): void {
    if (ring.has(player.id)) return;
    ring.seq.delete(player.id);
    if (player.combatTarget === NO_TARGET_RECORD) player.autocombatPlayer = null;
    player.combatTarget = null;
  }

  /**
   * `do_backstab_autocombat`: the round's queued melee backstabs, at a monster or a player, before the order coin, so
   * neither side of the coin can answer first. The re-queue is an ordinary attack behind the marker: `playerPass` finds it, and a
   * carried pool of a full round swings again. Driven: combat/backgroundEnergyRound.drivenTrace.test.ts.
   */
  function backstabPass(): void {
    ring.runBackstabs((id) => {
      const player = world.getPlayer(id);
      if (!player || player.combatTarget === null || !queuedBackstab(player)) return false;
      // `do_autocombat_for_user` returns 0 for an attacker at 0 HP or a player target gone from the game: *Combat Off* here, the slot goes
      // back in, and `do_autocombat` says it again
      const targetId = player.combatTarget === NO_TARGET_RECORD ? player.combatRecord?.player : undefined;
      const target = targetId === undefined ? undefined : world.getPlayer(targetId);
      const ran = player.hp > 0 && (targetId === undefined || (target !== undefined && !target.hungUp));
      slotTurn(player);
      if (ran) leaveRing(player);
      return ran;
    });
  }

  /** `do_backstab_for_user`'s test: the record is a backstab and no spell. */
  function queuedBackstab(player: Player): boolean {
    if (player.combatRecord?.spell !== undefined) return false;
    return (player.combatTarget === NO_TARGET_RECORD ? player.combatRecord?.type : player.attackType) === AttackType.Backstab;
  }

  /** `_DO_AUTOCOMBAT_FOR_USER` for one slot; the engages it makes push the player's next slots. */
  function slotTurn(player: Player): void {
    {
      if (player.combatTarget === NO_TARGET_RECORD) {
        // no monster (+2 == -1), a spell record (+6 == 1): +0 a user = `_CAST_USER_TARGET`, -1 = `_CAST_NO_TARGET`; the engages
        // inside push the slots (quests/host.ts, commands/pvpMelee.ts)
        const spellId = player.combatRecord?.spell;
        const targetId = player.combatRecord?.player;
        if (spellId !== undefined) {
          if (targetId !== undefined) castAtPlayer?.(player, targetId, spellId);
          else castNoTarget?.(player, spellId);
        } else if (targetId !== undefined) meleeAtPlayer?.(player, targetId);
        return;
      }
      // `do_autocombat_for_user`: a player at 0 HP or below gets *Combat Off* (+ the prompt) before the record is read
      // and is not re-queued; its other slots stay (no `kill_autocombat`), each printing it again. Driven: ring-pve.json brk-hp*.
      if (player.hp <= 0) {
        onEvent({ type: "combatBroken", playerId: player.id });
        return;
      }
      const monster = player.combatTarget !== null ? world.getMonster(player.combatTarget) : undefined;
      // `attack_user_monster`: a missing monster returns at once, no re-queue, no word (this slot is gone; with no other
      // slot the player is out of the ring and `validate_auto_combat` says nothing). Driven: ring-pve.json missing-*.
      if (!monster || died.has(monster.instanceId)) return;
      // no HP test on the target: attack_user_monster swings at a monster a damage shield left at 0 or below (the blow is capped
      // to nothing, resolve.ts); only a blow of 1+ applied kills (SYS-melee-combat/shield-kill-monster-swing)
      if (roomKey(player.room) !== roomKey(monster.room)) {
        // Out of the room: the slot returns with no re-queue and no word, before the energy test. With no other slot
        // the player is out of the ring, so `validate_auto_combat` (which needs a slot) prints no *Combat Off* either.
        // A spell record's `cast_monster_target` returns the same way in autocombat. Driven: ring-pve.json away-*, cast*-away-*.
        return;
      }
      const spellId = player.combatRecord?.spell;
      if (spellId !== undefined && castAtMonster) {
        // A spell record (+6 == 1): the cast replaces the swings; its engage pushes the next slot (none = out of the ring)
        castAtMonster(player, monster.instanceId, spellId);
        if (!world.getMonster(monster.instanceId)) died.add(monster.instanceId);
        return;
      }
      // `attack_user_monster` in a round: a slot that finds less than a full round of energy (a duplicate after
      // the player's first slot struck) re-queues and does nothing else
      if (player.energy < player.maxEnergy) {
        ring.enqueue(player.id);
        return;
      }
      slotDropped = false;
      if (doPlayerAttack(player, monster)) died.add(monster.instanceId);
      // the round's closing `engage_autocombat(usr, -1, monster, 0, 0)` and the confusion's (2651): the player still
      // fights this monster. The dead / afraid break (2389) and the protected room (2406) return with no re-queue (`slotDropped`).
      else if (!slotDropped && player.combatTarget === monster.instanceId) ring.enqueue(player.id);
    }
  }

  /**  (combat/targetSelect.ts `runMonsterPass`): each visit's victim runs `_ATTACK_MONSTER_USER`. */
  function monsterPass(): void {
    runMonsterPass(world, (id) => gameData.monsters.get(id), rng, threshold, attackFrom,
      (m) => died.has(m.instanceId), // no HP test either (driven H-hp-*): only a monster killed this tick is skipped
      (m) => endEnslavement(m, gameData), // +0x114 and the lock stay unless an ability-6 slot terminates
      petAttackMonster, dropPrf, huntMonster);
  }

  /**
   * `do_monster_combat`'s `mon->hunting` branch: the way the quarry left this room (world/hunting.ts
   * `huntDirection`), if known: walk it unless `check_monster_confusion` holds the monster; otherwise, unless +0x114 (`friendly`)
   * is set, `attack_monster_monster(mon, hunting)` - the pet's swing (`petAttackMonster`), the quarry in reach or not.
   */
  function huntMonster(hunter: MonsterInstance, template: MonsterTemplate): void {
    const step = huntStep(world, hunter);
    if (step === null) return;
    const say = (room: RoomCoords, text: string) => onEvent({ type: "roomText", playerId: -1, room, text });
    if ("attack" in step) petAttackMonster(hunter, template, step.attack);
    else if (!checkMonsterConfusion(hunter, template, gameData, rng, say)) moveMonsterDll({ world, gameData, rng, send: say }, hunter, step.walk);
  }

  /**
   * 's third leg: the owner fights another monster, so the pet swings at it (`_ATTACK_MONSTER_MONSTER`
   * combat/monsterVsMonster.ts). A kill runs `_CHECK_KILL_MONSTER(victim, -1)` (its death line), the kill line, then
   * `_DISTRIBUTE_EXPERIENCE(-1, exp, -1, victim)` (every player fighting it shares; the killer's share is paid to nobody) and
   * `_KILL_AUTOCOMBAT_AGAINST_MONSTER(victim)` (silent).
   */
  function petAttackMonster(pet: MonsterInstance, template: MonsterTemplate, victimId: number): void {
    const victim = world.getMonster(victimId);
    const victimTemplate = victim ? gameData.monsters.get(victim.templateId) : undefined;
    if (!victim || !victimTemplate || died.has(victimId)) return;
    const swing = attackMonsterMonster(pet, template, victim, victimTemplate, rng, { items: gameData.items, spells: gameData.spells });
    if (!swing?.applied) return;
    const say = (room: RoomCoords, text: string) => onEvent({ type: "roomText", playerId: -1, room, text });
    if (swing.line) say(victim.room, swing.line);
    if (!swing.killed) return;
    died.add(victimId);
    dropPrf(); // `_CHECK_KILL_MONSTER(victim, -1)`: no killer, so CLRPRF (F-312 G-2)
    killMonster(world, victim, victimTemplate, gameData, killStampMinute(clock.now()), { rng });
    const death = monsterKillLines(gameData, victimTemplate, victim.name, undefined).toRoom;
    if (death !== null) say(victim.room, death);
    say(pet.room, swing.killLine!);
    const credit = distributeKillExperience(world, gameData, null, victimId, swing.exp, victim.room);
    for (const q of credit.sharers) {
      onEvent({ type: "xpShare", playerId: q.player.id, xpAwarded: q.refused ? 0 : q.share, xpRefused: q.refused });
    }
    for (const q of credit.casters) {
      onEvent({ type: "xpShare", playerId: q.player.id, xpAwarded: q.refused ? 0 : q.share, xpRefused: q.refused, keepsCombat: true });
    }
    for (const q of world.allPlayers()) {
      if (q.combatTarget === victimId) endAutocombat(world, q); // `_KILL_AUTOCOMBAT_AGAINST_MONSTER(victim)`: slots freed, pool capped
      else if (q.autocombatMonster === victimId) {
        q.combatTarget = null;
        q.autocombatMonster = null;
      }
    }
  }

  function doPlayerAttack(player: Player, monster: MonsterInstance): boolean {
    const monsterTemplate = gameData.monsters.get(monster.templateId);
    const cls = gameData.classes.get(player.classId);
    if (!monsterTemplate || !cls) return false;
    const weaponTemplate = player.weapon ? (gameData.items.get(player.weapon.templateId) ?? null) : null;
    const playerId = player.id;
    let monsterDied = false;
    (() => {
      if (monsterDied || player.combatTarget !== monster.instanceId) return;
      if (swingRefused(player)) {
        // `_ATTACK_USER_MONSTER` 27125-27129 on an autocombat round: `_DISPLAY_AUTOCOMBAT_BROKEN(usr, 0)` (*Combat Off* + the
        // prompt), no swing, no draw, no re-engage. Driven: attack_user_monster.json brk-f1-*. No `kill_autocombat`: the player's
        // other slots stay and each breaks again (with a full pool) or waits (ring-pve.json brk-afraid-*); the record stays.
        slotDropped = true;
        onEvent({ type: "combatBroken", playerId: player.id });
        return;
      }
      // F-122 (leg C): the attack verb `_CMD_ANY_ATTACK` refuses at INITIATION when the
      // player's room is Protected (bit 0x1) and prints the guilt refusal string — see the
      // sourced guard in commands/attack.ts (non-sysop live-confirmed 2026-08-29). So a fight
      // never engages in a Protected room and this per-swing loop should not normally run
      // there. This guard is defense-in-depth for the mid-combat edge (a player who was
      // already engaged and ends up in a Protected room): it silently skips the swing rather
      // than re-emit the refusal every round (vanilla behaviour for that re-entry edge is
      // uncaptured; silent is the conservative choice). No damage, no RNG — byte-exact
      // combat replay is unaffected (no fixture fights in a Protected room). The DLL drops the slot here (no
      // re-queue, no word; driven: ring-pve.json prot-*).
      const playerRoom = world.getRoom(player.room);
      if (playerRoom && protectedOutsideTournament(playerRoom)) {
        slotDropped = true;
        return;
      }
      // F-128: `_ATTACK_USER_MONSTER` sets the engage bit once its room/energy
      // guards pass, before the swings. The latch it feeds is relayed at the END of this
      // ENERGY tick, so the backstab below still reads the PREVIOUS interval's latch.
      // the line before: the target's +0x120 |= 2, which holds its next wander leg (world/wander.ts).
      monster.flags120 = (monster.flags120 ?? 0) | 2;
      markEngaged(player);
      world.monsterSlowPass.update(monster); // its poison and regeneration first, once a SLOW pass
      // `attack_user_monster`'s autocombat round runs `check_confusion` next, after the fought / attacked flags
      // and before `pick_random_attack_move` and the fighters: a confused player loses the round (its one GENRDN(0,100) draw, the
      // lines, `add_delay(1)`), the energy pool is emptied and autocombat stays armed for the next round. No prompt to the player.
      const confused = checkConfusion(player, gameData, rng);
      if (confused.confused) {
        player.energy = 0;
        onEvent({ type: "playerConfused", playerId: player.id, toUser: confused.toUser, text: confused.toRoom[0] });
        return;
      }
      // F-108/F-115: resolve backstab ability ids (116/117/118) over the player's
      // FULL aggregated ability set — race + class + level-gated + worn gear + weapon
      // + active spells — not just weapon+class. accumulateAbilities flattens and sums
      // gatherAbilitySources' AbilityEntry[][] (honouring the max-only 22/105/106 rule),
      // giving the id -> value map buildPlayerFighter reads. When the race is missing
      // (should not happen for a live player), the map is omitted and fighter.ts falls
      // back to the weapon+class sum.
      const race = gameData.races.get(player.raceId);
      const abilityValues = race
        ? userAbilityMap(player, race, cls, gameData, true)
        : undefined;
      const fighterContext = {
        slotValues: heldDynamicMap(player, gameData),
        // F-128/F-116(a): the off-guard latch (combat/offGuard.ts).
        flag6e3: player.offGuard === true,
        // F-116(b): the viewer-relative light `_MOVE_PLAYER_TO_FIGHTER` :25712 reads.
        lightLevel: playerRoom
          ? getLightLevel(player, playerRoom.template, world, gameData)
          : undefined,
        // The fighter walks the weapon + worn slots itself (AC/DR/accuracy/armour type).
        items: gameData.items,
        partyRank: player.partyRank, // player+0x69e, set by commands/party.ts
      };
      const playerFighter = buildPlayerFighter(
        player,
        weaponTemplate,
        cls.combatMultiplier,
        cls,
        abilityValues,
        fighterContext,
      );
      // F-139/F-141: the defender build reads the monster's item/spell abilities and the
      // attacking player's alignment class (`_ATTACK_USER_MONSTER`).
      const monsterDefender = buildMonsterFighter(monster, monsterTemplate, 0, {
        items: gameData.items,
        spells: gameData.spells,
        attackerAlignClass: playerAlignmentClass(player.evilPoints),
      });
      const attackType = effectiveAttackType(player, cls, weaponTemplate, abilityValues); // F-030/F-131
      // F-239: a SMASH-downed target counts down once per round (after both fighters are built); still down
      // the round's first blow reads its penalised AV / DV.
      const down = downAtPlayerRound(monster, monsterDefender);
      // Energy-accumulator swing count (timing-and-ticks.md, oracle-confirmed): spend the
      // carry-over energy pool (regenerated each ENERGY tick by the energyRegen subsystem,
      // which runs first), numSwings = floor(pool / energyCost) capped at MAX_SWINGS. The
      // carryover gives the [2,2,3,2,…] per-round variation the oracle shows.
      roundUnhides(player);
      const cost = playerFighter.energyCost;
      // The fighter is built again after every applied blow, and a backstab is only the first: the later ones roll its
      // bounds with ordinary accuracy, crit and cost, the 10% after a cast included (:907). Driven: background-energy-round.json bs0-carry-*.
      const afterBackstab = { ...fighterContext, attackType: AttackType.Normal, initiatingType: AttackType.Backstab };
      const build = (context: PlayerFighterContext) =>
        buildPlayerFighter(player, weaponTemplate, cls.combatMultiplier, cls, abilityValues, context);
      let context: PlayerFighterContext = fighterContext;
      const laterCost = attackType === AttackType.Backstab ? build(afterBackstab).energyCost : cost;
      const energyFor = (swings: number): number => (swings < 1 ? 0 : cost + (swings - 1) * laterCost);
      const numSwings = laterCost === cost || player.energy < cost
        ? swingCount(player.energy, cost)
        : Math.min(MAX_SWINGS, 1 + swingCount(player.energy - cost, laterCost));
      let builtAlive = player.hp > 0;
      let autoCast = false; // an Auto Use cast ran this round (its `_ENGAGE_AUTOCOMBAT` wrote the spell record)
      let shielded = false; // `local_1b`: a shield hit this round, so `_CHECK_KILL_USER` runs on the swinger
      // `_CHECK_KILL_USER` after a shielded swing: HP < 1 and at or below the threshold kills; a downed swinger
      // above it gets no knock-down line (the shield path has none) and is stopped by the next round's HP test.
      const shieldKill = (): void => {
        if (shielded) clearSearchIfDown(player, world.getRoom(player.room)); // `check_kill_user` clears the search flag at HP <= 0, down or dead
        if (!shielded || player.hp >= 1 || player.hp > threshold) return;
        player.combatTarget = null;
        player.dirty = true;
        onEvent({ type: "playerDeath", playerId: player.id, monsterInstanceId: monster.instanceId, monsterName: monster.name,
          monsterTemplateId: monsterTemplate.id });
      };
      const playerRound = resolveRound(
        playerFighter,
        monsterDefender,
        attackType,
        rng,
        numSwings,
        // F-070: the 48D3 re-lock draw on each swing of 1+ damage that leaves the monster alive (not for group 37);
        // a kill ends the round. An enslaved monster (+0x120 bit 0) draws nothing, and its owner hitting it ends the
        // Enslave (SYS-spells/enslave-consumer).
        {
          hp: monster.hp,
          onRoll: monsterTemplate.group === 37 ? undefined : (roll) => applySwingLock(monsterTemplate, monster, player, roll),
          beforeRoll: () => swingOnEnslaved(monster, player, gameData),
          afterHit: (attack) => {
            const hits = damageShield(monster, gameData, rng);
            if (hits.length === 0) return false;
            attack.shield = hits;
            shielded = true;
            for (const h of hits) player.hp -= h.damage;
            return player.hp < 0; // `local_29`: the round ends after this swing
          },
          afterLock: (attack, dealt, swung) => {
            weaponBranch(player, weaponTemplate, attack, attackType);
            // Auto Use (114): the weapon's casts at the monster, then `check_kill_monster`
            const fx = autoUseCast
              ? autoUseAfterLock({
                  player, monster, weapon: weaponTemplate, attack, roundType: attackType, rng, dealt, swung, cost, laterCost,
                  cast: (spellId) => {
                    autoCast = true;
                    (attack.castText ??= []).push(...autoUseCast(player, monster.instanceId, spellId));
                  },
                  // dead = the cast's own pipeline removed it (no-finding: every damaging handler runs its kill epilogue,
                  // castMonsterTarget.ts `killed()`, and a heal cannot take a live monster to 0, so `check_kill_monster` here never
                  // finds one at 0 or below still standing)
                  checkKill: () => !world.getMonster(monster.instanceId) || monster.hp <= 0,
                  rebuildDefender: () => buildMonsterFighter(monster, monsterTemplate, 0, {
                    items: gameData.items, spells: gameData.spells, attackerAlignClass: playerAlignmentClass(player.evilPoints),
                  }),
                })
              : undefined;
            // F-239: the knock-down test closes the blow's branch (after the weapon and the shield kill test)
            if (!fx?.killed && smashKnockDown(player, monster, monsterTemplate, attackType)) attack.smashed = true;
            return fx;
          },
          firstDefender: down.firstDefender,
          // the per-swing rebuild: the shield and the Steal HP heal change HP mid-round, HP crossing 0 (fighter.ts HP > 0 bonus)
          rebuild: () => {
            const decays = attackType === AttackType.Backstab && context !== afterBackstab;
            if (!decays && player.hp > 0 === builtAlive) return undefined;
            if (decays) context = afterBackstab;
            builtAlive = player.hp > 0;
            return build(context);
          },
        },
      );
      if (down.rose) playerRound.rose = true;
      monster.hp -= playerRound.totalDamage;
      // `field_ba -= cost` per APPLIED swing: a kill ends the round before the rest are paid for (driven
      // attack_user_monster.json xp-*, a first-swing kill keeps 1000 - 281)
      player.energy = Math.max(0, player.energy - energyFor(playerRound.attacks.length));

      // F-108 engagement-level backstab decay (`_CLEAR_BACKSTAB_ATTACK_TYPE`,
      // `_ATTACK_USER_MONSTER` applied==4→5): the type-4 substitution is
      // spent on the FIRST swing of the engagement. resolveRound already reverted
      // swings 2+ WITHIN this round; clear the commanded type so every LATER round is
      // an ordinary attack (effectiveAttackType re-derives it — Normal fist / martial /
      // weapon). A no-op for non-backstab rounds.
      if (attackType === AttackType.Backstab) {
        player.attackType = AttackType.Normal;
      }

      onEvent({
        type: "playerAttack",
        playerId: player.id,
        monsterInstanceId: monster.instanceId,
        monsterName: monster.name,
        monsterTemplateId: monsterTemplate.id,
        round: playerRound,
      });

      if (playerRound.castKilled) {
        // An Auto Use cast killed it: the cast's own pipeline paid the experience and ended everyone's autocombat against it;
        // `attack_user_monster` only sets `done` and skips its closing re-engage.
        monsterDied = true;
        shieldKill();
        return;
      }
      // the round's closing `engage_autocombat(usr, -1, monster, 0, 0)` puts back the melee record a cast's tail
      // `_ENGAGE_AUTOCOMBAT(..., 1, spell)` wrote (the swinger still alive; a shield death skips it, the death clears the record)
      if (autoCast && !playerRound.broken && player.combatRecord?.spell !== undefined) {
        const { spell: _spell, ...melee } = player.combatRecord;
        player.combatRecord = melee;
      }
      if (playerRound.killed) {
        monsterDied = true;
        // F-084: the kill stamp, the loot transfer and the removal are the SHARED death
        // path (`_CHECK_KILL_MONSTER`), not combat's own — the medium-tier reaper runs
        // the identical routine with no killer. XP stays HERE on purpose: the DLL awards
        // it in `_DISTRIBUTE_EXPERIENCE`, which the caller invokes afterwards and which
        // the killerless path calls with -1: the fighters share, the killer slot is paid to nobody (creditReapedMonster).
        // `_DISTRIBUTE_EXPERIENCE` (combat/killCredit.ts), awarded before the death pipeline as the engine always has.
        // F-223: the exp is the defender fighter's words [4],[5] = LXMUL(instance +0x8, +0x10e) = ExpMulti x Experience (both
        // copied from the template at spawn; `_MOVE_MONSTER_TO_FIGHTER`): the instance's copies, not the template a live
        // publish may have changed since (SYS-platform-beta/editor-live-melee-kill-exp-instance). Driven:
        // attack_user_monster.json xp-* (combat/enslaveDraws.drivenTrace.test.ts), attack_monster_monster.json.
        const credit = distributeKillExperience(world, gameData, player, monster.instanceId, instanceKillExp(monster, monsterTemplate));
        killAutocombatAgainstMonster(world, monster.instanceId); // after the share (which ended the killer's and sharers')
        const share = credit.killer.share;
        const xpRefused = credit.killer.refused;
        player.combatTarget = null;
        const death = killMonster(
          world, monster, monsterTemplate, gameData, killStampMinute(clock.now()), { rng },
        );

        onEvent({
          type: "monsterDeath",
          playerId: player.id,
          monsterInstanceId: monster.instanceId,
          monsterName: monster.name,
          monsterTemplateId: monsterTemplate.id,
          xpAwarded: xpRefused ? 0 : share,
          xpRefused,
          droppedCurrency: death.droppedCurrency,
        });
        for (const q of credit.sharers) {
          onEvent({ type: "xpShare", playerId: q.player.id, xpAwarded: q.refused ? 0 : q.share, xpRefused: q.refused });
        }
        for (const q of credit.casters) {
          onEvent({ type: "xpShare", playerId: q.player.id, xpAwarded: q.refused ? 0 : q.share, xpRefused: q.refused, keepsCombat: true });
        }
        shieldKill();
        return;
      }
      shieldKill();
      // The shield took the swinger below 0 HP (`local_29`): the loop exits at its top, so no trailing 21D7 and no phantom.
      if (playerRound.broken) return;

      // F-073: phantom energy-swing. The DLL's player swing loop
      // (`_ATTACK_USER_MONSTER`, runtime seg 0009) calls `_CALCULATE_ATTACK` at the
      // TOP of each iteration — drawing descriptor 21D7 + hit 1E44 + crit 1FD8 +
      // damage 2059 — BEFORE the energy check (`field_ba < energyCost`, decompile
      // line 27409), and RETURNS before applying when energy runs out. So an
      // ENERGY-terminated round (numSwings < MAX_SWINGS) that leaves the monster
      // alive rolls ONE extra full swing: no damage applied, no whap, and NO trailing
      // 48D3 morale. The engine draws+discards it for RNG-stream alignment (like the
      // F-065 descriptor / F-069 morale). NO phantom on a KILL round (the DLL exits on
      // `_CHECK_KILL_MONSTER` first — the `monster.hp <= 0` return above). At the MAX_SWINGS cap
      // only the trailing descriptor is drawn (F-222, `roundTailDraws`). Confirmed
      // byte-exact by club-vs-dummy-e2e (F-073, docs/mechanics/combat-rng-draw-order.md).
      // P5.1: the whole phantom swing is an alignment-only construct — it applies
      // no damage and emits no event, existing only to consume the DLL's extra
      // top-of-loop draws for byte-exact replay. Skip it entirely on the playable
      // path (alignment === false).
      if (rng.alignment !== false) {
        roundTailDraws(rng, playerRound.swings ?? numSwings, () => {
          // F-108: the phantom is swing N+1, past the first, so a backstab round has
          // already decayed to type 5 by here — draw it as Normal for stream alignment.
          // F-155: `_ATTACK_USER_MONSTER` rebuilds the fighters after every applied swing
          // and after a backstab swing the globals are 0000=4 / 0002=5: the
          // phantom rolls the type-5 hit curve with ordinary accuracy and crit, but the
          // type-4 damage bounds (live: 2059 drew (0,16), not the weapon's (0,7)).
          const phantomType = attackType === AttackType.Backstab ? AttackType.Normal : attackType;
          const phantomFighter =
            attackType === AttackType.Backstab
              ? buildPlayerFighter(player, weaponTemplate, cls.combatMultiplier, cls, abilityValues, {
                  ...fighterContext,
                  attackType: AttackType.Normal,
                  initiatingType: AttackType.Backstab,
                })
              : (playerRound.attacker ?? playerFighter);
          // with no applied blow before it the phantom is the round's first, so it reads a downed target's penalised words
          const phantomDefender = numSwings === 0 ? (down.firstDefender ?? monsterDefender) : (playerRound.defender ?? monsterDefender);
          resolveAttack(phantomFighter, phantomDefender, phantomType, rng); // hit/crit/damage, discarded
        });
      }
    })();
    return monsterDied;
  }

  function cleanup(): void {
    closeRound(world.allPlayers());
    for (const player of world.allPlayers()) {
      if (player.combatTarget === null || player.combatTarget === NO_TARGET_RECORD) continue;
      const target = world.getMonster(player.combatTarget);
      if (!target) player.combatTarget = null; // validate_auto_combat tests the record, not the monster's HP
    }
  }

  return {
    name: "combat",
    cadence: 1,
    update(tick: number) {
      // Rounds run only on the 5 s ENERGY tick: an engage zeroes the player's energy (and a full monster's) and waits for
      // `_BACKGROUND_ENERGY` to refill both before the round (attack_user_monster
      // background_energy; live: fixtures/combat/engage-first-round.json, the monster swings in the first round).
      const isRoundTick = tick % 5 === 0;
      if (!isRoundTick) return;

      died.clear();

      // Between rounds (typed commands): a player out of combat has had `_KILL_AUTOCOMBAT` (its slots freed); a typed engage since
      // its slots were queued (engageSeq) is a kill + one fresh slot at the tail, in engage order (`_CMD_ANY_ATTACK` / `_CMD_CAST`
      // break the fight first). A fighter with a record but no slot is appended (a typed engage outside a round).
      for (const id of [...ring.seq.keys()]) {
        const p = world.getPlayer(id);
        if (!p || p.combatTarget === null) ring.kill(id);
      }
      const joining = world.allPlayers()
        .filter((p) => p.combatTarget !== null && (ring.seq.get(p.id) !== p.engageSeq || !ring.has(p.id)))
        .sort((a, b) => (a.engageSeq ?? 0) - (b.engageSeq ?? 0));
      for (const p of joining) {
        ring.kill(p.id);
        ring.enqueue(p.id);
        ring.seq.set(p.id, p.engageSeq);
      }

      /** A slot's player still fighting: a spell / player record, or a monster that exists. */
      const fights = (p: Player | undefined): p is Player => {
        if (!p || p.combatTarget === null) return false;
        if (p.combatTarget === NO_TARGET_RECORD) return true; // a no-target or player-target record casts / swings on the ENERGY tick only
        return !!world.getMonster(p.combatTarget);
      };
      const monsterWork = (): boolean =>
        world.playersInOnlineOrder().some((u) =>
          world.monstersInRoom(u.room).some((m) => {
            // no HP test: a monster a damage shield left at 0 or below keeps visiting (driven H-hp-* rows)
            const t = gameData.monsters.get(m.templateId);
            return !!t && (m.aggroTarget !== null || (m.hunting ?? 0) !== 0 || t.group === 5 || !AGGRO_ALIGN_SKIP.has(t.alignment)); // +0x88: the hunting branch visits it
          }),
        );
      // F-074(b): the ORDER coin, one per ENERGY pass (offset 0006:044D): < 60 runs the players' autocombat
      // (_DO_AUTOCOMBAT) first, else the monster pass first. `_BACKGROUND_ENERGY` draws it on every
      // ENERGY tick, combat or not (live: the reselect capture's 5.2 s pass, before the summon, drew it with
      // nothing to fight).
      const hasWork = ring.entries().some((id) => id >= 0 && fights(world.getPlayer(id))) || monsterWork();
      // The round's backstabs come before it.
      backstabPass();
      const playerFirst = genrnd(rng, 0, 100) < 60;
      if (!hasWork) {
        cleanup();
        return;
      }
      if (playerFirst) {
        playerPass();
        monsterPass();
      } else {
        monsterPass();
        playerPass();
      }
      cleanup();
    },
    playerPass,
  };
}
