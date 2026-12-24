import { DIRECTION_NAMES, oppositeDirection, type Direction } from "../types/common.js";
import { ExitType, type RoomExit } from "../types/templates.js";
import type { DoorState, Room } from "../types/world.js";
import type { CommandContext, CommandHandler } from "./dispatch.js";
import { combatBash } from "./specialAttack.js";
import { restartAutocombat } from "./attack.js";
import { defaultRng, type Rng } from "../util/rng.js";
import { givenName } from "../player/names.js";
import { attackingOrAttacked } from "../combat/beingAttacked.js";
import { ambiguityLines, findItemInInventory, FIND_ANY } from "./items.js";
import { checkUseRestrictions } from "./equip.js";
import { dropResidue, C } from "./colors.js";
import { parseFirstWord } from "./commandWords.js";
import { insideAutocombat, killAutocombat } from "../player/autocombat.js";
import { armDoorRelock } from "../world/exitRelock.js";
import { deductCharge, useNoTarget } from "./consume.js";
import { dllLine } from "../originals/text.js";

const OPEN_CMD = 0x51; // the command-table index of OPEN (commands.ts)

/** `_PARSE_COMMAND` on the argument: the DLL command trie (`eas`, `dow` and `E` are directions; `ea`, `do`, `nort` are not). */

function isDoorType(type: ExitType): boolean {
  return type === ExitType.Locked || type === ExitType.WoodBolted || type === ExitType.IronBolted;
}

function findDoorExit(room: Room, dir: Direction): RoomExit | null {
  const exit = room.template.exits.find((e) => e.direction === dir);
  if (!exit || !isDoorType(exit.type)) return null;
  return exit;
}

/** A door with no runtime record is in the DAT word's state (7 / 0xb para1, type 2 para2: 2 on every shipped door). */
export function getDoorState(room: Room, dir: Direction): DoorState {
  let state = room.doorStates.get(dir);
  if (!state) {
    const exit = findDoorExit(room, dir);
    const word = exit ? (exit.type === ExitType.Locked ? exit.para2 : exit.para1) : 2;
    state = { ...doorFlags(exit?.type ?? ExitType.WoodBolted, word), trapState: 0 };
    room.doorStates.set(dir, state);
  }
  return state;
}

/**
 * The DLL's door state word (type 2: para2 @ +0x39c+2d; 7 / 0xb: para1 @ +0x374+4d): 0 open, 1 closed, 2 locked
 * (type 2) or bolted (7 / 0xb). The engine carries it as {locked, bolted} (move.ts `doorExitRefusal`): neither = 0,
 * both = 2, one = 1 (7 / 0xb: `locked`; type 2: `bolted`).
 */
export function doorWord(room: Room, exit: RoomExit): number {
  const ds = getDoorState(room, exit.direction);
  if (!ds.locked && !ds.bolted) return 0;
  return ds.locked && ds.bolted ? 2 : 1;
}

function doorFlags(type: ExitType, word: number): { locked: boolean; bolted: boolean } {
  if (word === 0) return { locked: false, bolted: false };
  if (word === 1) return type === ExitType.Locked ? { locked: false, bolted: true } : { locked: true, bolted: false };
  return { locked: true, bolted: true };
}

export function setDoorWord(room: Room, exit: RoomExit, word: number): void {
  Object.assign(getDoorState(room, exit.direction), doorFlags(exit.type, word));
}

function getConnectedRoom(ctx: CommandContext, exit: RoomExit): Room | null {
  return ctx.world.getRoom(exit.destination) ?? null;
}

/**
 * The far side the DLL also writes: the destination room's REVERSE exit, when it leads back to this room (the DLL
 * compares the room number only) and has one of `types`. Null otherwise.
 */
export function farDoor(ctx: CommandContext, exit: RoomExit, types: ExitType[]): { room: Room; exit: RoomExit } | null {
  const far = getConnectedRoom(ctx, exit);
  const back = oppositeDirection(exit.direction);
  const rev = far?.template.exits.find((e) => e.direction === back);
  if (!far || !rev || !types.includes(rev.type) || rev.destination.x !== ctx.player.room.x) return null;
  return { room: far, exit: rev };
}

export function updateBothSides(ctx: CommandContext, exit: RoomExit, dir: Direction, update: (ds: DoorState) => void): void {
  const room = ctx.world.getRoom(ctx.player.room);
  if (room) update(getDoorState(room, dir));

  const connected = getConnectedRoom(ctx, exit);
  if (connected) {
    update(getDoorState(connected, oppositeDirection(dir)));
  }
}

/** `_PARSE_COMMAND(&index)` with `index <= 9`: the first word of `args` as a direction, else null. */
export function parseDirection(args: string): Direction | null {
  const code = parseFirstWord(args);
  return code !== undefined && code <= 9 ? (code as Direction) : null;
}

const BOLTED = [ExitType.WoodBolted, ExitType.IronBolted];
const nounOf = (type: ExitType): string => (type === ExitType.WoodBolted ? "door" : "gate");
const notADoor = (): string => `${C.bRed}${dllLine("11b8:12b2")}`;

/** The top of OPEN / CLOSE / LOCK / BASH: resting (+0x6e2 & 0xfbff) and meditating (+0x7ae & 0xfeff) cleared. */
function stopResting(ctx: CommandContext): void {
  ctx.player.resting = false;
  ctx.player.meditating = false;
}

/** A door verb past the exit test: hide (+0x5ec) and sneak (+0x6e2 & 4) cleared. */
function unhide(ctx: CommandContext): void {
  ctx.player.hidden = false;
  ctx.player.sneaking = false;
}

/** `_IS_INSIDE_AUTOCOMBAT` -> `_DISPLAY_AUTOCOMBAT_BROKEN(usr, 0)` (*Combat Off* + the prompt), then `_KILL_AUTOCOMBAT(usr, 1)` (as net/lifecycle.ts). */
function breakAutocombat(ctx: CommandContext): void {
  if (insideAutocombat(ctx.player)) {
    ctx.send(`\x1b[0;33m${dllLine("1188:484")}`);
    ctx.sendPrompt?.();
  }
  ctx.player.combatTarget = null;
  ctx.player.autocombatMonster = null;
  ctx.player.autocombatPlayer = null;
}

/**
 * DLL `_CMD_OPEN`. Driven on real doors (fixtures/driven/doors/door-open.json
 * commands/doors.drivenTrace.test.ts). The direction arm, by exit type and state word:
 *   no exit (destination 0) or not a door -> (bold red)
 *   7 / 0xb: 0 / 1 open it / else (%s = door for 7, gate for 0xb)
 *   2: 0 / 1 open it / else
 * Opening: state 0, delay +1, the relock armed (world/exitRelock.ts), and the far side when its reverse exit leads
 * back: opened and armed too, its room told (from a type 2 door the noun is "gate"
 * the DLL picks it by THIS side's type) or, far type 2 behind a type 2, then
 * this room, then the opener. OPEN has no combat gate.
 */
export const openCommand: CommandHandler = {
  name: "open",
  priority: 10,
  execute(ctx) {
    stopResting(ctx);
    if (ctx.args.trim()) breakAutocombat(ctx);
    const dir = parseDirection(ctx.args);
    if (dir === null) {
      // `_CMD_OPEN` (F-185): bare OPEN, or a word that is not a direction and names no carried item
      // is; a carried item the player may not use, or one that is not a
      // container (type 8), returns 0: the unparsed path (a room script's `open pouch`, speech otherwise).
      const name = ctx.args.trim();
      const found = name ? findItemInInventory(ctx.player, name, FIND_ANY, ctx.gameData) : null;
      if (found?.ambiguous) return void ctx.send(ambiguityLines(found.options).join("\n"));
      // the item lookup CLRPRFs (raw: `open pouch` with no pouch reads the syntax line bare; bare OPEN carries the residue)
      if (found) dropResidue(ctx);
      const match = found?.match;
      if (!match) return void ctx.send(`${C.bRed}${dllLine("11b8:1181")}`);
      if (checkUseRestrictions(ctx.player, match.template, ctx.gameData) || match.template.type !== 8) return { fallthrough: true };
      // A container (type 8) with uses left: `use_no_target`, then on success 0..max-1 of each currency in the purse's order (runic first,
      // one `lngrnd(0, cash[i])` per non-zero tier, exclusive top as every genrnd / lngrnd: ADR-0003) and a charge off the item
      // (SYS-item-activation/container-open; containerOpen.drivenDiff.test.ts).
      if (match.item.charges === 0) return void ctx.send(dllLine("11b8:12d1", match.template.name));
      if (useNoTarget(ctx, match.template, OPEN_CMD)) {
        const rng = ctx.rng ?? defaultRng;
        const cash = match.template.cash ?? [];
        const p = ctx.player;
        const purse = ["runic", "platinum", "gold", "silver", "copper"] as const;
        purse.forEach((coin, i) => {
          if (cash[i]) p[coin] += rng.roll(0, cash[i] - 1);
        });
        p.dirty = true;
        deductCharge(p, "inventory", match.index, match.item, match.template, ctx.gameData, ctx);
      }
      return;
    }

    const room = ctx.world.getRoom(ctx.player.room);
    const exit = room?.template.exits.find((e) => e.direction === dir);
    if (!room || !exit) return void ctx.send(notADoor());
    unhide(ctx);
    const me = givenName(ctx.player);
    const where = DIRECTION_NAMES[dir];

    if (BOLTED.includes(exit.type)) {
      const noun = nounOf(exit.type);
      const w = doorWord(room, exit);
      if (w === 0) return void ctx.send(dllLine("11b8:11a0", noun));
      if (w !== 1) return void ctx.send(dllLine("11b8:1211", noun));
      openSide(ctx, room, exit);
      ctx.player.actionDelay += 1;
      const far = farDoor(ctx, exit, BOLTED);
      if (far) {
        openSide(ctx, far.room, far.exit);
        ctx.sendToRoomAt?.(far.room.coords, dllLine("11b8:11ba", noun, DIRECTION_NAMES[far.exit.direction])); // 11ba
      }
      ctx.sendToRoom(dllLine("11b8:11d9", me, noun, where), true);
      ctx.send(dllLine("11b8:11fc", noun));
      return;
    }
    if (exit.type !== ExitType.Locked) return void ctx.send(notADoor());
    const w = doorWord(room, exit);
    if (w === 0) return void ctx.send(dllLine("11b8:1224"));
    if (w !== 1) return void ctx.send(dllLine("11b8:129d"));
    openSide(ctx, room, exit);
    ctx.player.actionDelay += 1;
    const far = farDoor(ctx, exit, [...BOLTED, ExitType.Locked]);
    if (far) {
      openSide(ctx, far.room, far.exit);
      const back = DIRECTION_NAMES[far.exit.direction];
      // with this side's noun (type 2 -> "gate"), or behind a type 2
      ctx.sendToRoomAt?.(far.room.coords,
        far.exit.type === ExitType.Locked ? dllLine("11b8:1240", back) : dllLine("11b8:11ba", nounOf(exit.type), back));
    }
    ctx.sendToRoom(dllLine("11b8:1261", me, where), true);
    ctx.send(dllLine("11b8:1286"));
  },
};

/** One side opened: state 0 and the relock armed. */
function openSide(ctx: CommandContext, room: Room, exit: RoomExit): void {
  setDoorWord(room, exit, 0);
  armDoorRelock(ctx.world, room, exit);
}

/**
 * DLL `_CMD_CLOSE`, driven (door-close.json). The four-leg gate first
 * (combat/beingAttacked.ts), then: bare or not a direction (bold red); no exit or not a
 * door; a door whose word is not 0
 * (bold red; %s by the 7 = door rule, so a type 2 door reads "gate"). Closing: word 1, delay +1, the far side when it
 * leads back and has the same family (7 / 0xb, or 2): closed too, its room told (2
 * ), then this room, then the closer. No relock is armed.
 */
export const closeCommand: CommandHandler = {
  name: "close",
  priority: 10,
  execute(ctx) {
    stopResting(ctx);
    if (attackingOrAttacked(ctx.player, ctx.world, ctx.gameData)) {
      ctx.send(dllLine("11b8:1300"));
      return;
    }
    const dir = parseDirection(ctx.args);
    if (dir === null) return void ctx.send(`${C.bRed}${dllLine("11b8:1345")}`);
    const room = ctx.world.getRoom(ctx.player.room);
    const exit = room?.template.exits.find((e) => e.direction === dir);
    if (!room || !exit || !isDoorType(exit.type)) return void ctx.send(notADoor());
    unhide(ctx);
    const noun = nounOf(exit.type);
    if (doorWord(room, exit) !== 0) return void ctx.send(`${C.bRed}${dllLine("11b8:13ba", noun)}`);
    const me = givenName(ctx.player);
    const where = DIRECTION_NAMES[dir];
    setDoorWord(room, exit, 1);
    ctx.player.actionDelay += 1;
    const locked = exit.type === ExitType.Locked;
    const far = farDoor(ctx, exit, locked ? [ExitType.Locked] : BOLTED);
    if (far) {
      setDoorWord(far.room, far.exit, 1);
      const back = DIRECTION_NAMES[far.exit.direction];
      ctx.sendToRoomAt?.(far.room.coords, locked ? dllLine("11b8:13ec", back) : dllLine("11b8:1360", noun, back)); // 13ec / 1360
    }
    if (locked) {
      ctx.sendToRoom(dllLine("11b8:140d", me, where), true);
      ctx.send(dllLine("11b8:1433"));
    } else {
      ctx.sendToRoom(dllLine("11b8:137f", me, noun, where), true);
      ctx.send(dllLine("11b8:13a3", noun));
    }
  },
};

/**
 * DLL `_CMD_LOCK`, driven (door-lock.json). Every line is the locker's own (no room line). The
 * four-leg gate first; bare, not a direction (both bold red)
 * no exit: / "downwards!" / "to the %s!" (bold red). Past the exit test: hide and sneak
 * cleared, delay +1. Type 7 / 0xb with para2 < 1, or type 2: word 1 -> 2 (and the far side's when it leads back with
 * the same type), line and another +1; any other word line /line
 * Anything else (a bolted door with para2 > 0, not a door): line.
 */
export const lockCommand: CommandHandler = {
  name: "lock",
  priority: 10,
  execute(ctx) {
    stopResting(ctx);
    if (attackingOrAttacked(ctx.player, ctx.world, ctx.gameData)) {
      ctx.send(dllLine("11b8:1ce7"));
      return;
    }
    if (!ctx.args.trim()) return void ctx.send(`${C.bRed}${dllLine("11b8:1d2b")}`);
    const dir = parseDirection(ctx.args);
    if (dir === null) return void ctx.send(`${C.bRed}${dllLine("11b8:1e0c")}`);
    const room = ctx.world.getRoom(ctx.player.room);
    const exit = room?.template.exits.find((e) => e.direction === dir);
    if (!room || !exit) {
      const line = dir === 8 ? dllLine("11b8:43e") : dir === 9 ? dllLine("11b8:45b")
        : dllLine("11b8:47a", DIRECTION_NAMES[dir]);
      return void ctx.send(`${C.bRed}${line}`);
    }
    unhide(ctx);
    ctx.player.actionDelay += 1;
    const lockable = exit.type === ExitType.Locked || (BOLTED.includes(exit.type) && exit.para2 < 1);
    if (!lockable) return void ctx.send(dllLine("11b8:1dd9"));
    const gate = exit.type === ExitType.IronBolted;
    if (doorWord(room, exit) !== 1) return void ctx.send(dllLine(gate ? "11b8:1da8" : "11b8:1d5e"));
    setDoorWord(room, exit, 2);
    const far = farDoor(ctx, exit, [exit.type]);
    if (far) setDoorWord(far.room, far.exit, 2);
    ctx.send(dllLine(gate ? "11b8:1d8f" : "11b8:1d45"));
    ctx.player.actionDelay += 1;
  },
};

/**
 * DLL `_CMD_BASH` (1,607 bytes) — ONE command with three arms, not a door command (F-101). It re-parses
 * its own argument through `_PARSE_COMMAND` and branches on whether the result is a direction (index <= 9):
 *
 *   no argument                      -> break autocombat, then restart it. NOT an error.
 *   direction, a type 7 / 0xb exit   -> the door arm below (driven: door-bash.json; F-057 live)
 *   anything else (no exit, type 2)  -> the creature attack (type 6): vanilla never bashes a type 2 door
 *
 * Spellings are the DLL trie's, all live-confirmed: index 0x58 is reachable as BAS/BASH, AA/AL/ALL/ALLO/ALLOU/ALLOUT
 * and FORC/FORCE.
 *
 * The door arm: autocombat broken; word 0 ->; else delay +2 and
 * GENRDN(0,100) < STR + para2 (F-057) -> : BOTH sides fully OPEN (word 0) and armed, the far room told
 * ("above / below you" by this side's direction), this room line
 * the basher; a miss: this room line..., the basher
 * . Every arm, already-open included, then rolls the self-injury.
 */
export const bashCommand: CommandHandler = {
  name: "bash",
  priority: 10,
  execute(ctx) {
    stopResting(ctx);
    // `_MARGC == 1`: `kill_autocombat(usr, 1)` then `restart_autocombat` - no ability or fear test and no
    // *Combat Off* (live s121-live/group1.json: in combat only *Combat Engaged*; out of the record's room).
    if (!ctx.args.trim()) {
      killAutocombat(ctx.player);
      return restartAutocombat(ctx);
    }

    const dir = parseDirection(ctx.args);
    if (dir === null) return combatBash(ctx);

    const room = ctx.world.getRoom(ctx.player.room);
    const exit = room?.template.exits.find((e) => e.direction === dir);
    if (!room || !exit) return combatBash(ctx);
    unhide(ctx);
    breakAutocombat(ctx);
    if (!BOLTED.includes(exit.type)) return combatBash(ctx);

    const noun = nounOf(exit.type);
    const rng = ctx.rng ?? defaultRng;
    if (doorWord(room, exit) === 0) {
      ctx.send(dllLine("11b8:224", noun));
      return bashSelfInjury(ctx, rng);
    }
    ctx.player.actionDelay += 2;
    // F-057: bash chance = STR + door bashMod (Para2), NOT martialArts (oracle byte-exact).
    const chance = bashChance(ctx.player.stats.str, exit);
    const me = givenName(ctx.player);
    const at = dir === 8 ? `the ${noun} above you` : dir === 9 ? `the ${noun} below you` : `the ${noun} to the ${DIRECTION_NAMES[dir]}`;
    if (rng.roll(0, 99) < chance) { // GENRDN(0,100) = [0,99]
      openDoorByForce(ctx, room, exit);
      ctx.sendToRoom(`You see ${me} bash ${at}.`, true);
      ctx.send(dllLine("11b8:2b0", noun));
    } else {
      ctx.sendToRoom(`You see ${me} attempt to bash ${at}.`, true);
      ctx.send(dllLine("11b8:1d8"));
    }
    // F-057: self-injury fires after EITHER outcome (the DLL falls through to the same roll).
    bashSelfInjury(ctx, rng);
  },
};

/**
 * `open_door_by_force(room, dir, unum)` (also the BASH command's success arm): this side's exit opens fully (word
 * 0) and its relock is queued; the far side, if it leads back and is a door or gate too, opens and queues the same and its room is told line
 *  ("above / below you" by this side's direction). Shared with ability 161 (Open Door, quests/host.ts).
 */
export function openDoorByForce(ctx: CommandContext, room: Room, exit: RoomExit): void {
  const noun = nounOf(exit.type);
  const dir = exit.direction;
  setDoorWord(room, exit, 0);
  armDoorRelock(ctx.world, room, exit);
  const far = farDoor(ctx, exit, BOLTED);
  if (far) {
    armDoorRelock(ctx.world, far.room, far.exit);
    setDoorWord(far.room, far.exit, 0);
    const line = dir === 8 ? dllLine("1210:2a8", noun) : dir === 9 ? dllLine("1210:2d4", noun)
      : dllLine("1210:2f6", noun, DIRECTION_NAMES[far.exit.direction]);
    ctx.sendToRoomAt?.(far.room.coords, line);
  }
}

/** BASH's chance in 100 on a type 7 / 0xb exit (F-057); 0 or less never opens it. */
export const bashChance = (str: number, exit: Pick<RoomExit, "para2">): number => str + exit.para2;

function bashSelfInjury(ctx: CommandContext, rng: Rng): void {
  // F-057: GENRDN(0,100) < 25 -> GENRDN(1,4) damage. GENRDN(1,4) = .NET Random.Next(1,4)
  // = [1,3] (exclusive top), so the faithful mirror is roll(1,3) — the old roll(1,4)
  // could produce a 4 the DLL never does. Oracle injury values {3,3,1} matched the
  // captured genrnd(1,4) draws exactly.
  if (rng.roll(0, 99) < 25) {
    const damage = rng.roll(1, 3);
    ctx.player.hp -= damage;
    ctx.send(dllLine("11b8:353", damage));
  }
}

export function isDoorOpen(room: Room, exit: RoomExit): boolean {
  if (!isDoorType(exit.type)) return true;
  const ds = room.doorStates.get(exit.direction);
  // No runtime record yet: the DAT word decides, as getDoorState seeds it (read-only here: a render must not create one)
  if (!ds) return (exit.type === ExitType.Locked ? exit.para2 : exit.para1) === 0;

  if (exit.type === ExitType.Locked) {
    return !ds.locked && !ds.bolted;
  }
  // WoodBolted / IronBolted: open when neither locked nor bolted
  return !ds.locked && !ds.bolted;
}

/**
 * `display_visible_exits`: types 2 and 7 print "open/closed door", type 0xb
 * "open/closed gate", and up/down print all three as line with the direction
 * "above"/"below" (look.ts `obviousExitsLine`). Live 2026-10-17: Inner Gate 1331 (remoteDeskLegs); live
 * (remotetrap.json).
 */
export function doorLabel(room: Room, exit: RoomExit): string | null {
  if (!isDoorType(exit.type)) return null;
  const noun = exit.direction >= 8 /* up, down */ ? "trap door" : exit.type === ExitType.IronBolted ? "gate" : "door";
  return `${isDoorOpen(room, exit) ? "open" : "closed"} ${noun}`;
}
