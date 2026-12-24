/**
 * Player background-tick subsystems (P5.2) — extracted verbatim from
 * `net/server.ts`. These are the per-player periodic updates (HP/SP regen,
 * resting/meditate fast-regen, energy carryover, medium-tick light/encumbrance,
 * incapacitated bleed/recovery — the latter now inside the SLOW tick, SYS-regen/bleed-cadence). Each is a free `Subsystem` factory over a small
 * `PlayerTickDeps` seam, so they are testable with a plain deps object — no
 * `GameServer` or WebSocket required. The server keeps thin `createXSubsystem`
 * wrappers that supply the deps, so `index.ts`/the harness register them
 * unchanged. Behaviour is identical (`this.*` → `deps.*`); F-### citations original.
 */
import { boostedRegen, everydayRate } from "./liveEvents.js";
import { clearDragSlotOnly } from "../player/dragState.js";
import { CastingType, DEFAULT_DEATH_THRESHOLD } from "../types/common.js";
import { deathThresholdIn } from "./colliseum.js";
import { roomKey, type GameData } from "../types/templates.js";
import type { Player } from "../types/player.js";
import type { Subsystem } from "../loop.js";
import type { WorldState } from "./state.js";
import type { Session } from "../net/session.js";
import { hpRegen, restHpRegen, spRegen } from "../player/formulas.js";
import { getAbility } from "../player/abilities.js";
import { dynamicAbilityMap, updateDynamicStats } from "../player/stats.js";

/** Accumulated HPRegen (123) / ManaRgn (145) — the DLL's player[0x7ba] / [0x7bc]. */
function regenModifiers(player: Player, gameData: GameData): { hp: number; sp: number } {
  // The stored healrate / manarate: the slow pass reads them before its own `update_dynamic_stats` (:1754).
  const ab = dynamicAbilityMap(player, gameData, false);
  return { hp: getAbility(ab, 123), sp: getAbility(ab, 145) };
}
import { consecutiveMovesAfterTick } from "../commands/move.js";
import { givenName } from "../player/names.js";
import { knockDownLine } from "../combat/monsterHitSpell.js";
import { NO_TARGET_RECORD, insideAutocombat, killAutocombat } from "../player/autocombat.js";
import { releaseItem } from "./itemLimits.js";
import { clearSearchFlags } from "./hiddenSearch.js";
import { HUNGER_FULL } from "../commands/consume.js";
import { LINE_CLEAR } from "../commands/colors.js";
import { substituteMessage } from "../data/messages.js";
import { dllLine } from "../originals/text.js";
import { s16, s16Biased } from "../util/int16.js";

/** Server collaborators the tick subsystems reach for session output + death. */
export interface PlayerTickDeps {
  /** `stop_following(unum, -1)` (commands/party.ts `stopFollowing(io, p, null)`): `check_kill_user` at HP <= 0 breaks the party up. */
  disbandParty?: (player: Player) => void;
  world: WorldState;
  gameData: GameData;
  getSession(playerId: number): Session | undefined;
  broadcastToRoom(player: Player, text: string, excludeSelf?: boolean): void;
  executePlayerDeath(session: Session, cause?: string): void;
  /** `_MEDIUM_UPDATE_CHARACTER`'s room cast on an online player (quests/host.ts `mediumRoomCast`). */
  roomCast?(player: Player): void;
}

/** The stat that drives SP regen for a class's casting type (pure). */
export function getRegenStat(player: { stats: { int: number; wil: number; chr: number } }, castingType: CastingType): number {
  switch (castingType) {
    case CastingType.IntPrimary:
      return player.stats.int;
    case CastingType.WilPrimary:
      return player.stats.wil;
    case CastingType.IntWilBalanced:
      return Math.floor((player.stats.int + player.stats.wil) / 2);
    case CastingType.ChrPrimary:
      return player.stats.chr;
    default:
      return 0;
  }
}

/** DLL string, sent when a meditate tick ends meditation (read at use: the text is installed at boot). */
export function meditateEndText(): string {
  return dllLine("1130:187e");
}

/** Class fields the regen formulas read (DLL class record 0x40 / 0x42). */
export interface RegenClass {
  castingType: number;
  spellMultiplier: number;
}

/** Player fields the SLOW/FAST regen ticks read + write (DLL player-struct offsets). */
export interface RegenState {
  level: number;
  stats: { hea: number; int: number; wil: number; chr: number };
  hp: number; // 0xb0
  maxHp: number; // 0xae
  sp: number; // 0x5f7
  maxSp: number; // 0x5f5
  aided: boolean; // 0x69b
  poison?: number; // 0xbe (signed): the slow tick's HP loss
}

/** The slow tick's poison line: PRF (line erase + the 0;33 spinner) then (read at use). */
export function poisonTickText(): string {
  return `\x1b[0;33m${dllLine("1130:175d")}\x1b[0m`;
}

/**
 * The hp >= 1 HP branch of `_SLOW_UPDATE_CHARACTER` (asm): entered whenever
 * hp != maxHp; adds only if hp < maxHp, then clamps hp > maxHp to maxHp — so an over-max HP (e.g.
 * after a max-HP drop) is CLAMPED on the slow tick. Clears the aided flag (0x69b) once hp > 0.
 * Returns whether the branch ran (the DLL's `bVar1`).
 */
function slowHpRegen(p: RegenState, mod: { hp: number; boost?: number }): boolean {
  if (p.hp === p.maxHp) return false;
  const amount = boostedRegen(hpRegen(p.level, p.stats.hea, mod.hp), mod.boost ?? 1); // D-033: an event's regen boost (x1 = vanilla)
  if (p.hp < p.maxHp) p.hp += amount;
  if (p.hp > p.maxHp) p.hp = p.maxHp;
  if (p.hp > 0) p.aided = false;
  return true;
}

/**
 * The SP branch of `_SLOW_UPDATE_CHARACTER` (asm) — OUTSIDE the HP if/else chain, so
 * it runs for every survivor of the tick regardless of which HP branch fired. Entered when
 * sp < maxSp (unsigned); an absent class record adds a flat +1 (asm 1e15, no prompt); otherwise adds
 * `spRegen` (may be 0 or negative), floors at 0, caps at maxSp. An over-max SP is left alone.
 */
function slowSpRegen(p: RegenState, cls: RegenClass | undefined, mod: { sp: number; boost?: number }): boolean {
  if (!(p.sp < p.maxSp)) return false;
  if (!cls) {
    p.sp += 1;
    return false;
  }
  const ct = cls.castingType as CastingType;
  p.sp += boostedRegen(spRegen(ct, p.level, getRegenStat(p, ct), cls.spellMultiplier, mod.sp), mod.boost ?? 1); // D-033
  if (p.sp < 0) p.sp = 0;
  if (p.sp > p.maxSp) p.sp = p.maxSp;
  return true;
}

/**
 * One SLOW-tick HP/SP regen step — the regen half of `_SLOW_UPDATE_CHARACTER` (asm)
 * hp >= 1 only: at hp < 1 the DLL takes the bleed/aid ladder instead ({@link slowTickStep}); this
 * helper then regens SP only. Mutates `p`; returns whether the DLL would re-prompt (its `bVar1`).
 * Byte-exact vs the dll-driver truth table `regen-slow-tick.csv` (regenRateTable.test.ts,
 * SYS-regen/rate-table).
 */
export function slowRegenStep(p: RegenState, cls: RegenClass | undefined, mod: { hp: number; sp: number; boost?: number }): boolean {
  let changed = false;
  if (p.hp > 0) changed = slowHpRegen(p, mod);
  changed = slowSpRegen(p, cls, mod) || changed;
  return changed;
}

/**
 * The hp < 1 bleed / aided-recovery ladder of `_SLOW_UPDATE_CHARACTER` (driven
 * `regen-slow-extras.csv`). It runs ONLY inside the 30 s SLOW tick — no other DLL site decrements
 * HP at hp < 1 (the 20538 `_CHECK_KILL_USER` is the medium-tick spell loop) — and has NO combat guard:
 *  - not aided (player[0x69b] == 0): hp -= 1, then `_CHECK_KILL_USER` => dead once hp <= threshold
 *    (= NUMOPT(0x24), -200 here)
 *  - aided: hp += 1 with NO kill check and the aided flag left SET (it is cleared by the next HP
 *    regen/rest step once hp > 0, not here).
 * Returns null when hp >= 1 (the regen branch applies instead).
 */
export function bleedStep(p: { hp: number; aided: boolean }, deathThreshold: number): { killed: boolean } | null {
  if (p.hp > 0) return null;
  if (!p.aided) {
    p.hp -= 1;
    return { killed: p.hp <= deathThreshold };
  }
  p.hp += 1;
  return { killed: false };
}

/**
 * ONE player's SLOW tick after the consecutive-move reset — `_SLOW_UPDATE_CHARACTER` in DLL
 * order: [poison, below] -> bleed/aid ladder OR hp>=1 HP regen (an if/else chain: a tick that bled or
 * recovered does NOT also regen HP) -> SP regen (outside the chain). `killed` = the DLL returns right
 * after `_CHECK_KILL_USER` (no SP regen, no prompt). `changed` = its `bVar1` (re-prompt).
 *
 * Work in the DLL slow tick that is NOT modelled here, and why (each driven in regen-slow-extras.csv):
 *  - player[0xce]/[0xd0] -= 1: no-finding: dormant counters — the only writers are `_CREATE_PLAYER`
 *    (init 1000), `_CMD_EAT` / `_CMD_DRINK` (+1 when the item has no use-effect
 *    67843) and this decrement; NO reader anywhere in the DLL, so nothing observable depends on them.
 *  - player[0x6f3] += 1 (half-minutes since the last nightly cleanup) IS modelled, in
 *    {@link createRegenSubsystem} after this step (`halfMinutes`); its nightly consumer is world/nightlyCleanup.ts.
 *    Its other readers `_DISPLAY_PROFILE`, `_CAN_USER_CHANGE_RACE`, `_ONE_TIME_RACE_CHANGE`,
 *    `_DEDUCT_EXEMPT_CREDITS` are not: SYS-regen/session-play-minutes.
 *  - credit block (GAMCRD billing: NUMOPT(4) = 60 in this install, `OTSTCRD` fails => logoff): not built —
 *    the engine has no billing, so the check always passes (D-006 / ADR-0008, SYS-regen/credit-block).
 *  - `_DECREMENT_EVIL_TIMERS` (a DS linked list, not player fields) IS modelled, in {@link createRegenSubsystem}
 *    (combat/evilTimers.ts).
 *  - `_GET_LEGAL_LEVEL` (result discarded): no-finding: no observable effect on this tick. `_UPDATE_DYNAMIC_STATS` (left
 *    max HP/SP alone in every driven row) runs in {@link createRegenSubsystem}: it ends a quest grant's hold (holdDynamicSources).
 */

export function slowTickStep(
  p: RegenState,
  cls: RegenClass | undefined,
  /** `boost`: D-033, the running events' regen boost (absent = 1 = vanilla). */
  mod: { hp: number; sp: number; boost?: number },
  deathThreshold: number,
): {
  changed: boolean; killed: boolean; ill?: boolean; knockedDown?: boolean; knockHp?: number; releasedDrag?: boolean;
  /** What did the kill (death-history cause): the poison's hit, or the bleed after it (a poisoned player can still bleed out). */
  killedBy?: "poison" | "bleed";
} {
  let changed = false;
  let ill: boolean | undefined;
  let knockedDown: boolean | undefined;
  let releasedDrag: boolean | undefined;
  let knockHp: number | undefined;
  // Poison:, hp -= 0xbe, the knock-down when HP went from above 0 to BELOW 0
  // (strict: 0 is not), then `_CHECK_KILL_USER`. Poison is not decremented here. The bleed/regen chain still
  // runs after it in the same tick (driven: regen-slow-extras.csv sweep F).
  const poison = p.poison ?? 0;
  if (poison > 0) {
    ill = true;
    changed = true;
    const before = p.hp;
    p.hp = s16Biased(p.hp - poison); // the HP word is 16-bit (driven: w-hp-32000-p32767 wraps to 771)
    if (before > 0 && p.hp < 0) {
      knockedDown = true;
      knockHp = p.hp; // `knock_out_user` prompts at this HP, before the bleed below (TELL_PROMPT)
    }
    if (p.hp <= deathThreshold) return { changed: true, killed: true, ill, knockedDown, knockHp, killedBy: "poison" };
    // `_CHECK_KILL_USER` below 1 HP and above the threshold ends with `+0x6e6 = -1`: the drag target is dropped
    if (p.hp < 1) releasedDrag = true;
  }
  const bleed = bleedStep(p, deathThreshold);
  if (bleed) {
    if (bleed.killed) return { changed: true, killed: true, ill, knockedDown, knockHp, killedBy: "bleed" };
    if (!p.aided && p.hp < 1) releasedDrag = true; // the unaided bleed asks `_CHECK_KILL_USER` too; the aided +1 does not
    changed = true;
  } else {
    changed = slowHpRegen(p, mod) || changed;
  }
  changed = slowSpRegen(p, cls, mod) || changed;
  return { changed, killed: false, ill, knockedDown, knockHp, releasedDrag };
}

/**
 * One FAST-tick resting step — DLL `_FAST_UPDATE_CHARACTER` (asm). While the
 * rest flag (0x6e3 & 4) is set the byte counter 0x79a increments EVERY fast tick (even at
 * full HP); on the 21st (> 0x14) it resets and, if hp != maxHp, adds base x3 scaled by the
 * HPRegen (0x7ba) modifier ({@link restHpRegen}), clamping to maxHp. Returns the new counter
 * and whether it fired (the DLL re-prompts on every firing).
 */
export function restHpStep(p: RegenState, counter: number, hpMod: number, boost = 1): { counter: number; fired: boolean } {
  const next = (counter + 1) & 0xff;
  if (next <= 20) return { counter: next, fired: false };
  if (p.hp !== p.maxHp) {
    const amount = boostedRegen(restHpRegen(p.level, p.stats.hea, hpMod), boost); // D-033
    if (p.hp < p.maxHp) p.hp += amount;
    if (p.hp > p.maxHp) p.hp = p.maxHp;
    if (p.hp > 0) p.aided = false;
  }
  return { counter: 0, fired: true };
}

/**
 * One FAST-tick meditate step — DLL `_FAST_UPDATE_CHARACTER` (asm). The byte
 * counter 0x7cd increments every fast tick while meditating (0x7af & 1); on the 15th (> 0xe)
 * it resets and: if sp < maxSp, adds `spRegen` with NO ManaRgn modifier (0x7bc is not read
 * here), floor 0 / cap maxSp (absent class record: no add). Then, if sp >= maxSp — including
 * when SP was ALREADY full on arrival, or the regen was 0 — sp = maxSp and meditation ENDS
 * (flag 0x100 cleared + the meditate-end message line 1).
 */
export function meditateSpStep(
  p: RegenState,
  cls: RegenClass | undefined,
  counter: number,
  /** D-033: the running events' regen boost (1 = vanilla). */
  boost = 1,
): { counter: number; fired: boolean; ended: boolean } {
  const next = (counter + 1) & 0xff;
  if (next <= 14) return { counter: next, fired: false, ended: false };
  if (p.sp < p.maxSp && cls) {
    const ct = cls.castingType as CastingType;
    p.sp += boostedRegen(spRegen(ct, p.level, getRegenStat(p, ct), cls.spellMultiplier, 0), boost); // D-033
    if (p.sp < 0) p.sp = 0;
    if (p.sp > p.maxSp) p.sp = p.maxSp;
  }
  if (p.sp >= p.maxSp) {
    p.sp = p.maxSp;
    return { counter: 0, fired: true, ended: true };
  }
  return { counter: 0, fired: true, ended: false };
}

/**
 * SLOW tick (cadence 30) — `_SLOW_UPDATE_CHARACTERS` -> `_SLOW_UPDATE_CHARACTER`, per
 * player: zero the consecutive-move counter, then {@link slowTickStep} (bleed/aid ladder OR HP regen, then
 * SP regen; one re-prompt if anything changed). A bleed that reaches the death threshold runs the engine's
 * death pipeline instead (the DLL returns from the tick right after `_CHECK_KILL_USER`).
 * SYS-regen/bleed-cadence: the ladder used to be its own 5 s subsystem. `deathThreshold` = DLL
 * (NUMOPT(0x24)).
 */
export function createRegenSubsystem(deps: PlayerTickDeps, deathThreshold = DEFAULT_DEATH_THRESHOLD): Subsystem {
  return {
    name: "regen",
    cadence: 30,
    update: () => {
      const threshold = deathThreshold;
      for (const player of deps.world.playersInChannelOrder()) {
        // DLL `_SLOW_UPDATE_CHARACTER` :20165 — first act: zero the consecutive-move counter.
        player.consecutiveMoves = consecutiveMovesAfterTick("slow", player.encumbrance, player.consecutiveMoves);
        // :20167 `_DECREMENT_EVIL_TIMERS(usrnum)`: this player's evil timers lose a tick (combat/evilTimers.ts).
        deps.world.evilTimers?.decrement(player.id); // optional: the regen tests pass a stub world
        // slow_update_character: `plr->hunger--; plr->thirst--;` (+0xce / +0xd0; nothing in 1.11p reads them: SYS-item-activation/satiation-counters)
        player.hunger = s16Biased((player.hunger ?? HUNGER_FULL) - 1);
        player.thirst = s16Biased((player.thirst ?? HUNGER_FULL) - 1);
        // No gate on HP <= threshold: a room cast takes HP past it without `_CHECK_KILL_USER`, and this tick's bleed
        // check is what kills (F-195, live partyhangup.json: Hcombattwo seared to -368, at
        // the next SLOW tick).
        const session = deps.getSession(player.id);
        const mod = { ...regenModifiers(player, deps.gameData), boost: regenBoostOf(deps) };
        const { changed, killed, ill, knockedDown, knockHp, releasedDrag, killedBy } = slowTickStep(player, deps.gameData.classes.get(player.classId), mod, deathThresholdIn(deps.world, player, threshold));
        if (ill && session) session.sendText(poisonTickText());
        // `check_kill_user` after the poison and the unaided bleed clears the search flag at HP <= 0, down or dead
        if ((releasedDrag || killed) && player.searched) clearSearchFlags(player, deps.world.getRoom(player.room));
        if (releasedDrag) clearDragSlotOnly(player); // `dragging = -1`: the slot, not the bit (driven knock_out_monster.json down-*)
        if (knockedDown) {
          // the queued move (+0x6e4) and the drag (+0x6e6, 0x6e2 & 2) are dropped
          // resting (0x6e2 & 0x400) and meditating (0x7ae & 0x100) end, then the line to the whole room with TELL_PROMPT
          // the victim's prompt shows the HP after the poison, before the bleed (live s178 bootdeath.json).
          player.pendingMove = null;
          player.dragging = null;
          player.dragBitOnly = false;
          player.resting = false;
          player.meditating = false;
          const line = knockDownLine(player);
          session?.sendText(line);
          if (knockHp !== undefined) session?.sendPromptFor({ ...player, hp: knockHp });
          deps.broadcastToRoom(player, line, true);
        }
        // ... and `stop_following(unum, -1)`: his party breaks up, before any kill line (SYS-death-respawn/downed-slot-clear-callers)
        if (releasedDrag || killed) deps.disbandParty?.(player);
        if (killed) {
          player.combatTarget = null;
          player.dirty = true;
          if (session) {
            session.sendText(`\x1b[1;31;40m${dllLine("1118:113c")}`);
            deps.broadcastToRoom(player, `\x1b[1;31;40m\r\n${dllLine("1118:116e", givenName(player)).slice(1)}`, true);
            deps.executePlayerDeath(session, killedBy === "poison" ? "Poison" : "Bled to death");
          }
          continue;
        }
        // `update_dynamic_stats` after the HP/SP work (a killed player returned above): a held grant lands here.
        updateDynamicStats(player, deps.gameData);
        // DLL `field_6f3 += 1`, after the HP/SP work and only when `_CHECK_KILL_USER` did not
        // return (a killed player skips it, above). Signed 16-bit in the record.
        // Not marked dirty: the save pass and every leave path (quit/hangup/death/stop) save regardless of `dirty`.
        player.halfMinutes = s16((player.halfMinutes ?? 0) + 1);
        if (changed && session) {
          session.sendPrompt();
        }
      }
    },
  };
}

// DLL _FAST_UPDATE_CHARACTER: resting = HP fast regen, meditating = SP fast regen.
// HP every 21 fast ticks (3x multiplier), SP every 15.
// These are IN ADDITION to the normal slow-tick regen above.
// SP regen flag (player[0x7af] bit 0x01) IS the meditate flag (player[0x7ae] |= 0x100)
// due to little-endian addressing. Resolved: resting ≠ SP regen.

/**
 * One player's rest and meditation work of the FAST tick (rest regen + prompt redraw, :2150 meditation). It runs inside
 * that player's own fast pass (`GameServer.createActionDelaySubsystem`, SYS-action-delay/kick-order-residuals): after the follower poll,
 * before the delay / move / typed-ahead work, as `fast_update_character` orders them.
 */
/** D-033 / D-038: the everyday regen rate times the running events' boost; the regen tests pass a stub world without either (1 = vanilla). */
function regenBoostOf(deps: PlayerTickDeps): number {
  return everydayRate(deps.world, "regenMultiplier");
}

export function restingRegenStep(deps: PlayerTickDeps, player: Player): void {
  const isResting = player.resting;
  const isMeditating = player.meditating;

  if (!isResting && !isMeditating) return;

  const session = deps.getSession(player.id);

  if (isResting) {
    const mod = regenModifiers(player, deps.gameData);
    const r = restHpStep(player, player.restTick ?? 0, mod.hp, regenBoostOf(deps));
    player.restTick = r.counter;
    // each firing block redraws the prompt itself (the meditation block below does its own: two prompts in one second)
    if (r.fired && session) session.sendPrompt();
  }

  if (isMeditating) {
    const cls = deps.gameData.classes.get(player.classId);
    const r = meditateSpStep(player, cls, player.medTick ?? 0, regenBoostOf(deps));
    player.medTick = r.counter;
    if (r.ended) {
      // DLL -2a5d: clears flag 0x0100 at player[0x7ae], then PRF
      // (the in-place line-clear prefix, modelled by the open SYS-statline item) +
      // PRF — a hardcoded DLL string, NOT message 2298 (which no DLL code
      // path references; the old line 1 was a misattribution).
      player.meditating = false;
      if (session) {
        session.sendText(meditateEndText());
      }
    }
    if (r.fired && session) session.sendPrompt();
  }
  // `sesstime` (+0x6f3, halfMinutes) is the SLOW pass's alone (createRegenSubsystem); the fast cycle never counts it.
}

/**
 * `_VALIDATE_AUTO_COMBAT` (`validate_auto_combat`), every ENERGY tick, inside autocombat only.
 * Player target: a target in another room sets +0x6e2 & 0x200 and zeroes +0x70c (only when the bit was clear), the same room
 * clears the bit. no-finding: a target no longer in the world leaves the bit as it was; the tick's in-game check
 * (`_DO_AUTOCOMBAT_FOR_USER`) breaks that record before any cast.
 * Monster target: a record monster that is gone or in another room ends the fight, `_KILL_AUTOCOMBAT(usr, 1)` then
 * `_DISPLAY_AUTOCOMBAT_BROKEN(usr, 0)` (*Combat Off* + prompt). A no-target spell record (+2 == -1) is not tested.
 */
function validateAutoCombat(world: WorldState, player: Player, session: Session | undefined): void {
  if (!insideAutocombat(player)) return;
  if (player.autocombatPlayer != null) {
    const t = world.getPlayer(player.autocombatPlayer);
    if (!t) return;
    if (roomKey(t.room) === roomKey(player.room)) {
      player.autocombatTargetAway = false;
    } else if (!player.autocombatTargetAway) {
      player.autocombatTargetAway = true;
      player.autocombatAwayCount = 0;
    }
    return;
  }
  const id = player.combatTarget;
  if (id === null || id === NO_TARGET_RECORD) return;
  const m = world.getMonster(id);
  if (m && roomKey(m.room) === roomKey(player.room)) return;
  killAutocombat(player);
  session?.sendText(`\x1b[0;33m${dllLine("1188:484")}`);
  session?.sendPrompt();
}

// DLL _BACKGROUND_ENERGY / _ENERGY_UPDATE_CHARACTER: every 5 ticks,
// add maxEnergy to current energy. Cap at maxEnergy when not in combat.
export function createEnergyRegenSubsystem(deps: PlayerTickDeps): Subsystem {
  return {
    name: "energyRegen",
    cadence: 5,
    update: () => {
      // `background_energy` walks channels 0..nterms-1 (SYS-action-delay/session-order): validateAutoCombat
      // below can print, so the visit order shows when two players' lines interleave.
      for (const player of deps.world.playersInChannelOrder()) {
        player.movedSinceTick = false; // `_ENERGY_UPDATE_CHARACTER` 0x6e2 &= ~0x40
        // no refill for a player at its maximum with `_VALIDATE_AUTO_COMBAT`'s away bit set
        if (player.energy < player.maxEnergy || !player.autocombatTargetAway) {
          player.energy += player.maxEnergy;
          if (!insideAutocombat(player) && player.energy > player.maxEnergy) {
            player.energy = player.maxEnergy;
          }
        }
        // F-097: grant the per-round cast allowance every ENERGY tick. The DLL
        // `_BACKGROUND_ENERGY` sets player+0x6ed bit 0x04 unconditionally for every
        // connected player on this same tick (re-analyst
        // 2026-09-17); a known+affordable `cast`/`invoke` consumes it, so exactly one
        // cast lands per ENERGY round and further attempts refuse until the next tick.
        player.castAvailableThisRound = true;
        // DLL `_ENERGY_UPDATE_CHARACTER` :19009 — a HEAVY (>66%) player's consecutive-move
        // counter is zeroed here (the MEDIUM tick covers the <67% side).
        player.consecutiveMoves = consecutiveMovesAfterTick("energy", player.encumbrance, player.consecutiveMoves);
        validateAutoCombat(deps.world, player, deps.getSession(player.id));
      }
      // F-077: monsters CARRY ENERGY OVER exactly like players — the engine used to
      // RESET them to maxEnergy every tick, which capped every monster at
      // floor(maxEnergy/energyCost) swings per round forever. The DLL
      // `_ENERGY_UPDATE_MONSTER` (called for EVERY monster
      // from `_BACKGROUND_ENERGY` 18947 before the order coin + autocombat) is:
      //     if (energy < maxEnergy)  energy += maxEnergy;   // overflow ALLOWED
      //     else if (energy > maxEnergy) energy = maxEnergy; // idle overflow decays
      // so a leftover part-swing is banked and buys an extra swing every other round.
      // ORACLE (logs/absorbnorm-window.csv, 63 giant-bat rounds, maxEnergy 1000 /
      // energyCost 666): swings/round alternate 1,2,1,2,… for all 63 rounds — the
      // carryover model reproduces every round, the old reset model misses 31 of 63
      // (94 real swings vs 63 modelled, a ~33% under-count of monster offense).
      // Gated by combatArmoredOffenseE2E.test.ts.
      // D-008 / ADR-0009 (+ BF-005): vanilla updates only monsters resident in its N+1-slot cache, and
      // skips slot N (`i < N`), so an evicted or slot-N monster idles a tick with its
      // energy untouched. The engine has no cache and updates every live monster on every ENERGY tick.
      for (const monster of deps.world.allMonsters()) {
        if (monster.energy < monster.maxEnergy) {
          monster.energy += monster.maxEnergy;
        } else if (monster.energy > monster.maxEnergy) {
          monster.energy = monster.maxEnergy;
        }
        // +0x126 = -1: forget whom it swung at last ENERGY tick (the F-100 gate reads it).
        monster.swungAt = null;
      }
    },
  };
}

// DLL _MEDIUM_UPDATE_CHARACTER (cadence 3): resets the consecutive move counter
// when encumbrance < 67%. Heavier players are reset by the ENERGY tick (5s) instead,
// and everyone by the SLOW tick (30s) — see consecutiveMovesAfterTick.
export function createMediumTickSubsystem(
  deps: PlayerTickDeps,
  /**
   * The spell rounds that close each player's pass (`runPlayerSpellRounds`, world/timedEffects.ts). Given, the whole of
   * `medium_update_character` runs for one player before the next (channels 0..nterms), so the RNG draws of
   * two players' passes do not interleave (SYS-spells/medium-pass-player-interleave).
   */
  spellRounds?: (player: Player) => void,
): Subsystem {
  let castTick = false;
  return {
    name: "mediumTick",
    cadence: 3,
    update: () => {
      // `_MEDIUM_UPDATE_CHARACTERS` flips (0 at load) before the user loop, so the room
      // cast runs on the 1st, 3rd, ... MEDIUM tick (every 6 s). SYS-spells/room-spell-cast.
      castTick = !castTick;
      deps.world.gossipRelay?.resetWindow(); // addon-discord-gossip D1: each Discord name's posts start over, as the players' counters below (?.: unit tests' stub worlds)
      const channel = (p: Player): number => deps.world.channelOf(p.id) ?? Number.MAX_SAFE_INTEGER;
      for (const player of deps.world.allPlayers().sort((a, b) => channel(a) - channel(b))) {
        mediumPassHead(deps, player, castTick);
        spellRounds?.(player);
      }
    },
  };
}

/** `medium_update_character` up to its spell loop: the room spell, the per-round counters, the light source. */
function mediumPassHead(deps: PlayerTickDeps, player: Player, castTick: boolean): void {
  // `_MEDIUM_UPDATE_CHARACTER`: first, the room's +0x5f1 spell when the flag is set.
  if (castTick && !player.hungUp) deps.roomCast?.(player);
  player.consecutiveMoves = consecutiveMovesAfterTick("medium", player.encumbrance, player.consecutiveMoves);
  // `_MEDIUM_UPDATE_CHARACTER`: the gossip/auction/telepath rate counters restart (commands/chat.ts).
  player.gossipCount = 0;
  player.auctionCount = 0;
  player.telepathCount = 0;
  player.ignoredTelepaths = 0;

  // F-125 counter coupling — the idle-aggro / departure-free-attack tally
  // (`idleAggroCount`, DLL field_0x6de/0x6e0) is zeroed UNCONDITIONALLY for
  // every player each MEDIUM tick (`_MEDIUM_UPDATE_CHARACTER`,
  // — the sole reset site in the DLL, desk-read
  // 2026-09-04). Prior to this it was a monotonic session-long tally (the
  // "never resets in-session" comment in aggro.ts was disproven). So it is a
  // bounded per-3s-window budget, not a lifetime counter: it re-arms every
  // MEDIUM tick and decays only within a scan. Live residual (oracle-bound):
  // whether the ENERGY-tick (5s) aggro scan vs MEDIUM-tick (3s) reset race is
  // observable — see F-125.
  player.idleAggroCount = 0;
  player.movedSinceTick = false; // 0x6e2 &= ~0x40

  // medium_update_character: a readied light burns one charge per MEDIUM pass and goes out when the count reaches
  // exactly 0 (`== 0`: the light command takes any non-zero count, so a negative one would never burn out; every shipped light, type 6,
  // starts positive). The personal `lighttime` timer (+0x6A9) only clears the light in the same pass here: its other
  // producer, ability 55, is on no shipped item (commands/consume.ts). SYS-light/burn.
  if (player.activeLightSlot !== null) {
    const item = player.inventory[player.activeLightSlot];
    if (!item) {
      player.activeLightSlot = null;
      player.equippedLightValue = 0;
      return;
    }
    item.charges -= 1;
    if (item.charges === 0) {
      const template = deps.gameData.items.get(item.templateId);
      const itemName = template?.name ?? "";
      const session = deps.getSession(player.id);
      if (template?.destructMsg) {
        // the item's own message (+0x410): line 1 (%s = item) to the player, line 2 (%s = first name, item) to the room, each only when
        // non-empty, no CLRLINE; a record that is absent prints nothing (live s223: torch 175 -> 8603). Torch 8603, lamps 8604, light ball 3379, moon-lamp 1995; Eternal Fire's 66 is empty.
        const msg = deps.gameData.messages.get(template.destructMsg);
        if (msg?.line1) session?.sendText(substituteMessage(msg.line1, [itemName]));
        if (msg?.line2) deps.broadcastToRoom(player, substituteMessage(msg.line2, [givenName(player), itemName]), true);
      } else {
        // the standard pair (scaled lantern 1233, glowing pearl 1234): ANSI_CLRLINE + to the player and
        // to the rest of the room (TRN_ALWAYS, TELL_PROMPT, no colour)
        session?.sendText(`${LINE_CLEAR}${dllLine("1130:181b", itemName)}`);
        deps.broadcastToRoom(player, dllLine("1130:1831", givenName(player), itemName), true);
      }
      if (template && !template.retainAfterUses) {
        player.inventory[player.activeLightSlot] = null;
        releaseItem(deps.world, deps.gameData, item.templateId); // the burnt-out light stops counting (SYS-inventory/limited-items)
      }
      player.activeLightSlot = null;
      player.equippedLightValue = 0;
      player.dirty = true;
      // `tell_user` sends no prompt here: live s223 (helfmage's line stood alone until the next event; hdrkmage's torch line was followed
      // only by the room line and that line's prompt).
    }
  }
}
