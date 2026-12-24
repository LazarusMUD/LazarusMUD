/** The exit and room tests that only answer yes or no: `_CMD_MOVE`'s exit gate, the ability exit's test, the blocked-exit check, the trap state and the room-entry test. Moved whole from commands/move.ts (SYS-platform-beta/file-splits); that file's header holds the sources. */
import { tournamentOn } from "../../data/sysopOptions.js";
import { ExitType } from "../../types/templates.js";
import type { RoomExit } from "../../types/templates.js";
import type { CommandContext } from "../dispatch.js";
import { hiddenWord } from "../../world/exitRelock.js";
import type { Room, DoorState } from "../../types/world.js";
import { RoomAttribute } from "../../world/roomAttributes.js";
import { defaultRng } from "../../util/rng.js";
import { liveUserAbilities } from "../../player/stats.js";
import { insideAutocombat } from "../../player/autocombat.js";
import { colliseumEntryCheck, retaliationRefusal } from "../../world/colliseum.js";
import { dllLine } from "../../originals/text.js";
import { alignmentExitRefusal, doorExitRefusal, restrictedExitRefusal, trapExitRefusal } from "../moveRefusals.js";
import { s16 } from "../../util/int16.js";

/**
 * DLL — `_CMD_MOVE`'s exit gate, keyed on the room's
 * runtime exit record. Types 1 (spell), 10 and 0xc (remote action) never pass; type 6
 * (hidden) passes once its para1 word (+0x374) has bit 1, 4 or 8 — `search` writes 4 there, a remote action 8
 * (the live word: `DoorState.hiddenBits`, world/exitRelock.ts `hiddenWord`); type 9 (trap) passes for
 * sub-state (+0x39c) 0/1/3/4. Every other type passes and is judged later. A failure is
 * the plain no-exit refusal (wall broadcast, sneak cleared) — there is no "The way is
 * blocked." string in the DLL.
 */
export function exitPassesMoveGate(room: Room, exit: RoomExit): boolean {
  switch (exit.type) {
    case ExitType.Companion:
    case ExitType.CompanionPortal:
    case ExitType.Blocked:
      return false;
    case ExitType.Hidden:
      return (hiddenWord(exit, room.doorStates.get(exit.direction)) & 0x0d) !== 0;
    case ExitType.Trap:
      return [0, 1, 3, 4].includes(getTrapState(room, exit).trapState);
    default:
      return true;
  }
}


/**
 * EXIT_ABILITY's test: para1 non-zero, `user_has_ability(para1)`, and the value (`get_user_ability_value`, an
 * int) in [para2 (signed int), para3]; the upper compare is unsigned long (2:5382 ja), so a negative value fails it unless
 * para3 is -1 (0xFFFFFFFF).
 */
export function abilityExitPasses(exit: RoomExit, abilities: { has(id: number): boolean; get(id: number): number | undefined }): boolean {
  if (exit.para1 === 0 || !abilities.has(exit.para1)) return false;
  const value = s16(abilities.get(exit.para1) ?? 0);
  return s16(exit.para2) <= value && value >>> 0 <= exit.para3 >>> 0;
}

export function isExitBlocked(ctx: CommandContext, room: Room, exit: RoomExit): boolean {
  switch (exit.type) {
    case ExitType.Blocked:
      return true;
    case ExitType.Locked:
    case ExitType.WoodBolted:
    case ExitType.IronBolted:
      return doorExitRefusal(exit, room.doorStates.get(exit.direction)) !== null;
    case ExitType.Trap:
    case ExitType.TrapSpell: {
      const ts = getTrapState(room, exit);
      return trapExitRefusal(ts.trapState) !== null;
    }
    case ExitType.KeyItem:
      if (exit.para1 === 0) return false;
      return !ctx.player.inventory.some(i => i?.templateId === exit.para1);
    case ExitType.Toll:
      return false;
    case ExitType.ClassRestricted:
    case ExitType.RaceRestricted:
    case ExitType.LevelRestricted:
      return restrictedExitRefusal(exit, ctx.player) !== null;
    case ExitType.AlignmentRestricted:
      return alignmentExitRefusal(ctx.player.evilPoints, exit) !== null;
    case ExitType.AbilityGated:
      return !abilityExitPasses(exit, liveUserAbilities(ctx.player, ctx.gameData));
    default:
      return false;
  }
}

export function getTrapState(room: Room, exit: RoomExit): DoorState {
  let state = room.doorStates.get(exit.direction);
  if (!state) {
    state = { locked: false, bolted: false, trapState: exit.para2 ?? 0 };
    room.doorStates.set(exit.direction, state);
  }
  return state;
}

/** `_USER_ALLOWED_IN_ROOM`'s first test: a type-2 room refuses a level above its `maxIndex`. */
export function roomLevelCapBars(room: { roomType: number; maxIndex: number }, level: number): boolean {
  return room.roomType === 2 && level > room.maxIndex;
}

export function checkRoomEntry(ctx: CommandContext, destRoom: Room): string | null {
  // DLL `_USER_ALLOWED_IN_ROOM` : a type-2 room refuses when its word at 0x462
  // (`maxIndex`) is below the player's level. No zero guard; shipped type-2 rooms are
  // 2150 (3), 2155 (1) and 2313 (1).
  if (roomLevelCapBars(destRoom.template, ctx.player.level)) return `${dllLine("1118:87c")}\n${dllLine("1118:c36")}`;

  // F-168 / F-172: past the level cap and before the protected-room refusal, the room's permNpc
  // respawns and an EMPTY lair fills, even when a later check refuses the move.
  ctx.world.generator?.onUserAllowedInRoom(destRoom, ctx.rng ?? defaultRng);

  // F-122: PROTECTED-ROOM move refusal. `_USER_ALLOWED_IN_ROOM`
  // refuses a move INTO a Protected room (raw attributes bit 0x1) while the mover is inside
  // autocombat (`_IS_INSIDE_AUTOCOMBAT`), printing then the caller's generic fallback (`_MOVE_USER`
  // :3047-3058) — the same two-line pattern as the level-cap gate above. LIVE-VERIFIED
  // 2026-08-29 (fixture protected-room/f122-protected-combat.json, arena rooms 204->205):
  // exactly these two lines print, the move aborts (player stays put, no free attack), and
  // the room is freely enterable once combat ends. The refusal returns BEFORE the
  // flee/free-attack block (see the autocombat break in the direction command), matching
  // the DLL order (refusal at :3047-3058 precedes `_GIVE_MONSTERS_A_FREE_ATTACK` at :3295).
  // The static Protected bit is read raw (bit 0x1 is never the runtime 0x8 liveness bit), so
  // no `effectiveRoomAttributes` recompute is needed. The sibling retaliation branch follows
  // a mover holding a points-charging evil timer (`is_in_retaliation`) gets the same two-line pattern (live s239, 1/2141).
  if (!tournamentOn() && (destRoom.template.attributes & RoomAttribute.Protected) !== 0) {
    if (insideAutocombat(ctx.player)) return `${dllLine("1118:8a8")}\n${dllLine("1118:c36")}`;
    if (ctx.world.evilTimers.isInRetaliation(ctx.player.id)) {
      return `${retaliationRefusal()}\n${dllLine("1118:c36")}`;
    }
  }

  // after the protected refusal: a safe colliseum's leave (combat ends) and entry (half-HP) checks
  // the caller's follows the refusal as for the gates above (SYS-room-types/colliseum).
  const arena = colliseumEntryCheck(ctx.world, ctx.player, ctx.world.getRoom(ctx.player.room)?.template, destRoom.template);
  if (arena) return `${arena}\n${dllLine("1118:c36")}`;

  return null;
}
