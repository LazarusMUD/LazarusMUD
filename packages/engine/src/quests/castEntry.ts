/**
 * The cast arms' entry points over the live world: `_CAST_NO_TARGET` mode 0 (CAST with no target word and the no-target
 * record), `_CAST_USER_TARGET`, `_CAST_MONSTER_TARGET` and `_CAST_ITEM_TARGET`, with their admissions (`...Ported`). Moved out of
 * quests/host.ts so commands/cast.ts reaches them without importing the script host's room and text-block paths back
 * (SYS-platform-beta/engine-runtime-import-cycles). The script host itself stays in quests/host.ts.
 */
import { deathHpInForce, effectiveLvlDiff, tournamentOn } from "../data/sysopOptions.js";
import { clearDragSlotOnly } from "../player/dragState.js";
import { sysopAbilityName } from "../data/abilityNames.js";
import type { CommandContext } from "../commands/dispatch.js";
import { dllInventorySlots, removeItemById, returnFromEquip } from "../commands/items.js";
import {
  castNoTarget,
  castPorted,
  CastMode,
  displayArea,
  displayMonsterTargetLines,
  roomColour,
  spellColour,
  spellHasAbility,
  takeUnflushedPrf,
  TOLD,
} from "../commands/castNoTarget.js";
import { castMonsterTarget, type CastMonsterTargetHost, type CmtMonster } from "../commands/castMonsterTarget.js";
import { castItemTarget, CIT_PORTED_HANDLERS, CIT_TABLE_IDS } from "../commands/castItemTarget.js";
import { getMonsterAbilityValue, monsterHasAbility } from "../combat/fighter.js";
import { addEvilPoints } from "../combat/evilPoints.js";
import { distributeKillExperience, endAutocombat } from "../combat/killCredit.js";
import { monsterKillLines } from "../combat/combatEvents.js";
import { killMonster, killStampMinute } from "../world/monsterDeath.js";
import type { MonsterInstance } from "../types/world.js";
import { AttackType } from "../types/common.js";
import { castUserTarget, type CastUserTargetHost, type CutUser } from "../commands/castUserTarget.js";
import {
  castEvilPoints,
  combatOff,
  confusionGate,
  itemSpellImmune,
  pvpGateAllows,
  recalcNamedWords,
  removeArmour,
  shatterWielded,
  updateDynamicFlags,
  type ItemTile,
} from "../commands/castUserTargetHooks.js";
import type { Player } from "../types/player.js";
import { arenaSafeIn } from "../world/hangup.js";
import { summonHuntsTarget } from "../world/hunting.js";
import { hearsRoomLine } from "../player/prefs.js";
import { breakAutocombat, NO_TARGET_RECORD } from "../player/autocombat.js";
import { recalc, terminatePlayerSpell } from "../world/timedEffects.js";
import { loadMapEnabled } from "../player/loadValidation.js";
import { worldAnchors } from "../data/worldData.js";
import { partyIo, stopFollowing } from "../commands/party.js";
import { givenName } from "../player/names.js";
import { activeSpellNegations, dynamicAbilityMap, liveUserAbilities } from "../player/stats.js";
import { checkConfusion } from "../player/confusion.js";
import { roomKey } from "../types/templates.js";
import { isProtectedRoom } from "../world/roomAttributes.js";
import { defaultClock, defaultRng } from "../util/rng.js";
import { releaseItem } from "../world/itemLimits.js";
import {
  performTextBlockAsSpecialCommand,
} from "./script.js";
import { xpGainShown } from "../player/xpPair.js";
import { dllLine } from "../originals/text.js";
import { arrivalRoomCast, blockIsLive, componentConsumer, createCastHost, createScriptHost, itemCastNoTarget, recastOnPlayer } from "./host.js";
import { u16 } from "../util/int16.js";

/**
 * A spell `_CAST_NO_TARGET` mode 0 runs as ported: `castPorted`. An instant type 0-2 spell engages a no-target record whose tick
 * re-casts it (SYS-spells/autocombat-cast-no-target), so the same admission covers both callers.
 */
export function commandCastPorted(ctx: CommandContext, spellId: number): boolean {
  return castPorted(ctx.gameData, spellId, (b) => blockIsLive(ctx, b));
}

/**
 * `_CAST_NO_TARGET(spell, usrnum, 0)`: CAST with no target word (commands/cast.ts, `autocombat` false) and the autocombat tick's
 * no-target record (`_DO_AUTOCOMBAT_FOR_USER`, `autocombat` true:). Mode 0 runs `_CHECK_CONFUSION` again
 * (the `_EXECUTE_INPUT` pre-gate already rolled once), lines to the player and the room as the pre-gate's. Returns the port's AL
 * and whether it called `_ENGAGE_AUTOCOMBAT(usr, -1, -1, 1, spell)` (the tick drops a player that did not re-engage from the ring).
 * SYS-spells/cast-mode0-port, SYS-spells/autocombat-cast-no-target.
 */
export function commandCastNoTarget(ctx: CommandContext, spellId: number, autocombat = false): { ret: boolean; engaged: boolean; leftover: string } {
  const out = { ret: false, engaged: false, leftover: "" };
  const p = ctx.player;
  const h = createCastHost(ctx, createScriptHost(ctx));
  h.checkConfusion = () => {
    const r = checkConfusion(p, ctx.gameData, h.rng);
    for (const l of r.toUser) h.send(l);
    for (const l of r.toRoom) h.sendToRoom(l);
    return r.confused;
  };
  h.autocombat = autocombat;
  // `_ENGAGE_AUTOCOMBAT(usr, -1, -1, 1, spell)`: the no-target spell record. From the CAST command it is a new engage (the first cast on
  // the next ENERGY tick, whose refill comes first); from the tick it keeps the player's place in the ring.
  h.engageAutocombat = (sid) => {
    out.engaged = true;
    p.combatRecord = { monster: NO_TARGET_RECORD, type: p.combatRecord?.type ?? AttackType.Normal, spell: sid };
    p.combatTarget = NO_TARGET_RECORD;
    p.autocombatPlayer = null; // record +0 = -1
    if (!autocombat) p.engageSeq = ++ctx.world.engageCounter;
    else ctx.world.autocombatRing?.enqueue(p.id); // the in-round engage: one more ring slot (no already-queued check)
  };
  h.displayAutocombatBroken = () => {
    ctx.send(combatOff());
    ctx.sendPrompt?.();
  };
  out.ret = castNoTarget(h, spellId, CastMode.Command);
  // `execute_input` ends the command with `prf_prompt` + `tell_user`, so the cast's unflushed resist line leads the prompt (SYS-spells/resist-line-carry-over).
  // The autocombat tick has no such tell: `do_autocombat_for_user` returns to the background loop and the line stays in the global PRF buffer, so the
  // caller hands it to the server's carry (the next tell of ANY player, SYS-spells/resist-line-tick-leak)
  const left = takeUnflushedPrf();
  if (autocombat) out.leftover = left;
  else if (left) h.send(left.replace(/\r$/, ""));
  return out;
}

/** `_CAST_USER_TARGET` abilities whose callee the live host leaves out. no-finding: census 2026-10-21, no shipped spell carries 143. */
const CUT_UNWIRED_ABILITIES = new Set([143]);

/**
 * Whether the CAST command (and the restart and tick of a player-target record) may run `_CAST_USER_TARGET` for `spellId` at
 * `target` without half-running it. Out (the line falls through, as `commandCastPorted`'s refusals do):
 * - a cast at oneself that hands off to `_CAST_NO_TARGET` mode 0 with a spell `commandCastPorted` refuses;
 * - abilities 143 / 163 (`CUT_UNWIRED_ABILITIES`), and a 148 text block `blockIsLive` refuses;
 * - any of these reached through a 151 recast (the recast re-enters `_CAST_USER_TARGET` with the same call).
 */
export function commandCastUserTargetPorted(ctx: CommandContext, spellId: number, target: Player, seen = new Set<number>(), manual = false): boolean {
  const s = ctx.gameData.spells.get(spellId);
  if (!s) return false;
  if (seen.has(spellId)) return true;
  seen.add(spellId);
  const self = target === ctx.player;
  if (!self && !ctx.contextFor?.(target.id)) return false; // the live host needs the target's own context (its kill / knock-down hooks)
  const offensive = s.spellType >= 0 && s.spellType <= 2;
  // `manual` (an item's cast, mode 1): the self hand-off is `itemCastNoTarget`'s port, which has no admission list (useNoTarget's 43 arm)
  if (self && !manual && !offensive && s.target !== 6 && !commandCastPorted(ctx, spellId)) return false;
  for (const a of s.abilities) {
    if (CUT_UNWIRED_ABILITIES.has(a.id)) return false;
    if (a.id === 148 && !blockIsLive(ctx, a.value)) return false;
    if (a.id === 151 && a.value && !commandCastUserTargetPorted(ctx, a.value, target, seen, manual)) return false;
  }
  return true;
}

/**
 * The DLL words `_CAST_USER_TARGET` reads of `p`. +0x5f9 is the RAW spellcasting word (`recalcNamedWords`: `2 * level - 150`
 * plus the rest for a non-caster, `+500` for a kai), not the displayed `p.spellcasting`, which is 0 for both.
 */
function cutUserOf(p: Player, gd: CommandContext["gameData"]): CutUser {
  const ab = liveUserAbilities(p, gd);
  const cls = gd.classes.get(p.classId);
  const race = gd.races.get(p.raceId);
  const raw = cls && race
    ? recalcNamedWords({
        level: p.level,
        classHpPerLevel: cls.hpPerLevel,
        raceHpPerLevel: race.hpPerLevel,
        castingType: cls.castingType as number,
        spellMultiplier: cls.spellMultiplier,
        int: p.stats.int,
        wil: p.stats.wil,
        chr: p.stats.chr,
        natHea: p.naturalStats.hea,
        ab,
      }).spellcasting
    : p.spellcasting;
  const u: CutUser = {
    name: givenName(p),
    classId: p.classId,
    level: p.level,
    hp: 0, maxHp: 0, energy: 0, maxEnergy: 0, evil: 0, poison: 0, spellAccuracy: 0, f0ce: 0, f0d0: 0,
    stats: [0, 0, 0, 0, 0, 0],
    mana: 0, maxMana: 0,
    spellcasting: raw,
    hidden: 0, f6e2: 0, f6e6: 0, f6ed: 0, f70c: 0, f7ae: 0, map: 0, room: 0,
    activeSpells: [],
  };
  pullCutUser(u, p, gd);
  return u;
}

/** Player -> tile: every word the port reads, after an engine callee may have changed the player. */
function pullCutUser(u: CutUser, p: Player, gd: CommandContext["gameData"]): void {
  const ab = liveUserAbilities(p, gd);
  u.hp = p.hp;
  u.maxHp = p.maxHp;
  u.energy = p.energy;
  u.maxEnergy = p.maxEnergy;
  u.evil = p.evilPoints;
  u.poison = p.poison ?? 0;
  u.spellAccuracy = p.spellAccuracy;
  u.stats = [p.stats.int, p.stats.wil, p.stats.str, p.stats.hea, p.stats.agi, p.stats.chr];
  u.mana = p.sp;
  u.maxMana = p.maxSp;
  u.hidden = p.hidden ? u.hidden || 1 : 0;
  // +0x6e2: 4 sneak, 0x400 rest, and the `_UPDATE_DYNAMIC_STATS` bits the port reads (0x80 = ability 71). Bit 8 is ST_EXITING in the DLL (a pending X), not meditating (+0x7ae & 0x100):
  // the tile only carries `meditating` there so the port's copy round-trips (F-310: nothing reads the bit as an exit)
  u.f6e2 = updateDynamicFlags(dynamicAbilityMap(p, gd), (p.sneaking ? 4 : 0) | (p.meditating ? 8 : 0) | (p.resting ? 0x400 : 0), 0, activeSpellNegations(p, gd)).f6e2;
  if (p.autocombatTargetAway) u.f6e2 |= 0x200; // `_VALIDATE_AUTO_COMBAT`'s bit (Player.autocombatTargetAway)
  u.f70c = p.autocombatAwayCount ?? 0;
  u.f6e6 = p.dragging == null ? 0xffff : p.dragging;
  u.f6ed = (p.pvpInterrupt ? 2 : 0) | (p.castAvailableThisRound ? 4 : 0) | (p.evilWarnings ? 0x10 : 0) | (p.evilGained ? 0x40 : 0);
  u.f7ae = p.afraid ? 0x80 : 0;
  u.map = p.room.map;
  u.room = p.room.x;
  u.activeSpells = p.activeSpells.map((s) => (s ? { ...s } : null));
}

/** Tile -> player: the words the port writes. */
function pushCutUser(u: CutUser, p: Player): void {
  p.hp = u.hp;
  p.energy = u.energy;
  p.evilPoints = u.evil;
  p.poison = u.poison;
  p.stats = { int: u.stats[0], wil: u.stats[1], str: u.stats[2], hea: u.stats[3], agi: u.stats[4], chr: u.stats[5] };
  p.sp = u.mana;
  p.hidden = u.hidden !== 0;
  p.sneaking = (u.f6e2 & 4) !== 0;
  p.meditating = (u.f6e2 & 8) !== 0;
  p.resting = (u.f6e2 & 0x400) !== 0;
  p.autocombatTargetAway = (u.f6e2 & 0x200) !== 0;
  p.autocombatAwayCount = u.f70c;
  if (u.f6e6 === 0xffff && p.dragging != null) clearDragSlotOnly(p);
  p.castAvailableThisRound = (u.f6ed & 4) !== 0;
  p.activeSpells = u.activeSpells.map((s) => (s ? { ...s } : null));
  p.dirty = true;
}

/**
 * `_CAST_USER_TARGET(spell, usr, target, int, forced = 0, param6 low byte = 1)` from the CAST command (commands/cast.ts,
 * `_CMD_CAST` player dispatch, and `_RESTART_AUTOCOMBAT` 's player arm, both with clear) and from
 * the autocombat tick (`_DO_AUTOCOMBAT_FOR_USER`, `autocombat` true: the same arguments with set), over the
 * live world. Every caller ignores the return value; `engaged` = it called `_ENGAGE_AUTOCOMBAT(usr, target, -1, 1, spell)` (the
 * tick drops a player that did not re-engage from the ring). SYS-spells/cast-user-target-engage. Callees: the
 * engine's own where it has one (`_CAST_NO_TARGET` mode 0, `_DISPLAY_SPELL_SUCCESS`, `_CHECK_KILL_USER`, the knock-down,
 * `_PERFORM_SPELL_TERMINATION_PLAYER`, `_CALCULATE_SECONDARY_STATS`, `_GENERATE_MONSTER`, the text block, the teleport), else the
 * b2-diffed ports of commands/castUserTargetHooks.ts. Admission: `commandCastUserTargetPorted`. SYS-spells/cast-user-target-wire.
 * `manual` (the pushed char, 1 from an item): `use_player_target`'s `cast_user_target(spl, unum, target, 1, 1)`, USE <item> <player>
 * SYS-item-activation/use-target-spell. `ret` is the port's AL (0 failed, 1 cast, 2 killed): the caller's `used`.
 */
export function commandCastUserTarget(
  ctx: CommandContext,
  spellId: number,
  target: Player,
  autocombat = false,
  manual = false,
): { engaged: boolean; ret: number } {
  const out = { engaged: false, ret: 0 };
  const spell = ctx.gameData.spells.get(spellId);
  if (!spell) return out;
  const gd = ctx.gameData;
  const p = ctx.player;
  const rng = ctx.rng ?? defaultRng;
  const tctx = target === p ? ctx : ctx.contextFor?.(target.id);
  if (!tctx) return out;
  const caster = cutUserOf(p, gd);
  const tile = target === p ? caster : cutUserOf(target, gd);
  const playerOf = (usr: number): Player | undefined => (usr === p.id ? p : usr === target.id ? target : undefined);
  const push = (): void => {
    pushCutUser(caster, p);
    if (tile !== caster) pushCutUser(tile, target);
  };
  const pull = (): void => {
    pullCutUser(caster, p, gd);
    if (tile !== caster) pullCutUser(tile, target, gd);
  };
  /** An engine callee over the live players: the tiles go out before it and come back after it. */
  const live = <A extends unknown[], R>(fn: (...a: A) => R) => (...a: A): R => {
    push();
    try {
      return fn(...a);
    } finally {
      pull();
    }
  };
  const tellRoomExcept = (text: string, ex1: number, ex2: number): void => {
    for (const pid of ctx.world.getRoom(p.room)?.players ?? []) {
      if (pid === ex1 || pid === ex2) continue;
      const o = ctx.world.getPlayer(pid);
      if (o && hearsRoomLine(o, 0)) { ctx.sendToPlayer(pid, text); ctx.heardActing?.(pid, [p.id]); }
    }
  };
  const tell = (usr: number, text: string, prompt = false, attack?: boolean): void => {
    if (usr === p.id) {
      ctx.send(text);
      if (prompt) ctx.sendPrompt?.();
    } else if (prompt) ctx.sendToPlayer(usr, text, undefined, attack);
    else (ctx.sendToPlayerNoPrompt ?? ctx.sendToPlayer)(usr, text, undefined, attack);
  };
  const castHost = createCastHost(ctx, createScriptHost(ctx));
  const room = () => ctx.world.getRoom(p.room);

  const h: CastUserTargetHost = {
    rng,
    caster,
    target: tile,
    casterUsr: p.id,
    targetUsr: target.id,
    told: TOLD,
    autocombat, // set by the tick, clear for the CAST command and the restart
    tournament: tournamentOn(),
    arenaFlag: arenaSafeIn(ctx.world),
    deathThreshold: deathHpInForce(), // 004e (SYS-status-displays/deathhp-everywhere)
    sysopFlag: () => 0, // no-finding: the engine has no producer of the per-user sysop debug flag
    spell: (id) => gd.spells.get(id),
    classData: (id) => {
      const c = gd.classes.get(id);
      return c ? { castingType: c.castingType as number, magicLevel: c.spellMultiplier } : undefined;
    },
    room: () => {
      const r = room();
      return r ? { type: r.template.roomType, protectedRoom: isProtectedRoom(r) } : undefined;
    },
    hasAbility: live((who, id) => liveUserAbilities(who === "caster" ? p : target, gd).has(id)),
    abilityValue: live((who, id) => liveUserAbilities(who === "caster" ? p : target, gd).get(id) ?? 0),
    spellHasAbility: (s, id) => spellHasAbility(s, id),
    // set interrupt (F-267): line + prompt, then the typed line dropped and an empty input run (ctx.interruptPlayer)
    tellUser: (usr, text, o) => {
      if (usr !== p.id) ctx.heardActing?.(usr, [p.id]); // party-sneak-member-seen-acting: "<caster> casts .. on you"
      return o?.interrupt && usr !== p.id && ctx.interruptPlayer ? ctx.interruptPlayer(usr, text, o.attack) : tell(usr, text, !!o?.prompt, o?.attack);
    },
    tellRoom: (text, e1, e2) => tellRoomExcept(text, e1, e2),
    sysopLine: (usr, text) => tell(usr, text),
    abilityName: (id) => sysopAbilityName(gd.abilityNames, id),
    displaySpellSuccess: live((cu, tu, s, value) => {
      const tp = playerOf(tu) ?? p;
      displayArea(castHost, TOLD, s, cu === tu ? p : tp, value);
    }),
    confused: live(() => {
      const r = confusionGate({ player: p, gameData: gd, rng, f6e2: caster.f6e2, f7ae: caster.f7ae });
      if (!r.confused) return false;
      for (const l of r.toUser) ctx.send(l);
      ctx.sendToRoom(r.toRoom, true, 0);
      return true;
    }),
    // the pushed forced word is the mode: an item's cast (`use_player_target` manual 1) hands the self-cast on as `_CAST_NO_TARGET` mode 1
    castNoTarget: live((s, mode) => ((mode & 0xff) !== 0 ? itemCastNoTarget(ctx, s.id) : commandCastNoTarget(ctx, s.id).ret) ? 1 : 0),
    // `_STOP_USERS_EXIT(target)`: bit 8 of +0x6e2 is ST_EXITING (a pending X), not meditating (+0x7ae & 0x100): the engine kept the quit apart from the
    // player record, so the target's own session cancels it (driven: knock_out_cast_user.json keeps a meditating target meditating)
    stopUsersExit: live(() => ctx.contextFor?.(target.id)?.stopUsersExit?.()),
    pvpGate: () =>
      pvpGateAllows({
        range: effectiveLvlDiff(),
        casterLevel: p.level,
        targetLevel: target.level,
        targetEvil: target.evilPoints,
        alreadyEvil: ctx.world.evilTimers.already(target.id, p.id) !== 0,
      }),
    addEvilPoints: live(
      () => castEvilPoints({ gameData: gd, actor: p, victim: target, timers: ctx.world.evilTimers, f6ed: caster.f6ed, send: (t) => ctx.send(t) }).refused,
    ),
    displayProtectedReason: () => false, // F-127: none of the shipped Protected rooms carries a custom reason
    // `_ENGAGE_AUTOCOMBAT(usr, target, -1, 1, spell)`: the player-target spell record. From the CAST command it is a new engage (the
    // first cast on the next ENERGY tick, after its refill); from the tick
    // it keeps the player's place in the ring.
    engageAutocombat: (sid) => {
      out.engaged = true;
      p.combatRecord = { monster: NO_TARGET_RECORD, type: p.combatRecord?.type ?? AttackType.Normal, spell: sid, player: target.id };
      p.combatTarget = NO_TARGET_RECORD;
      p.autocombatPlayer = target.id;
      if (!autocombat) p.engageSeq = ++ctx.world.engageCounter;
      else ctx.world.autocombatRing?.enqueue(p.id); // the in-round engage: one more ring slot (no already-queued check)
    },
    killAutocombat: live(() => breakAutocombat(p, () => undefined)), // `_KILL_AUTOCOMBAT(usr, 1)`: the line is displayAutocombatBroken's
    displayAutocombatBroken: () => tell(p.id, combatOff(), true),
    itemSpellImmune: (id) => itemSpellImmune(target.equipment.map((it) => (it ? (gd.items.get(it.templateId) ?? null) : null)), id),
    consumeComponent: componentConsumer(ctx, p),
    checkKillUser: live(() => tctx.checkKillUser?.() ?? false),
    distributeExperience: () => undefined, // all three spell kill sites pass 0 exp (slice-b-ship.md): nothing is awarded
    dropsToGround: live(() => tctx.dropsToGround?.()),
    terminateSpell: live((s, slot, recast) => {
      const out = terminatePlayerSpell(gd, target, slot, { recast, rng });
      if (out.wearOff) tell(target.id, out.wearOff, true);
      if (out.recastSpellId) recastOnPlayer(tctx, out.recastSpellId);
      recalc(gd, target);
    }),
    addSpellToSpellbook: live((id) => {
      if (target.spellbook.includes(id)) return false;
      const k = target.spellbook.indexOf(null);
      if (k < 0) return false;
      target.spellbook[k] = id;
      return true;
    }),
    recalc: live(() => recalc(gd, target)),
    summon: live((v) => {
      const r = room();
      if (!r) return;
      // (cast_user_target, ABL_SUMMON): the new monster's `following` lock is the TARGET (an enemy, friendly 0)
      // not its display name; generate's `follow` writes the lock (aggroTarget) as the monster cast does.
      ctx.world.generator?.generate(r, rng, { specific: u16(v), force: true, follow: { id: target.id } });
    }),
    clearRoomItem: () => undefined, // ability 143: `commandCastUserTargetPorted` refuses it
    // Ability 148 on another player: the block runs for the TARGET, but its `text` op writes to the kernel's current
    // channel, the caster (SYS-spells/text-block-148-target, F-261)
    runTextBlock: live((block) => {
      const th = createScriptHost(tctx);
      if (target !== p) th.longTextTo = (text) => ctx.send(text);
      performTextBlockAsSpecialCommand(th, block);
    }),
    shatterEquipped: live((value, arena) => shatterLiveWeapon(tctx, value, arena, (text) => tell(p.id, text), (text, prompt) => tell(target.id, text, prompt))),
    wornItems: () =>
      target.equipment.map((it) => {
        const t = it ? gd.items.get(it.templateId) : undefined;
        return t ? { ability82: t.abilities.some((x) => x.id === 82), ability83: t.abilities.find((x) => x.id === 83)?.value ?? 0 } : null;
      }),
    removeArmour: live((k) => removeLiveArmour(tctx, k, (text) => tellRoomExcept(text, target.id, -1), (text) => tell(target.id, text))),
    mapEnabled: (map) => loadMapEnabled(map, undefined, worldAnchors(ctx.gameData)),
    stopFollowing: live(() => stopFollowing(partyIo(tctx), target, null)),
    teleportTarget: live((roomNo, map) => {
      const dest = { map, x: roomNo, y: 0, z: 0 };
      if (!ctx.world.getRoom(dest)) return; // refuses a room the map does not have
      arrivalRoomCast(tctx, dest);
      if (roomKey(target.room) !== roomKey(dest)) ctx.world.enterRoom(target, dest, true, true); // silent: no line to either room
    }),
  };
  // `use_player_target` passes manual 1 and flag 1; the CAST command and the autocombat tick pass manual 0
  out.ret = castUserTarget(h, spell, { arg4: 0, forced: manual ? 1 : 0, param6: 1 });
  pushCutUser(caster, p);
  // a target deleted by its death (no lives left) is gone from the world: nothing to write back
  if (tile !== caster && ctx.world.getPlayer(target.id) === target) pushCutUser(tile, target);
  return out;
}

/** The item words `shatterWielded` / `removeArmour` (castUserTargetHooks.ts) read, over a live player. */
function liveItemTile(p: Player): ItemTile {
  return {
    name: givenName(p),
    level: p.level,
    maxHp: p.maxHp,
    hp: p.hp,
    energy: p.energy,
    inv: dllInventorySlots(p).map((it) => it?.templateId ?? 0),
    charges: dllInventorySlots(p).map((it) => it?.charges ?? 0),
    worn: p.equipment.map((it) => it?.templateId ?? 0),
    wield: p.weapon?.templateId ?? 0,
    book: p.spellbook.map((id) => id ?? 0),
  };
}

/** HP and the spellbook after `_UNEQUIP_APPLY_ITEM_ABILITIES` (ability 88 / 160); max HP follows the caller's recalc. */
function commitUnequip(p: Player, t: ItemTile): void {
  p.hp = t.hp;
  p.spellbook = p.spellbook.map((id, k) => (t.book[k] ? id : null));
  p.dirty = true;
}

/** Ability 85 over the live target (`shatterWielded`): the weapon is unequipped, and outside an arena its carried copy is gone. */
function shatterLiveWeapon(ctx: CommandContext, value: number, arena: boolean, tellCaster: (t: string) => void, tellTarget: (t: string, prompt: boolean) => void): boolean {
  const p = ctx.player;
  const t = liveItemTile(p);
  const id = t.wield;
  const copies = (inv: number[]): number => inv.filter((x) => x === id).length;
  const before = copies(t.inv);
  const handled = shatterWielded({ value, arena, t, items: ctx.gameData.items, tellCaster, tellTarget });
  if (!handled) return false;
  commitUnequip(p, t);
  if (p.weapon) returnFromEquip(p, p.weapon);
  // `removeCarriedItem` took the first carried copy (`_REMOVE_ITEM_FROM_INVENTORY`): so does `removeItemById`
  if (copies(t.inv) < before && removeItemById(p, id, ctx.gameData)) releaseItem(ctx.world, ctx.gameData, id);
  p.weapon = null;
  return true;
}

/** Ability 84 on worn slot `k` over the live target (`removeArmour`): a worn item always sits in a carry slot in the engine. */
function removeLiveArmour(ctx: CommandContext, k: number, tellRoom: (t: string) => void, tellTarget: (t: string) => void): void {
  const p = ctx.player;
  const it = p.equipment[k];
  if (!it) return;
  const t = liveItemTile(p);
  removeArmour({ k, t, items: ctx.gameData.items, tellRoom, tellTarget });
  if (t.worn[k] !== 0) return;
  commitUnequip(p, t);
  p.energy = t.energy;
  p.equipment[k] = null;
  returnFromEquip(p, it);
}

/** Spell abilities `_CAST_MONSTER_TARGET` reaches through a hook the live host does not have yet (each refused, the line falls through). */
const CMT_UNWIRED_ABILITIES = new Map<number, string>([
  [143, "SYS-spells/room-hidden-item-slots"], // the room-item clear
]);

/**
 * Whether `commandCastMonsterTarget` runs `spellId` with the live hooks it has: not a spell with an ability in
 * `CMT_UNWIRED_ABILITIES`, also through a 151 recast (which re-enters `_CAST_MONSTER_TARGET` with the same monster).
 */
export function commandCastMonsterTargetPorted(ctx: Pick<CommandContext, "gameData">, spellId: number, seen = new Set<number>()): boolean {
  const s = ctx.gameData.spells.get(spellId);
  if (!s) return false;
  if (seen.has(spellId)) return true;
  seen.add(spellId);
  for (const a of s.abilities) {
    if (CMT_UNWIRED_ABILITIES.has(a.id)) return false;
    if (a.id === 151 && a.value && !commandCastMonsterTargetPorted(ctx, a.value, seen)) return false;
  }
  return true;
}

/**
 * `_CAST_MONSTER_TARGET(spell, usr, monster, forced = 0)` (commands/castMonsterTarget.ts) over the live world. Two callers, as
 * in the DLL: the CAST command's monster arm and a bare CAST's `_RESTART_AUTOCOMBAT` (`autocombat` false: clear)
 * and the autocombat tick's spell record (`autocombat` true, `_DO_AUTOCOMBAT_FOR_USER`). Returns the port's AL and
 * whether it called `_ENGAGE_AUTOCOMBAT` (the tick drops a player that did not re-engage from the ring). The tiles sync like
 * `commandCastUserTarget`'s; the monster tile is the instance's words, its lock (+0x1a, a name) mapped to `aggroTarget`.
 * Admission: `commandCastMonsterTargetPorted`. SYS-spells/cast-monster-target-wire, SYS-spells/autocombat-cast.
 * `manual` (the pushed char, 1 from an item): `use_monster_target`'s cast, USE <item> <monster>; SYS-item-activation/use-target-spell.
 */
export function commandCastMonsterTarget(
  ctx: CommandContext,
  spellId: number,
  monsterId: number,
  autocombat: boolean,
  manual = false,
): { ret: number; engaged: boolean } {
  const out = { ret: 0, engaged: false };
  const spell = ctx.gameData.spells.get(spellId);
  if (!spell) return out;
  const gd = ctx.gameData;
  const p = ctx.player;
  const rng = ctx.rng ?? defaultRng;
  const caster = cutUserOf(p, gd);
  const room = () => ctx.world.getRoom(p.room);

  /** Monster tiles, one per instance this cast touched, written back after every engine callee and at the end. */
  const tiles = new Map<number, { inst: MonsterInstance; tile: CmtMonster }>();
  const nameOf = (pid: number | null): string => {
    const q = pid == null ? undefined : ctx.world.getPlayer(pid);
    return q ? givenName(q) : "";
  };
  const tileOf = (id: number): CmtMonster | undefined => {
    const known = tiles.get(id);
    if (known) return known.tile;
    const inst = ctx.world.getMonster(id);
    const t = inst ? gd.monsters.get(inst.templateId) : undefined;
    if (!inst || !t) return undefined;
    const tile: CmtMonster = {
      id: inst.instanceId,
      templateId: inst.templateId,
      name: inst.name,
      map: inst.room.map,
      room: inst.room.x,
      poison: inst.poisonDamage,
      energy: inst.energy,
      hp: inst.hp,
      lockName: nameOf(inst.aggroTarget),
      alignment: t.alignment,
      followChance: inst.follow ?? 0,
      lostTargetCounter: inst.lostTargetCounter,
      f120: inst.flags120 ?? 0,
      group: t.group,
      dirty: inst.dirty ? 1 : 0,
      activeSpells: inst.activeSpells.map((s) => (s ? { ...s } : null)),
    };
    tiles.set(id, { inst, tile });
    return tile;
  };
  const pushMonsters = (): void => {
    for (const { inst, tile } of tiles.values()) {
      inst.hp = tile.hp;
      inst.energy = tile.energy;
      inst.poisonDamage = tile.poison;
      if (tile.lockName !== nameOf(inst.aggroTarget)) {
        // the port writes only the caster's name or keeps the lock
        inst.aggroTarget = tile.lockName === "" ? null : tile.lockName === caster.name ? p.id : inst.aggroTarget;
      }
      inst.lostTargetCounter = tile.lostTargetCounter;
      inst.flags120 = tile.f120;
      inst.dirty = tile.dirty !== 0;
      inst.activeSpells = tile.activeSpells.map((s) => (s ? { ...s } : null));
    }
  };
  const pullMonsters = (): void => {
    for (const { inst, tile } of tiles.values()) {
      tile.hp = inst.hp;
      tile.energy = inst.energy;
      tile.poison = inst.poisonDamage;
      tile.lockName = nameOf(inst.aggroTarget);
      tile.dirty = inst.dirty ? 1 : 0;
      tile.activeSpells = inst.activeSpells.map((s) => (s ? { ...s } : null));
    }
  };
  const push = (): void => {
    pushCutUser(caster, p);
    pushMonsters();
  };
  const pull = (): void => {
    pullCutUser(caster, p, gd);
    pullMonsters();
  };
  const live = <A extends unknown[], R>(fn: (...a: A) => R) => (...a: A): R => {
    push();
    try {
      return fn(...a);
    } finally {
      pull();
    }
  };
  const instOf = (m: CmtMonster): MonsterInstance | undefined => tiles.get(m.id)?.inst;
  const tell = (text: string, prompt = false): void => {
    ctx.send(text);
    if (prompt) ctx.sendPrompt?.();
  };
  /** Ends this player's autocombat: `_KILL_AUTOCOMBAT(usr, 1)` (the energy clamp; the record survives). */
  const killOwnAutocombat = (q: Player): void => endAutocombat(ctx.world, q); // slots freed too (combat/killCredit.ts)

  const h: CastMonsterTargetHost = {
    rng,
    caster,
    casterUsr: p.id,
    told: TOLD,
    autocombat,
    tournament: tournamentOn(),
    arenaFlag: arenaSafeIn(ctx.world),
    sysopFlag: () => 0, // no-finding: the engine has no producer of the per-user sysop debug flag
    monster: (id) => tileOf(id),
    template: (m) => {
      const t = gd.monsters.get(m.templateId);
      if (!t) return undefined;
      return {
        group: t.group,
        expMulti: t.expMulti,
        follow: t.follow,
        magicResist: t.magicResist,
        experience: t.experience,
        maxHp: t.maxHp,
        undead: t.undead ? 1 : 0,
        charmLevel: t.charmLvl ?? 0,
        charmResist: t.charmRes ?? 0,
        abilities: t.abilities,
      };
    },
    roomMonsterIds: () => (room()?.monsters ?? []).map((id) => id ?? 0),
    spell: (id) => gd.spells.get(id),
    classData: (id) => {
      const c = gd.classes.get(id);
      return c ? { castingType: c.castingType as number, magicLevel: c.spellMultiplier } : undefined;
    },
    room: () => {
      const r = room();
      return r ? { type: r.template.roomType, protectedRoom: isProtectedRoom(r) } : undefined;
    },
    hasAbility: live((id) => liveUserAbilities(p, gd).has(id)),
    abilityValue: live((id) => liveUserAbilities(p, gd).get(id) ?? 0),
    monsterAbilityValue: live((m, id) => {
      const inst = instOf(m);
      const t = gd.monsters.get(m.templateId);
      return inst && t ? getMonsterAbilityValue(id, inst, t, { spells: gd.spells, items: gd.items }) : 0;
    }),
    monsterHasAbility: live((m, id) => {
      const inst = instOf(m);
      const t = gd.monsters.get(m.templateId);
      return !!inst && !!t && monsterHasAbility(id, inst, t, { spells: gd.spells, items: gd.items });
    }),
    tellUser: (_usr, text, o) => tell(text, !!o?.prompt),
    tellRoom: (text, e1, e2, tail) => {
      for (const pid of room()?.players ?? []) {
        if (pid === e1 || pid === e2) continue;
        const o = ctx.world.getPlayer(pid);
        if (o && hearsRoomLine(o, tail)) { ctx.sendToPlayer(pid, text); ctx.heardActing?.(pid, [p.id]); }
      }
    },
    sysopLine: (_usr, text) => tell(text),
    abilityName: (id) => sysopAbilityName(gd.abilityNames, id),
    displaySpellSuccess: (s, monsterName, value) => {
      const colour = spellColour(s, p);
      let first = true;
      for (const l of displayMonsterTargetLines(gd, TOLD, s, caster.name, monsterName, value, colour)) {
        if (l.to === "caster") tell(l.text, l.prompt);
        else {
          ctx.sendToRoom((first ? roomColour(s) : "") + l.text, true, 0, false, undefined, undefined, [p.id]);
          first = false;
        }
      }
    },
    confused: live(() => {
      const r = confusionGate({ player: p, gameData: gd, rng, f6e2: caster.f6e2, f7ae: caster.f7ae });
      if (!r.confused) return false;
      for (const l of r.toUser) ctx.send(l);
      ctx.sendToRoom(r.toRoom, true, 0);
      return true;
    }),
    // `_ADD_EVIL_POINTS(usr, -1, 10, 0xb, 0)`: Branch A (combat/evilPoints.ts), its refusal told to the caster
    addEvilPoints: live(() => {
      const refusal = addEvilPoints(p, 10, { gameData: gd, send: (t) => ctx.send(t) });
      if (refusal) ctx.send(refusal);
      return refusal !== null;
    }),
    displayProtectedReason: () => false, // F-127: none of the shipped Protected rooms carries a custom reason
    // `_ENGAGE_AUTOCOMBAT(usr, -1, monster, 1, spell)`: the spell record, and the user to the back of the ring. From the CAST
    // command it is a new engage (the cast emptied the energy: the next cast is the next ENERGY pass); from the
    // tick it re-queues the player behind this pass's sentinel, i.e. keeps its place.
    engageAutocombat: (id, sid) => {
      out.engaged = true;
      p.combatRecord = { monster: id, type: p.combatRecord?.type ?? AttackType.Normal, spell: sid };
      p.combatTarget = id;
      p.autocombatPlayer = null; // record +0 = -1
      if (!autocombat) p.engageSeq = ++ctx.world.engageCounter;
      else ctx.world.autocombatRing?.enqueue(p.id); // the in-round engage: one more ring slot (no already-queued check)
    },
    displayAutocombatBroken: () => tell(combatOff(), true),
    consumeComponent: componentConsumer(ctx, p),
    // `_CHECK_KILL_MONSTER(inst, usr)`: refuses while the HP is above 0; else the shared death pipeline and its killer lines
    checkKillMonster: live((m) => {
      const inst = instOf(m);
      const t = inst ? gd.monsters.get(inst.templateId) : undefined;
      if (!inst || !t || inst.hp > 0) return false;
      const death = killMonster(ctx.world, inst, t, gd, killStampMinute((ctx.clock ?? defaultClock).now()), { rng: ctx.rng ?? defaultRng });
      tiles.delete(m.id);
      const lines = monsterKillLines(gd, t, inst.name, death.droppedCurrency);
      for (const l of lines.toKiller) ctx.send(l);
      if (lines.toRoom !== null) ctx.sendToRoom(lines.toRoom, true);
      return true;
    }),
    // `_DISTRIBUTE_EXPERIENCE(usr, xp, -1, monster, ...)`: nothing at all for 0 exp; else each share's `_ADD_EXPERIENCE` line,
    // then `_KILL_AUTOCOMBAT` + `_DISPLAY_AUTOCOMBAT_BROKEN(usr, 0)` (*Combat Off*, the killer's too)
    distributeExperience: live((m, xp) => {
      if (xp === 0) return;
      const credit = distributeKillExperience(ctx.world, gd, p, m.id, xp >>> 0);
      for (const s of [credit.killer, ...credit.sharers]) {
        const line = s.refused ? dllLine("1118:77e") : dllLine("1118:85f", xpGainShown(s.share));
        if (s.player === p) {
          tell(line, true);
          killOwnAutocombat(p);
          tell(combatOff(), true);
        } else {
          ctx.sendToPlayer(s.player.id, line);
          ctx.sendToPlayer(s.player.id, combatOff());
        }
      }
      for (const s of credit.casters) { // a no-target caster in the room is paid and keeps casting
        ctx.sendToPlayer(s.player.id, s.refused ? dllLine("1118:77e") : dllLine("1118:85f", xpGainShown(s.share)));
      }
    }),
    // `_KILL_AUTOCOMBAT_AGAINST_MONSTER(id)`: silent; whoever still fights it stops (the energy clamp)
    killAutocombatAgainstMonster: live((id) => {
      for (const q of ctx.world.allPlayers()) if (q.combatTarget === id) killOwnAutocombat(q);
    }),
    // Ability 12 at a monster (cast_monster_target ABL_SUMMON): a forced spawn in the CASTER's room (the arguments of
    // cast_no_target's summon), which then hunts the target (world/hunting.ts: +0x88, every free hunters[] slot, +0x114 = 0).
    summon: live((m, v) => {
      const r = room();
      if (!r) return;
      let created: MonsterInstance | undefined;
      if (!ctx.world.generator?.generate(r, rng, { specific: u16(v), force: true, onCreated: (i) => (created ??= i) })) return;
      summonHuntsTarget(instOf(m), created && ctx.world.getMonster(created.instanceId));
    }),
    clearRoomItem: () => undefined, // ability 143: `commandCastMonsterTargetPorted` refuses it
  };
  // `use_monster_target` passes manual 1: the port's `forced` word
  out.ret = castMonsterTarget(h, spell, monsterId, manual ? 1 : 0);
  push();
  return out;
}

/**
 * Whether `commandCastItemTarget` runs `spellId`: every ability it carries is a ported handler of `_CAST_ITEM_TARGET`'s table or
 * not in the table at all (no handler, nothing done); ability 0xa3 (the component scan) is run by the port. A spell whose target
 * type is not 6/7 is ported too (the refusal comes first). Other handlers: SYS-spells/cast-item-handlers.
 */
export function commandCastItemTargetPorted(ctx: Pick<CommandContext, "gameData">, spellId: number): boolean {
  const s = ctx.gameData.spells.get(spellId);
  if (!s) return false;
  if (s.target !== 6 && s.target !== 7) return true;
  return s.abilities.every((a) => a.id === 163 || CIT_PORTED_HANDLERS.has(a.id) || !CIT_TABLE_IDS.has(a.id));
}

/**
 * `_CAST_ITEM_TARGET(spell, usr, item, 0)` (commands/castItemTarget.ts) from the CAST command's carried-item arm (`_CMD_CAST`
 * target code 8), over the live caster. Admission: `commandCastItemTargetPorted`. SYS-spells/cast-item-target.
 */
export function commandCastItemTarget(ctx: CommandContext, spellId: number, itemTemplateId: number, forced = 0): number {
  const gd = ctx.gameData;
  const spell = gd.spells.get(spellId);
  const item = gd.items.get(itemTemplateId);
  if (!spell || !item) return 0;
  const p = ctx.player;
  const rng = ctx.rng ?? defaultRng;
  const caster = cutUserOf(p, gd);
  const rc = castItemTarget(
    {
      rng,
      caster,
      casterUsr: p.id,
      castingType: (gd.classes.get(p.classId)?.castingType as number) ?? 0,
      magicLevel: gd.classes.get(p.classId)?.spellMultiplier ?? 0,
      confused: () => {
        pushCutUser(caster, p);
        const r = confusionGate({ player: p, gameData: gd, rng, f6e2: caster.f6e2, f7ae: caster.f7ae });
        pullCutUser(caster, p, gd);
        if (!r.confused) return false;
        for (const l of r.toUser) ctx.send(l);
        ctx.sendToRoom(r.toRoom, true, 0);
        return true;
      },
      itemAbilityValue: (id) => item.abilities.find((a) => a.id === id)?.value ?? 0,
      consumeComponent: componentConsumer(ctx, p),
      tellUser: (text, o) => {
        ctx.send(text);
        if (o?.prompt) ctx.sendPrompt?.();
      },
      tellRoom: (text) => {
        for (const pid of ctx.world.getRoom(p.room)?.players ?? []) {
          if (pid === p.id) continue;
          const o = ctx.world.getPlayer(pid);
          if (o && hearsRoomLine(o, 10)) { ctx.sendToPlayer(pid, text); ctx.heardActing?.(pid, [p.id]); }
        }
      },
    },
    spell,
    item,
    forced,
  );
  pushCutUser(caster, p);
  return rc;
}
