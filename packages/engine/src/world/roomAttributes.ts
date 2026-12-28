/**
 * ROOM ATTRIBUTES — the room record's flag word, and the "safe zone" the wander AI was
 * missing (F-091).
 *
 * WHAT THIS ANSWERS. `wander.ts` admitted, in a comment, that "the DLL also checks safe
 * zone flags, but we skip that for now". The flag was never named, so the omission could
 * not be fixed or even sized. It is the room record's **Attributes** dword at byte offset
 * **1371** (`0x55b`) — a field the loader has always read onto `RoomTemplate.attributes`
 * and which, until this file, **no engine code consumed at all**.
 *
 * WHY THE BIT NAMES ARE NOT GUESSES. The sysop room-info display prints the set flags by
 * name, one `PRF` per bit (decompile lines 40772-40788), so the game
 * states its own vocabulary:
 *
 *     if (room->attributes & 0x01) PRF(... "Protected")
 *     if (room->attributes & 0x02) PRF(... "Patrollable")
 *     if (room->attributes & 0x40) PRF(... "Ganghouse")
 *     if (room->attributes & 0x08) PRF(...)
 *
 * The shipped data agrees with the names, which is the corroboration that matters: bit 1
 * (Patrollable) is Silvermere's street grid — Town Gates, Estwall Street, Bridge Street —
 * i.e. exactly where a town guard would walk a beat; bit 0 (Protected) is the Bank Vault,
 * the Bank of Godfrey, Temple Hall, the training rooms and the healers. `Protected` is
 * further confirmed by `_DISPLAY_PROTECTED_REASON`, called on the bit-0 branch.
 *
 * NOTE THE ONE RUNTIME BIT. `SpecificMonsterAlive` (8) is **not** static content: the DLL
 * sets it (`attributes |= 8`) and clears it (`attributes &= 0xfff7`) as the room's unique
 * monster lives and dies. It therefore participates in the wander gate *dynamically*.
 * F-109 wires that: the room keeps the bit as `room.specAlive` (SYS-spawn/specalive-home-room), and
 * `effectiveRoomAttributes` puts it in place of the `.DAT` template's copy at the gate.
 *
 * Three bits (2, 4, 5) are set in the shipped data but are not printed by the sysop display
 * and are not named here. Inventing names for them would be exactly the unbacked claim the
 * doctrine forbids; their observed use sites are recorded in the ledger instead.
 * (no-finding: the unnamed bits are not a mechanical gap in this file — the wander gate
 * tests `attributes != 0` wholesale, so it is already correct for them whatever they mean.)
 */

import { tournamentOn } from "../data/sysopOptions.js";
import type { MonsterInstance, Room } from "../types/world.js";

/**
 * The bits the game names for itself. Values are the masks the DLL tests, and the doc
 * comments are the verbatim strings it prints for them.
 */
export const RoomAttribute = {
  /** "Protected" — banks, temples, training rooms, healers. Gates `_DISPLAY_PROTECTED_REASON`. */
  Protected: 0x01,
  /** "Patrollable" — the town street grid; the beat a group-5 patroller may walk. */
  Patrollable: 0x02,
  /** — RUNTIME, set/cleared as the room's unique monster lives/dies. */
  SpecificMonsterAlive: 0x08,
  /**
   * The arrival cast: casts the room's +0x5f1 spell on a player moved in (world/roomCast.ts). No name
   * string (no-finding: the sysop editor that would print it is wccmmutl, whose strings carry none for this bit).
   */
  CastOnEntry: 0x20,
  /** "Ganghouse" */
  Ganghouse: 0x40,
} as const;

/** Monster group 0x25, MTYPE_ANGEL: not bound to a room's own monster type. */
export const ANGEL_GROUP = 37;
/** Monster group 0x26, MTYPE_QUEST: passes the room gate unconditionally. */
export const QUEST_GROUP = 38;
/** Monster group 5 — the patroller, which gets its own way into `Patrollable` rooms. */
export const PATROL_GROUP = 5;

/**
 * The exit type a patroller may not use even into a `Patrollable` room (DLL literal 0x13).
 * Kept next to the rule it belongs to rather than in the shared exit-type enum, because
 * this is the only place the value carries this meaning.
 */
export const PATROL_FORBIDDEN_EXIT_TYPE = 0x13;

/**
 * Does this room's flag word keep a WANDERER out?
 *
 * The DLL's test is the whole dword against zero — `*(int *)(room + 0x55b) != 0 ||
 * *(int *)(room + 0x55d) != 0`, which is one 32-bit field read as two words because it
 * sits at an odd offset — **not** a specific "safe zone" bit. So any flagged room at all
 * turns a wanderer away. In the shipped data that is ~1,905 rooms of 26,720 by static flag
 * (the exact count is pinned in `roomAttributes.test.ts`).
 *
 * `SpecificMonsterAlive` (0x08) is NOT part of that static population: it is a runtime bit
 * (`room.specAlive`, F-109), so callers must pass `effectiveRoomAttributes` rather than the raw
 * `.DAT` value.
 */
export function roomBlocksWanderer(attributes: number, roomType: number): boolean {
  return attributes !== 0 || roomType === ARENA_ROOM_TYPE_FOR_WANDER;
}

/**
 * Room type 5 — the arena. The DLL reads this as a 16-bit compare (`*(int *)(room + 0x43c)
 * == 5`) over a 1-byte `Type` followed by 1-byte `NewSpot`, so strictly it also requires
 * `NewSpot == 0`. All 118 type-5 rooms in the shipped data have `NewSpot` false, so the
 * plain comparison is exact here; `roomAttributes.test.ts` pins that so a data change
 * cannot silently make it wrong.
 */
const ARENA_ROOM_TYPE_FOR_WANDER = 5;

/**
 * May a monster of `group` move into a room whose own monster type does not match it?
 *
 * This is `_MOVE_MONSTER`'s room-compatibility gate (decompile 22891-22904) in full. The
 * DLL expresses it as one negated condition guarding a refusal block; it reads far more
 * clearly as the three positive exemptions it actually encodes:
 *
 *   - **quest (38)** passes unconditionally;
 *   - **angel (37)** passes only into an *unflagged, non-arena* room;
 *   - **patroller (5)** passes only into a `Patrollable` room, and not through a type-0x13
 *     exit.
 *
 * Anything else is bound to rooms of its own monster type.
 */
export function mayEnterMismatchedRoom(
  group: number,
  destAttributes: number,
  destRoomType: number,
  exitType: number,
): boolean {
  if (group === QUEST_GROUP) return true;
  if (group === ANGEL_GROUP) return !roomBlocksWanderer(destAttributes, destRoomType);
  if (group === PATROL_GROUP) {
    return (
      (destAttributes & RoomAttribute.Patrollable) !== 0 &&
      exitType !== PATROL_FORBIDDEN_EXIT_TYPE
    );
  }
  return false;
}

/**
 * F-122 — is this a "Protected" (safe) room for combat purposes?
 *
 * Reads the STATIC Protected bit (0x1) off the raw room attributes. Two DLL combat gates
 * consult it, both on the actor's CURRENT room (re-analyst decompile pass)
 *   - `_ATTACK_MONSTER_USER` :27909 returns 0 (no attack) unconditionally, silently, when the
 *     attacking MONSTER's current room is Protected — no per-player bypass exists, no string
 *     (leg B; non-sysop live-confirmed 2026-08-29, HP static over 4 ticks);
 *   - the attack verb `_CMD_ANY_ATTACK` :51894 refuses BEFORE `_ATTACK_USER_MONSTER` runs when
 *     the attacking PLAYER's current room is Protected, printing the guilt refusal string
 *     (dll-strings
 * ) and engaging nothing (leg C; emitted in commands/attack.ts, non-sysop
 *     live-confirmed 2026-08-29 @ room 205). combat/autocombat.ts keeps a silent per-swing guard
 *     for the mid-combat re-entry edge only. (A sysop who has toggled the debug
 *     flag this session bypasses both; that flag is reset to 0 at every login and is unreachable
 *     for a normal account, so the engine omits it — no-finding: the sysop-only debug bypass is
 *     not player-reachable.)
 *
 * Bit 0x1 is a static content flag (never the runtime 0x8 liveness bit), so it is read raw — no
 * `effectiveRoomAttributes` recompute is needed.
 */
export function isProtectedRoom(room: Room): boolean {
  return (room.template.attributes & RoomAttribute.Protected) !== 0;
}

/**
 * The Protected test of the fight and room-entry gates, which all read `tournament != TOURN_ON && (rm->flags&RF_PROTECTED)`
 * tournament play opens Protected rooms
 * to fighting. The monster-side, hang-up and rob tests read the bit alone (`isProtectedRoom`).
 */
export function protectedOutsideTournament(room: Room): boolean {
  return !tournamentOn() && isProtectedRoom(room);
}

/**
 * F-109 / SYS-spawn/specalive-home-room — the runtime specific-monster-alive bit (RF_SPECALIVE), kept on the room as
 * `room.specAlive`. Its producers: generation of the room's permNpc template in the room sets it, the death of a
 * monster of that template homed in the room clears it, and the boot pass clears it when no active monster of
 * that template has the room as its home. Its readers (`_USER_ALLOWED_IN_ROOM`, the
 * generate refusal, the wander gate) read the bit alone: where the monster stands is never looked at (driven
 * `_USER_ALLOWED_IN_ROOM`, world/specAlive.drivenTrace.test.ts: a 156 standing in the room with the bit clear is generated again).
 */
export function roomSpecificMonsterAlive(room: Room): boolean {
  return room.specAlive === true;
}

/**
 * The room's flag word as the wander/pursuit gate must see it: the shipped bits with the runtime `SpecificMonsterAlive` bit
 * from `room.specAlive` in place of the `.DAT` copy (F-109); the gate reads the whole dword (`roomBlocksWanderer`).
 */
export function effectiveRoomAttributes(room: Room): number {
  const base = room.template.attributes & ~RoomAttribute.SpecificMonsterAlive;
  return roomSpecificMonsterAlive(room) ? base | RoomAttribute.SpecificMonsterAlive : base;
}
