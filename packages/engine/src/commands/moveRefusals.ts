/**
 * The `_MOVE_USER` exit-type refusal strings and the tests behind them (doors, class/race/level, toll, trap, key,
 * alignment) (split from commands/move.ts, SYS-platform-beta/file-splits, review R2).
 */

import { C } from "./colors.js";
import { ExitType, type RoomExit } from "../types/templates.js";
import type { DoorState } from "../types/world.js";
import { dll, dllLine } from "../originals/text.js";
import { s16 } from "../util/int16.js";

/**
 * The `_MOVE_USER` exit-type refusal strings (SYS-doors/exit-refusals), each driven as REAL DLL bytes
 * (configs/exit_refusals.json -> fixtures/truth-tables/exit-refusals.csv, diffed by
 * exitRefusals.truthTable.test.ts). The comment is the 1118 string offset; the prefix each string
 * carries on the wire is the PRF it follows: aaa = `ESC[1;31;40m` (bold red), 768 = line clear (the
 * engine's `C.white`, live 37;40), b19 = line clear + `ESC[1;33m`, none = bare.
 */
export const exitRefusals = () => ({
  /** type 2 locked (any non-zero state word, mode != 5), PRF aaa. */
  lockedDoor: `${C.bRed}${dllLine("1118:aee")}`,
  /** type 7 wood door, state (1,0) closed/unbolted, PRF aaa. */
  woodClosedUnbolted: `${C.bRed}${dllLine("1118:ca1")}`,
  /** type 7 wood door, state (2,0) bolted, PRF aaa. */
  woodBolted: `${C.bRed}${dllLine("1118:cb6")}`,
  /** type 0xb iron gate, state (1,0). */
  ironClosedUnbolted: `${C.bRed}${dllLine("1118:c77")}`,
  /** type 0xb iron gate, state (2,0). */
  ironBolted: `${C.bRed}${dllLine("1118:c8c")}`,
  /** types 0xd (class) and 0xe (race), PRF 768. */
  restricted: `${C.white}${dllLine("1118:d34")}`,
  /** type 0xf level: below the minimum / above the maximum, PRF 768. */
  levelTooLow: `${C.white}${dllLine("1118:d57")}`,
  levelTooHigh: `${C.white}${dllLine("1118:d94")}`,
  /** type 0xc, and a sprung trap (9/0x18 state 2) outside mode 7: bare (the f9f0 command gate adds PRF 768). */
  noExit: dllLine("1118:cd2"),
  /** type 3 with no item and no message record for para2: bare. */
  keyMissing: dllLine("1118:b8b"),
  /** type 0x10 shut with no message line 3, PRF 768 (this string has no CR of its own). */
  notNow: dll("1118:e6e"),
});

/**
 * Types 2 / 7 / 0xb. The DLL's state word (type 2: para2 @ +0x39c; 7 and 0xb: para1 lo/hi @ +0x374)
 * is 0 open, 1 closed-unlocked/unbolted, 2 locked/bolted. The engine carries it as {locked, bolted}
 * (doors.ts: close sets locked on 7/0xb and bolted on 2; lock then sets bolted / locked), so a door is
 * OPEN iff neither flag is set, and on 7/0xb the bolted flag separates state 2 (`closed!`) from state 1
 * (`Closed!`). No state record = the closed/locked default (getDoorState). Mode 5 passing a type-2 door has no caller:
 * `cmd_bash`'s one `move_user(..., 5)` sits under an EXIT_KEY test inside its door/gate branch, never true
 * (no-finding: dead code in vanilla, SYS-doors/exit-mode-bypass).
 */
export function doorExitRefusal(exit: RoomExit, ds: Pick<DoorState, "locked" | "bolted"> | undefined): string | null {
  const locked = ds?.locked ?? true;
  const bolted = ds?.bolted ?? true;
  if (!locked && !bolted) return null;
  switch (exit.type) {
    case ExitType.Locked:
      return exitRefusals().lockedDoor;
    case ExitType.WoodBolted:
      return bolted ? exitRefusals().woodBolted : exitRefusals().woodClosedUnbolted;
    case ExitType.IronBolted:
      return bolted ? exitRefusals().ironBolted : exitRefusals().ironClosedUnbolted;
    default:
      return null;
  }
}

/**
 * Types 0xd / 0xe / 0xf. Class and race: `para1 == 0` denies `para2` (when non-zero), else only
 * `para1` may pass. Level: below `para1` refuses (when non-zero), above `para2` refuses (when non-zero).
 */
export function restrictedExitRefusal(exit: RoomExit, who: { classId: number; raceId: number; level: number }): string | null {
  const why = restrictedExitBars(exit, who);
  return why ? exitRefusals()[why] : null;
}

/** The test behind `restrictedExitRefusal`, with no game text (content/exitReach.ts runs it on a store with no originals loaded). */
export function restrictedExitBars(
  exit: RoomExit, who: { classId: number; raceId: number; level: number },
): "restricted" | "levelTooLow" | "levelTooHigh" | null {
  switch (exit.type) {
    case ExitType.ClassRestricted:
      return idRestricted(exit, who.classId) ? "restricted" : null;
    case ExitType.RaceRestricted:
      return idRestricted(exit, who.raceId) ? "restricted" : null;
    case ExitType.LevelRestricted:
      if (exit.para1 !== 0 && who.level < exit.para1) return "levelTooLow";
      if (exit.para2 !== 0 && who.level > exit.para2) return "levelTooHigh";
      return null;
    default:
      return null;
  }
}

function idRestricted(exit: RoomExit, id: number): boolean {
  if (exit.para1 !== 0) return id !== exit.para1;
  return exit.para2 !== 0 && id === exit.para2;
}

/** Type 4 refusal (bare): `%d` = para1, `%s` = `_PROPER_CURRENCY_NAME(para1, 2)`. */
export function tollRefusal(gold: number): string {
  // `%d` prints the LOW word of para1 as a signed int (40000 -> -25536, driven); the name keys on the whole value.
  return dllLine("1118:c02", s16(gold), gold === 1 ? dll("1138:d05") : dll("1138:cac"));
}

/**
 * Types 9 / 0x18: sub-state 2 (a sprung / locked trap) refuses (bare cd2) outside mode 7; 1 and 4 pass.
 * States 0 and 3 spring the trap (the caller's trap path). Mode 7 passing state 2 is unmodelled:
 * SYS-doors/exit-mode-bypass.
 */
export function trapExitRefusal(state: number): string | null {
  return state === 2 ? exitRefusals().noExit : null;
}

/**
 * Type 3 with no matching item. `lookup(para2)` is the message table. A record found
 * its +4 line goes to the mover in bold yellow (PRF b19, `ESC[1;33m`) when non-empty, and its +0x56 line
 * goes to the room the mover stands in (the mover excluded) when non-empty - the line is a format whose
 * `%s` is `ESC[0;32m` + the mover's name. No record: to the mover, bare.
 */
export function keyExitRefusal(
  para2: number,
  lookup: (id: number) => { line1: string; line2: string } | undefined,
): { user?: string; room?: string } {
  const msg = para2 !== 0 ? lookup(para2) : undefined;
  if (!msg) return { user: exitRefusals().keyMissing };
  return {
    user: msg.line1 ? `${C.bYellowNb}${msg.line1}` : undefined,
    room: msg.line2 ? `${C.bYellowNb}${msg.line2.replace(/%s/g, `\x1b[0;32m%s`)}` : undefined,
  };
}

/**
 * DLL `_MOVE_USER` case 0x14: `(int)evil < para1` refuses as too good, else
 * `(int)evil > para2` refuses as too evil. Both compares are signed 16-bit.
 */
export const alignmentExitRefusals = () => ({
  tooGood: dllLine("1118:dca"),
  tooEvil: dllLine("1118:df5"),
});

export function alignmentExitRefusal(evilPoints: number, exit: RoomExit): "tooGood" | "tooEvil" | null {
  const evil = s16(evilPoints);
  if (evil < s16(exit.para1)) return "tooGood";
  if (evil > s16(exit.para2)) return "tooEvil";
  return null;
}
