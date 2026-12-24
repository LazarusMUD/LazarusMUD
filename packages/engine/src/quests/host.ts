import { sysopOptions, tournamentOn } from "../data/sysopOptions.js";
import { dropResidue } from "../commands/colors.js";
import { clearDragSlotOnly } from "../player/dragState.js";
import type { CommandContext } from "../commands/dispatch.js";
import { convertCurrency, deductCopper } from "../commands/currency.js";
import { dllInventoryRefs, dllInventorySlots, removeItemById, hasSlotFor, placeItem } from "../commands/items.js";
import { deductCharge } from "../commands/consume.js";
import { openDoorByForce } from "../commands/doors.js";
import { recordEnteredRoom } from "../commands/move.js";
import { carriedItemWeight, coinWeight } from "../player/encumbrance.js";
import { remoteExitAction } from "../commands/textExits.js";
import { addQuestExp } from "./questExp.js";
import { scaleExp } from "../world/operatorOptions.js";
import {
  castNoTarget,
  castPorted,
  CastMode,
  takeUnflushedPrf,
  type CastHost,
} from "../commands/castNoTarget.js";
import { distributeKillExperience, killAutocombatAgainstMonster } from "../combat/killCredit.js";
import { monsterKillLines } from "../combat/combatEvents.js";
import { killMonster, killStampMinute } from "../world/monsterDeath.js";
import {
  combatOff,
} from "../commands/castUserTargetHooks.js";
import type { Player } from "../types/player.js";
import { DEFAULT_DEATH_THRESHOLD } from "../types/common.js";
import { arenaSafeIn } from "../world/hangup.js";
import { recalc } from "../world/timedEffects.js";
import { forceRemoveArmour } from "../commands/equip.js";
import { partyIo, stopFollowing } from "../commands/party.js";
import { givenName } from "../player/names.js";
import { holdDynamicSources, liveUserAbilities } from "../player/stats.js";
import { snapshotArenaHp } from "../world/colliseum.js";
import { GRANT_SLOTS, type GrantSlot } from "../types/player.js";
import { roomKey } from "../types/templates.js";
import { knockDownLine, type MonsterTextBlockRun } from "../combat/monsterHitSpell.js";
import { isProtectedRoom } from "../world/roomAttributes.js";
import { floorHasEmptySlot } from "../world/groundSlots.js";
import { arrivalSpell, roomCastOnUser, roomCastPorted, type RoomCastHost } from "../world/roomCast.js";
import { moveRoomContents } from "../world/roomContents.js";
import type { RoomCoords } from "../types/common.js";
import { defaultClock, defaultRng } from "../util/rng.js";
import { admitItem, releaseItem } from "../world/itemLimits.js";
import {
  atol,
  blockParts,
  performSpecialCommand,
  performTextBlockAsSpecialCommand,
  ScriptStatus,
  type ScriptHost,
} from "./script.js";
import { addFloorItem, clearFloorItems, clearHiddenItems } from "../world/roomContents.js";
import { xpGainShown } from "../player/xpPair.js";
import { dllLine } from "../originals/text.js";
import { u16 } from "../util/int16.js";

/**
 * The quest script engine (quests/script.ts) wired to the live world: one `ScriptHost` per call, over the
 * acting player's command context. SYS-quests/script-engine.
 *
 * Not reproduced (each tracked): the `cast` spells `castPorted` refuses (SYS-quests/script-cast-dormant — a block
 * that can reach one is not run at all, see `blockIsLive`); `hideitem` places nothing (no shipped block uses it;
 * SYS-rob-stash/stash; `roomitem` does match the rooms' placed hidden items, `roomHasItem`). `test_tournament` reads the TOURNAMENT option (`tournamentOn`).
 */

/**
 * `KID_GLOVES` (WCCMMSYS.REL): a failed line gives back what its `takeitem`s took. A console option (`KIDGLOVES`), off by
 * default as in a vanilla install with no WCCMMUD.INI entry; the oracle has none either (SYS-data-extraction/byo-ini-defaults).
 */
export const kidGloves = (): boolean => sysopOptions.KIDGLOVES;

export function createScriptHost(ctx: CommandContext): ScriptHost {
  const p = ctx.player;
  const room = () => ctx.world.getRoom(p.room);
  // The grant ops write the slots without `update_dynamic_stats`: the dynamic fields keep the old sources (holdDynamicSources).
  const grants = (): GrantSlot[] => {
    holdDynamicSources(p);
    if (!p.abilityGrants || p.abilityGrants.length < GRANT_SLOTS) {
      const g = p.abilityGrants ?? [];
      while (g.length < GRANT_SLOTS) g.push({ id: 0, value: 0 });
      p.abilityGrants = g;
    }
    p.dirty = true;
    return p.abilityGrants;
  };
  const host: ScriptHost = {
    player: p,
    gameData: ctx.gameData,
    rng: ctx.rng ?? defaultRng,
    send: (t) => ctx.send(t),
    sendToRoom: (t) => ctx.sendToRoom(t, true, 0),
    playerName: () => givenName(p),
    clearPrf: () => dropResidue(ctx),

    roomMonsterIds: () =>
      (room()?.monsters ?? []).flatMap((id) => {
        const m = id === null ? undefined : ctx.world.getMonster(id);
        return m ? [m.templateId] : [];
      }),
    // id 0 (a bare `roomitem` / `failroomitem`) matches an EMPTY slot of the 32, as the DLL's slot scan does (driven
    // content-4310-0: the failroomitem-then-giveitem-1309 line of fails in a room with a free slot; script_content_fullroom.json: it
    // takes a floor with all 17 visible AND all 15 hidden slots held to flip it, SYS-quests/flags-content-residuals)
    roomHasItem: (id) => {
      const r = room();
      if (id === 0) return !!r && floorHasEmptySlot(r);
      return [...(r?.groundItems ?? []), ...(r?.hiddenItems ?? [])].some((it) => it.templateId === id); // hidden ones match too (roomitem-hid)
    },
    clearRoomItem: (id) => {
      const r = room();
      if (!r) return false;
      // `_REMOVE_ITEM_FROM_ROOM` gives the copy's world count back (SYS-inventory/limited-items); the hidden slots clear too
      const gone = [...clearFloorItems(r, (t) => id === 0 || t === id), ...clearHiddenItems(r, (t) => id === 0 || t === id)];
      for (const it of gone) releaseItem(ctx.world, ctx.gameData, it.templateId);
      return id === 0 || gone.length > 0;
    },
    // `_ADD_ITEM_TO_ROOM` gates each copy on the item's game limit first; a refused copy is silently lost
    // (SYS-inventory/limited-items: a script giveitem that `addInventoryItem` refused for the limit lands here, and is
    // refused again)
    addRoomItem: (id, hidden) => {
      const t = ctx.gameData.items.get(id);
      const r = room();
      if (!t || !r || hidden) return; // hidden: SYS-quests/script-host-residuals
      if (!admitItem(ctx.world, ctx.gameData, id)) return;
      if (!addFloorItem(r, { templateId: id, charges: t.uses ?? 0 })) releaseItem(ctx.world, ctx.gameData, id);
    },
    // `_GENERATE_MONSTER(room, map, 0, id, 0, 0x7fff, -1, 1, 1)`: the last argument 1 (every
    // other caller passes 0) skips the regen delay, the control room's area cap and maxRegen (F-245: driven spell-90 hydra heads; the old `summon-40` case was confounded). Arrival text as any spawn.
    summonMonster: (id) => {
      const r = room();
      return !!r && !!ctx.world.generator?.generate(r, ctx.rng ?? defaultRng, { specific: id, force: true, ...(ctx.spawnCollect ? { collect: ctx.spawnCollect, bareTell: true } : {}) });
    },
    remoteAction: (roomNo, msg, code, dir) => {
      const target = ctx.world.getRoom({ ...p.room, x: roomNo });
      if (target) remoteExitAction(ctx, target, msg, code, dir);
    },

    // `_ADD_ITEM_TO_INVENTORY`: the item's game limit (`_ADD_LOGICAL_TO_USER`, SYS-inventory/limited-items)
    // then the slot gate and the weight gate (coins count, F-105); a slot or weight failure gives the count back. Its
    // refusal text is CLRPRF'd by the script, so nothing is said here.
    addInventoryItem: (id, uses) => {
      const t = ctx.gameData.items.get(id);
      if (!t) return false;
      const fits = hasSlotFor(p, t) && t.weight + carriedItemWeight(p, ctx.gameData) + coinWeight(p) <= p.maxEncumbrance;
      if (!fits || !admitItem(ctx.world, ctx.gameData, id)) return false;
      // uses 0xfffe = the template's own uses (giveitem); 0 = the restore after a failed line (KID_GLOVES)
      placeItem(p, { templateId: id, charges: uses === 0xfffe ? (t.uses ?? 0) : uses }, t); // a key: the key ring
      p.dirty = true;
      return true;
    },
    removeInventoryItem: (id) => {
      const ok = removeItemById(p, id, ctx.gameData) !== null;
      if (ok) {
        releaseItem(ctx.world, ctx.gameData, id);
        p.dirty = true;
      }
      return ok;
    },
    // checkitem / failitem: the carry slots, then the key ring (v2.c ~74240-74330, SYS-inventory/key-ring)
    carriesItem: (id) => [...dllInventorySlots(p), ...(p.keyRing ?? [])].some((it) => it?.templateId === id),
    canAfford: (cost) => convertCurrency(p.runic, p.platinum, p.gold, p.silver, p.copper) >= cost,
    deductCurrency: (cost) => {
      deductCopper(p, cost);
      p.dirty = true;
    },
    hasAbility: (id) => liveUserAbilities(p, ctx.gameData).has(id),
    abilityValue: (id) => liveUserAbilities(p, ctx.gameData).get(id) ?? 0,
    grants,
    spellbookHas: (id) => p.spellbook.includes(id),
    addSpell: (id) => {
      const k = p.spellbook.indexOf(null);
      if (k < 0) return false;
      p.spellbook[k] = id;
      p.dirty = true;
      return true;
    },
    purgeSpell: (id) => {
      const k = p.spellbook.indexOf(id);
      if (k >= 0) p.spellbook[k] = null;
    },
    castNoTarget: (id) => {
      const ok = castNoTarget(createCastHost(ctx, host), id, CastMode.Script);
      // the resist line a cast left in the global PRF buffer rides the block's next tell_user (SYS-spells/resist-line-carry-over); sent here, to the same player
      const left = takeUnflushedPrf();
      if (left) host.send(left.replace(/\r$/, ""));
      return ok;
    },
    // `_ADD_QUEST_EXP(usrnum, n, 0)`: the long goes in UNSIGNED, no XTRALVL gate, no message
    // (quests/questExp.ts; driven by the `addexp-*` cases). A negative N is subtracted, not wrapped (BF-006).
    // The operator's exp multiplier (ADR-0014, D-010) scales a positive award only; a subtraction stays as written.
    addQuestExp: (n) => {
      addQuestExp(p, n > 0 ? scaleExp(n, ctx.world.effectiveOptions().expMultiplier) : n);
      p.dirty = true;
    },
    // `(usrnum, room, map, 0)`: a silent relocation, no room display and no lines.
    // the drag slot +0x6e6 = -1 (not the 0x6e2&2 bit) and `_STOP_FOLLOWING(usrnum, -1)` first, even when the move then fails; then the mover
    // (usrnum, room, map, 0): a missing room moves nothing (the op's position compare
    // fails the line). Its history shift (+0x547/+0x597) is the trail push, with no direction: no exit leads there.
    // Then its arrival hook (`arrivalRoomCast`, before the position is written). Not modelled: the arena HP snapshot
    // +0x6fe (F-170). No broadcast, no look: the script's own ops print what follows.
    teleport: (roomNo, map) => {
      clearDragSlotOnly(p); // live draglife: the bit stays (a bare DRAG then names no one)
      stopFollowing(partyIo(ctx), p, null);
      const dest = { map, x: roomNo, y: 0, z: 0 };
      if (!ctx.world.getRoom(dest)) return false;
      arrivalRoomCast(ctx, dest);
      if (roomKey(p.room) !== roomKey(dest)) ctx.world.enterRoom(p, dest, true, true); // silent: no line to either room
      p.dirty = true;
      return true;
    },
    giveCoins: (n, denom) => {
      const k = (["runic", "platinum", "gold", "silver", "copper"] as const)[denom];
      p[k] = (p[k] + n) >>> 0;
      p.dirty = true;
    },
    tournamentRunning: () => tournamentOn(),
    restoresTakenItems: kidGloves,
  };
  return host;
}

/** The `_CAST_NO_TARGET` side effects over the live world (the script host supplies the shared ones). */
/**
 * A passed 151 recast: `_PERFORM_SPELL_TERMINATION_PLAYER` runs `_CAST_NO_TARGET(spell, usrnum, 2)` on the player
 * (onward). Driven over every 151 spell: world/spellRecast.truthTable.test.ts. SYS-status-effects
 * termination-recast.
 */
export function recastOnPlayer(ctx: CommandContext, spellId: number): void {
  castNoTarget(createCastHost(ctx, createScriptHost(ctx)), spellId, CastMode.Recast);
}

/**
 * `_CAST_NO_TARGET(spell, usrnum, 1)` from `_USE_NO_TARGET`'s ability-43 handler: an item that casts its spell on USE / READ
 * EAT / DRINK. Mode 1, as a script cast (the mode-1 port is driven by the script-cast keys). Returns the port's AL: the caller deducts a
 * charge on 1. SYS-item-activation/cast-spell-items.
 */
export function itemCastNoTarget(ctx: CommandContext, spellId: number): boolean {
  const ok = castNoTarget(createCastHost(ctx, createScriptHost(ctx)), spellId, CastMode.Script);
  // `use_no_target` returns the cast's result at once (ABL_ONETIMECAST, "without sending the output"): the resist line the cast left in the PRF
  // buffer is sent by the caller's next tell_user (the used-up line, else the prompt), to the same player (SYS-spells/resist-line-item-use)
  const left = takeUnflushedPrf();
  if (left) ctx.send(left.replace(/\r$/, ""));
  return ok;
}

/**
 * Ability 163 (use_spell_component, shared by the no-, user- and monster-target casters): the first carried copy with uses
 * left loses one (the used-up lines are deductCharge's). SYS-spells/component-monster-item-target.
 */
export function componentConsumer(ctx: Pick<CommandContext, "gameData" | "send" | "sendToRoom" | "world">, p: Player): (id: number) => boolean {
  return (id) => {
    const refs = dllInventoryRefs(p);
    for (let i = 0; i < refs.length; i++) {
      const r = refs[i];
      if (!r || r.item.templateId !== id) continue;
      const t = ctx.gameData.items.get(id);
      if (!t) {
        // the slot names an item whose record no longer exists: the DLL empties it (uses -2) and keeps looking
        if (r.kind === "inventory") p.inventory[r.index] = null;
        continue;
      }
      if (r.item.charges === 0) continue;
      deductCharge(p, r.kind === "weapon" ? "weapon" : "inventory", r.index, r.item, t, ctx.gameData, ctx);
      return true;
    }
    return false;
  };
}

export function createCastHost(ctx: CommandContext, script: ScriptHost): CastHost & Pick<RoomCastHost, "moveRoomContents"> {
  const p = ctx.player;
  return {
    player: p,
    gameData: ctx.gameData,
    rng: script.rng,
    send: script.send,
    // SYS-spells/cast-room-line-msglevel; the cast's room lines show the caster acting (party-sneak-member-seen-acting)
    sendToRoom: (t, level) => ctx.sendToRoom(t, true, level ?? 0, false, undefined, undefined, [p.id]),
    prompt: () => ctx.sendPrompt?.(),
    playerName: script.playerName,
    hasAbility: script.hasAbility,
    abilityValue: script.abilityValue,
    // `set_user_location` alone: every cast's teleport stops the followers itself but a Full Party's, which takes them along
    // (cast_no_target, `switch (spl->target)`). The script op's `_STOP_FOLLOWING` would empty the group first.
    teleport: (roomNo, map) => {
      const dest = { map, x: roomNo, y: 0, z: 0 };
      if (!ctx.world.getRoom(dest)) return false;
      arrivalRoomCast(ctx, dest);
      if (roomKey(p.room) !== roomKey(dest)) ctx.world.enterRoom(p, dest, true, true); // silent: no line to either room
      p.dirty = true;
      return true;
    },
    clearRoomItem: script.clearRoomItem,
    runTextBlock: (block) => void performTextBlockAsSpecialCommand(script, block),
    wornItemIds: () => p.equipment.map((it) => it?.templateId ?? 0),
    removeArmour: (id) => forceRemoveArmour(ctx, id),
    recalc: () => recalc(ctx.gameData, p),
    // Without the server's hooks (tests, harness) the post-command check announces both after the command.
    checkKillUser: () => ctx.checkKillUser?.() ?? false,
    dropsToGround: () => ctx.dropsToGround?.(),
    // `_STOP_FOLLOWING(usrnum, -1)` (any teleport but type 13's): the followers drop off, the group goes
    stopFollowing: () => stopFollowing(partyIo(ctx), p, null),
    evilTimers: ctx.world.evilTimers,
    roomType: () => ctx.world.getRoom(p.room)?.template.roomType ?? 0,
    arenaSafe: () => arenaSafeIn(ctx.world),
    protectedRoom: () => {
      const room = ctx.world.getRoom(p.room);
      return room !== undefined && isProtectedRoom(room);
    },
    // Target type 13 (SYS-quests/script-cast-residuals): the other players, their lines, the group teleport
    players: () => ctx.world.playersInChannelOrder().filter((o) => !o.hungUp),
    playerById: (id) => {
      const o = ctx.world.getPlayer(id);
      return o && !o.hungUp ? o : undefined;
    },
    sendTo: (o, t, attack) => (ctx.sendToPlayerNoPrompt ?? ctx.sendToPlayer)(o.id, t, undefined, attack),
    promptTo: (o) => ctx.contextFor?.(o.id)?.sendPrompt?.(),
    // a termination's 151 recast on another player is cast AS that player (`perform_spell_termination_player(t, ..., 1)`; SYS-spells/area-instant-cure-poison-recast)
    recastAs: (o, spellId) => {
      const octx = ctx.contextFor?.(o.id);
      if (octx) recastOnPlayer(octx, spellId);
    },
    sendToRoomExcept: (t, also) => {
      for (const pid of ctx.world.getRoom(p.room)?.players ?? []) if (pid !== p.id && pid !== also.id) { ctx.sendToPlayer(pid, t); ctx.heardActing?.(pid, [p.id]); }
    },
    // Target type 12 (SYS-quests/script-cast-area-monsters): the room's monsters, slot order
    roomMonsters: () =>
      (ctx.world.getRoom(p.room)?.monsters ?? []).flatMap((id) => {
        const m = id == null ? undefined : ctx.world.getMonster(id);
        return m ? [m] : [];
      }),
    // Target type 12's area damage (SYS-spells/area-attack-instant): another player's `_CHECK_KILL_USER` / knock-down run in that player's own
    // context; a monster's death pipeline, experience and autocombat end are `commandCastMonsterTarget`'s
    checkKillUserOf: (o) => ctx.contextFor?.(o.id)?.checkKillUser?.() ?? false,
    dropsToGroundOf: (o) => ctx.contextFor?.(o.id)?.dropsToGround?.(),
    checkKillMonster: (m) => {
      const t = ctx.gameData.monsters.get(m.templateId);
      if (!t || m.hp > 0) return false;
      const death = killMonster(ctx.world, m, t, ctx.gameData, killStampMinute((ctx.clock ?? defaultClock).now()));
      const lines = monsterKillLines(ctx.gameData, t, m.name, death.droppedCurrency);
      for (const l of lines.toKiller) ctx.send(l);
      if (lines.toRoom !== null) ctx.sendToRoom(lines.toRoom, true);
      return true;
    },
    distributeExperience: (m, xp) => {
      if (xp === 0) return;
      const credit = distributeKillExperience(ctx.world, ctx.gameData, p, m.instanceId, xp >>> 0);
      for (const sh of [credit.killer, ...credit.sharers]) {
        const line = sh.refused ? dllLine("1118:77e") : dllLine("1118:85f", xpGainShown(sh.share));
        if (sh.player === p) {
          ctx.send(line);
          ctx.sendPrompt?.();
          p.combatTarget = null;
          p.autocombatMonster = null;
          if (p.energy > p.maxEnergy) p.energy = p.maxEnergy;
          ctx.send(combatOff());
          ctx.sendPrompt?.();
        } else {
          ctx.sendToPlayer(sh.player.id, line);
          ctx.sendToPlayer(sh.player.id, combatOff());
        }
      }
      for (const sh of credit.casters) { // a no-target caster in the room is paid and keeps casting
        ctx.sendToPlayer(sh.player.id, sh.refused ? dllLine("1118:77e") : dllLine("1118:85f", xpGainShown(sh.share)));
      }
    },
    killAutocombatAgainstMonster: (m) => {
      killAutocombatAgainstMonster(ctx.world, m.instanceId);
    },
    // Ability 12 on oneself (cast_no_target, ABL_SUMMON): a forced spawn in the caster's room that follows the caster
    // friendly (+0x114 = 1, the engine's `lostTargetCounter`) and charmed (+0x120 bit 0).
    summonFollower: (id) => {
      const r = ctx.world.getRoom(p.room);
      if (!r) return;
      const before = new Set(ctx.world.allMonsters().map((m) => m.instanceId));
      if (!ctx.world.generator?.generate(r, script.rng, { specific: u16(id), force: true })) return;
      for (const m of ctx.world.allMonsters()) {
        if (before.has(m.instanceId)) continue;
        m.aggroTarget = p.id;
        m.lostTargetCounter = 1;
        m.flags120 = (m.flags120 ?? 0) | 1;
        m.dirty = true;
      }
    },
    consumeComponent: componentConsumer(ctx, p),
    // Ability 161 (bash_room_exits): the caster's room's exits, and open_door_by_force (commands/doors.ts)
    roomExits: () =>
      (ctx.world.getRoom(p.room)?.template.exits ?? []).map((e) => ({ direction: e.direction, destination: e.destination.x, type: e.type, para2: e.para2 })),
    openByForce: (dir) => {
      const r = ctx.world.getRoom(p.room);
      const e = r?.template.exits.find((x) => x.direction === dir);
      if (r && e) openDoorByForce(ctx, r, e);
    },
    // Room-cast handler 157 (SYS-spells/room-cast-157): the caster's room's floor to room `to` of the same map
    moveRoomContents: (to) =>
      void moveRoomContents(ctx.gameData, {
        room: (map, n) => ctx.world.getRoom({ map, x: n, y: 0, z: 0 }),
        admit: (id) => admitItem(ctx.world, ctx.gameData, id),
        release: (id) => releaseItem(ctx.world, ctx.gameData, id),
      }, p.room.map, p.room.x, to),
    teleportPlayer: (o, roomNo, map) => {
      const dest = { map, x: roomNo, y: 0, z: 0 };
      if (!ctx.world.getRoom(dest)) return false;
      const octx = ctx.contextFor?.(o.id);
      if (octx) arrivalRoomCast(octx, dest); // 's hook on the member
      ctx.world.enterRoom(o, dest, true, true); // silent: no line to either room
      o.dirty = true;
      return true;
    },
  };
}

/** The nesting depth of `arrivalRoomCast` (a room spell's teleport re-enters). */
let arrivalDepth = 0;

/**
 * 's arrival hook for `ctx.player` moving to `dest` (world/roomCast.ts `arrivalSpell`)
 * `_ROOM_CAST_ON_USER` with the destination's spell, run while the player still stands in the room being left. A
 * teleport the cast makes is overwritten by the caller's own position write. A room spell `roomCastPorted` refuses
 * is not cast (none of the 331 arrival rooms: driven room-cast.json). The DLL nests without a bound; no shipped
 * arrival spell teleports into another arrival room (no-finding: the cap of 8 is never reached), so the cap only
 * guards the engine against a loop. SYS-teleport-portals/room-cast-on-move.
 */
export function arrivalRoomCast(ctx: CommandContext, dest: RoomCoords): void {
  const p = ctx.player;
  if (ctx.world.getRoom(dest)) recordEnteredRoom(p, dest); // the history shift comes first
  const s = arrivalSpell(ctx.world.getRoom(p.room)?.template, ctx.world.getRoom(dest)?.template);
  if (s && arrivalDepth < 8 && roomCastPorted(ctx.gameData, s, (b) => blockIsLive(ctx, b))) {
    arrivalDepth++;
    try {
      roomCastOnUser(createCastHost(ctx, createScriptHost(ctx)), s);
    } finally {
      arrivalDepth--;
    }
  }
  // after the entry spell: entering a safe colliseum from outside keeps the HP for the death save
  // (21 type-5 rooms of map 16 have entry spells, so the cast's HP change is in the snapshot). SYS-room-types/colliseum.
  snapshotArenaHp(ctx.world, p, dest);
}

/**
 * `_MEDIUM_UPDATE_CHARACTER`'s room cast: every other MEDIUM tick, `_ROOM_CAST_ON_USER` with the
 * occupant's room's +0x5f1 spell when that long is non-zero; no attribute test (16/2781 sears without 0x20, live
 * 2026-10-17). A spell `roomCastPorted` refuses is not cast (none of the shipped room spells now).
 */
export function mediumRoomCast(ctx: CommandContext): void {
  roomCast(ctx, ctx.world.getRoom(ctx.player.room)?.template.roomSpell ?? 0);
}

/** `_ROOM_CAST_ON_USER(usrnum, spell)` from a caller with no hook of its own (the MEDIUM tick, a type-0x16 exit). */
export function roomCast(ctx: CommandContext, spell: number): void {
  if (!spell || !roomCastPorted(ctx.gameData, spell, (b) => blockIsLive(ctx, b))) return;
  roomCastOnUser(createCastHost(ctx, createScriptHost(ctx)), spell);
}

/**
 * A block is live when no line of it, nor of any block it can reach (`random`, `checkspell`, `testskill` fail
 * blocks, a cast spell's 148 text block), casts a spell `castPorted` refuses — so a script never half-runs (the
 * healer would take the price and not heal). SYS-quests/script-cast.
 */
export function blockIsLive(ctx: Pick<CommandContext, "gameData">, blockId: number, seen = new Set<number>()): boolean {
  if (seen.has(blockId)) return true;
  seen.add(blockId);
  const live = (b: number) => blockIsLive(ctx, b, seen);
  for (const text of blockParts(ctx.gameData.textBlocks.get(blockId))) {
    for (const token of text.split(/[:\n]/)) {
      const t = token.toLowerCase();
      if (t.startsWith("cast") && !castPorted(ctx.gameData, atol(t.replace(/^\S*/, "")), live)) return false;
      const nums = t.match(/-?\d+/g) ?? [];
      const sub = t.startsWith("random") ? nums[0] : t.startsWith("checkspell") || t.startsWith("testskill") ? nums[nums.length - 1] : undefined;
      if (sub !== undefined && !live(Number(sub))) return false;
    }
  }
  return true;
}

/**
 * The room's special command (`room+0x5ab`) over the typed line, as `_EXECUTE_INPUT` / `_CMD_LOOK` /
 * `_CMD_BUY` run it: true = consumed (status non-zero; the caller prints its prompt), false = carry on.
 */
export function runRoomSpecialCommand(ctx: CommandContext, input: string): boolean {
  const r = ctx.world.getRoom(ctx.player.room);
  const blockId = r?.template.specialCommand ?? 0;
  if (!blockId || !blockIsLive(ctx, blockId)) return false;
  return performSpecialCommand(createScriptHost(ctx), blockId, input) !== ScriptStatus.NoMatch;
}

/**
 * A text block run whole as a script (`_PERFORM_TEXT_BLOCK_AS_SPECIAL_COMMAND`, no pattern), as the ASK answer's
 * `linkTo` and the item ability-155 death hook (3969, 77277) run it. A block `blockIsLive` refuses is
 * not run (SYS-quests/script-cast-tarot). Returns whether it ran.
 */
export function runTextBlockScript(ctx: CommandContext, blockId: number): boolean {
  if (!blockId || !ctx.gameData.textBlocks.has(blockId) || !blockIsLive(ctx, blockId)) return false;
  performTextBlockAsSpecialCommand(createScriptHost(ctx), blockId);
  return true;
}

/**
 * A monster cast's ability 148 (`monster_cast`, `perform_text_block_as_special_co(unum, value)`): the block runs over the
 * victim (`ctx.player`), whose lines are COLLECTED instead of told, because the combat round prints its narration after the round and
 * the script's text belongs in the cast's place in it (`MonsterHitSpellOutcome.scripts`). The victim's `_CHECK_KILL_USER` is the
 * death-threshold test (`killed`: the death pipeline is the combat subsystem's, after the round) and the knock-down
 * line to the whole room, in place. `ctx.player.hp` is the victim's HP as the cast stands. SYS-monster-spellcasting/text-block-148.
 */
export function runMonsterCastTextBlock(ctx: CommandContext, block: number, deathThreshold = DEFAULT_DEATH_THRESHOLD): MonsterTextBlockRun {
  const run: MonsterTextBlockRun = { toUser: [], toRoom: [] };
  const p = ctx.player;
  // a summon's arrival lines are told to the whole room, the victim included; after a `teleport` the summon's room is the
  // victim's new one (devour 723: 's teleport to room 1172 then summon 581, the DLL's `_TELL_ROOM` names 12/1172), not the round's
  const start = roomKey(p.room);
  // A wiped slot (a character an earlier script kill deleted this round, F-290: empty name, room 0 / map 0) is at the main menu: the
  // arrival's `_TELL_ROOM` of room 0 reaches no connection (driven: attack-slots.json m833-m836, `R:0:-1:-1`), so it is not the victim's line.
  // SYS-monster-ai/deleted-tail-census-residuals.
  const occupant = p.name !== "";
  const both = Object.assign([] as string[], {
    push: (...l: string[]) => {
      if (occupant) run.toUser.push(...l);
      if (roomKey(p.room) === start) run.toRoom.push(...l);
      else for (const pid of ctx.world.getRoom(p.room)?.players ?? []) if (pid !== p.id) for (const x of l) ctx.sendToPlayer(pid, x);
      return l.length;
    },
  });
  const c: CommandContext = {
    ...ctx,
    spawnCollect: both,
    send: (t) => void run.toUser.push(t),
    sendToRoom: (t) => void run.toRoom.push(t),
    sendPrompt: () => {},
    checkKillUser: () => {
      if (p.hp >= 1 || p.hp > deathThreshold) return false;
      run.killed = true;
      return true;
    },
    dropsToGround: () => {
      const line = knockDownLine(p);
      run.toUser.push(line);
      run.toRoom.push(line);
      run.knockedDown = true;
    },
  };
  performTextBlockAsSpecialCommand(createScriptHost(c), block);
  return run;
}
