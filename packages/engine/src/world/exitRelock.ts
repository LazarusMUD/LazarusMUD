import type { Direction, RoomCoords } from "../types/common.js";
import { DIRECTION_NAMES } from "../types/common.js";
import { ExitType, type RoomExit } from "../types/templates.js";
import type { DoorState, Room } from "../types/world.js";
import type { GameLoop } from "../loop.js";
import type { WorldState } from "./state.js";
import { C } from "../commands/colors.js";
import type { GameMessage } from "../types/templates.js";
import { substituteMessage } from "../data/messages.js";
import { dllf, dllLine } from "../originals/text.js";
import { s16 } from "../util/int16.js";

/**
 * The exit relock list (head / `0008` tail) and its timer. SYS-doors/relock.
 *
 * DLL citation
 *   `_ADD_EXIT_TO_LIST`: append a node {room, map, dir, count (a byte)} at the tail and
 *     `_MY_RTKICK(* count, _BACKGROUND_UPDATE_EXITS)`. = 300 (driven
 *     fixtures/driven/doors/*.json `relockSecs`; the DLL's initialised data word, no writer).
 *   `_MY_RTKICK`: the module's ONE timer queue (loop.ts `KickQueue`, shared with the background cycles), sorted
 *     by due time = clock + delay, an UNSIGNED 32-bit sum of the SIGN-EXTENDED delay; `_PERFORM_KICKS`
 *  fires every due kick, a kick armed inside the pass included (at most 1000 a pass), at the top of
 *     `_BACKGROUND_FAST`, after the clock (+1 per FAST = 1 s) steps (mechanics/timing-and-ticks.md).
 *     A relock armed in the engine goes through `onArm` onto that queue (`armExitRelock`, SYS-action-delay/kick-order-residuals),
 *     so its place among the cycles due the same second is the DLL's (the most recently armed runs first). Driven
 *     (configs/background_fast_passes.json, relock-readd-pos / -neg): a delay of 300 x 110 = 33000 is -32536 as an int, and
 *     its node's `when` reads back 0xFFFF80E9: due in ~2^32 seconds, i.e. never.
 *   `_BACKGROUND_UPDATE_EXITS`: EVERY kick works the list HEAD, not the node that armed it
 *     count - 1; non-zero -> append a copy with the new count (a new kick), else the per-type reset; unlink the head.
 *
 * Producers (re-analyst census 2026-10-18, 19 call sites): OPEN (both sides), BASH via (both sides)
 * key USE and PICKLOCK (both sides), DISARM (type 9, count 1), SEARCH's reveal (type 6, count 1). CLOSE and LOCK
 * arm nothing. The count is `field < 2 ? 1 : field` of para3 (7/0xb, +0x3b0+4d) or para4 (type 2, +0x3d8+4d).
 *
 * Resets: type 2 (para2 -> 2), 7 / 0xb (state -> 2 unless para2 > 0 or already 2), each with the bold white room
 * line; 9 / 0x18 trap state 1 -> 0, 4 -> 3 (silent); type 6 re-hide (`rehideWord`, silent); type 0x10 the timed
 * toggle (`toggleExit`: flip para3, the room line, re-arm with para2). SYS-doors/hidden-rehide, driven:
 * fixtures/driven/doors/door-relock.json.
 *
 * The boot pass (`bootResetExits`, `_PRELOAD_AND_GENERATE_BUFFERS`) runs the same per-type reset
 * over every room once at startup, with no room lines, no para2 exception for 7 / 0xb, and type 0x10 ARMED
 * (`_ADD_EXIT_TO_LIST(.., para2)`) instead of toggled. It runs over the SAVED room records (world/roomState.ts): a SEARCH
 * reveal is re-hidden and every door relocked, but a timed exit keeps the word it was saved with (only re-armed), and so
 * does every type the pass skips (SYS-doors/exit-state-persists).
 */
export const RELOCK_SECONDS = 300;

export interface RelockNode {
  coords: RoomCoords;
  dir: Direction;
  count: number;
}

export class ExitRelockList {
  /** In list order (`_ADD_EXIT_TO_LIST` appends at the tail; a kick works the head). */
  readonly nodes: RelockNode[] = [];
  /** Pending kicks' due times, ascending (`_MY_RTKICK` inserts after every kick due at the same time). Standalone use (unit tests, the boot pass
   *  before the loop exists); once `setArm` has hooked the shared timer queue the kicks live there and this stays empty. */
  readonly kicks: number[] = [];
  /** The kick clock: +1 per FAST tick. Standalone use only (see `kicks`). */
  clock = 0;
  /** `my_rtkick(delay, update_exits)` on the shared queue (set by `setArm`). */
  private armKick?: (delay: number) => void;

  /** Hooks the shared timer queue: kicks already pending (the boot pass's, due `due - clock` from now) move onto it, in due order. */
  setArm(arm: (delay: number) => void): void {
    this.armKick = arm;
    for (const due of this.kicks.splice(0)) arm(due - this.clock);
  }

  /** `_ADD_EXIT_TO_LIST(room, map, dir, count)`. */
  add(coords: RoomCoords, dir: Direction, count: number): void {
    const c = count & 0xff;
    this.nodes.push({ coords: { ...coords }, dir, count: c });
    // a 16-bit multiply of the full count word (the node keeps its low byte); `_MY_RTKICK` sign-extends it into the UNSIGNED `when`, so a
    // product of 0x8000.. is ~2^32 s away: that kick never fires (driven, see the header; 12/2018's count 1979 chain stops at its first such step)
    const delay = s16(RELOCK_SECONDS * count);
    if (this.armKick) {
      this.armKick(delay);
      return;
    }
    const due = (this.clock + delay) >>> 0; // `when` is an unsigned long: a negative delay is ~2^32 seconds away
    let i = this.kicks.length;
    while (i > 0 && this.kicks[i - 1]! > due) i--;
    this.kicks.splice(i, 0, due);
  }

  /** Empties the list (ADR-0026: the stay-online cleanup's restart step; the caller cancels the loop's pending relock kicks). */
  clear(): void {
    this.nodes.length = 0;
    this.kicks.length = 0;
  }

  /** One kick of `_BACKGROUND_UPDATE_EXITS`: it works the list head, not the node that armed it. */
  fire(reset: (node: RelockNode) => void): void {
    const head = this.nodes[0];
    if (!head) return;
    const left = (head.count - 1) & 0xff;
    if (left !== 0) this.add(head.coords, head.dir, left);
    else reset(head);
    this.nodes.shift();
  }

  /** One FAST tick, standalone: step the clock, then fire every due kick. Under the loop the shared queue fires them (`armExitRelock`). */
  tick(reset: (node: RelockNode) => void): void {
    this.clock++;
    while (this.kicks.length > 0 && this.kicks[0]! <= this.clock) {
      this.kicks.shift();
      this.fire(reset);
    }
  }
}

/** `count = field < 2 ? 1 : field` (a signed compare; the arming sites' clamp). */
export function relockCount(field: number): number {
  return field < 2 ? 1 : field;
}

/** Arm the relock for a door exit: para3 for 7 / 0xb, para4 for type 2 (the field the DLL's arming site reads). */
export function armDoorRelock(world: WorldState, room: Room, exit: RoomExit): void {
  const field = exit.type === ExitType.Locked ? exit.para4 : exit.para3;
  world.exitRelock.add(room.coords, exit.direction, relockCount(field));
}

/** The relock lines (door / gate), after the line-clear preamble (11a8:e). */
export function relockLine(type: ExitType, dir: Direction): string {
  return dllLine(type === ExitType.IronBolted ? "11a8:9b" : "11a8:7a", DIRECTION_NAMES[dir]);
}

/** The relock kick's and the boot pass's message source (`_GET_MESSAGE_DATA`). */
export type ExitMessages = ReadonlyMap<number, GameMessage>;

/** The live para1 of a type-6 exit (`DoorState.hiddenBits`, else the DAT word). */
export function hiddenWord(exit: RoomExit, ds: DoorState | undefined): number {
  return ds?.hiddenBits ?? exit.para1;
}

/** The live para3 of a type-0x10 exit (`DoorState.toggleWord`, else the DAT word); 0 = passable and listed. */
export function toggleWord(exit: RoomExit, ds: DoorState | undefined): number {
  return ds?.toggleWord ?? exit.para3;
}

/**
 * The type-6 re-hide (case 6, and the boot pass's copy): bit 4 (SEARCH's reveal) -> 2; else bit 8 (a remote
 * action's open) -> the lock bits `((1 << n) - 1) << 4` for n = |para2| in 1..10; anything else stays. Both tests read
 * the low byte, a write clears the high word. null = no write.
 */
export function rehideWord(word: number, para2: number): number | null {
  if (word & 4) return 2;
  if (!(word & 8)) return null;
  const n = Math.abs(s16(para2));
  return n >= 1 && n <= 10 ? ((1 << n) - 1) << 4 : null;
}

/** The exit's runtime record, created from the DAT words when it has none yet. */
export function exitStateOf(room: Room, exit: RoomExit): DoorState {
  let ds = room.doorStates.get(exit.direction);
  if (!ds) {
    ds = { ...doorFlagsOf(exit), trapState: exit.para2 };
    room.doorStates.set(exit.direction, ds);
  }
  return ds;
}

/**
 * The type-0x10 toggle (case 0x10): para3 0 -> 2 with the para1 message's line 2 (else)
 * non-zero -> 0 with line 1 (else); %s = the direction. The line
 * goes bold white to the room (11a8:e), and the exit is re-armed with count para2 (a byte: 0 waits 255 rounds).
 */
function toggleExit(world: WorldState, room: Room, exit: RoomExit, messages: ExitMessages, tell: RoomTell): void {
  const ds = exitStateOf(room, exit);
  const closing = toggleWord(exit, ds) === 0;
  ds.toggleWord = closing ? 2 : 0;
  const where = DIRECTION_NAMES[exit.direction];
  const msg = messages.get(exit.para1);
  const line = msg
    ? substituteMessage(closing ? msg.line2 : msg.line1, [where])
    : dllf(closing ? "11a8:5a" : "11a8:38", where);
  tell(room.coords, `${C.bWhiteNb}${line}`);
  world.exitRelock.add(room.coords, exit.direction, exit.para2);
}

type RoomTell = (coords: RoomCoords, text: string) => void;

/**
 * One relock kick's per-type reset of an expired node (driven: fixtures/driven/doors/door-relock.json,
 * world/exitRelock.drivenTrace.test.ts). `tell` is `_TELL_ROOM(room, -1, -1)`: the whole room.
 */
export function resetExit(world: WorldState, node: RelockNode, tell: RoomTell, messages: ExitMessages = new Map()): void {
  const room = world.getRoom(node.coords);
  const exit = room?.template.exits.find((e) => e.direction === node.dir);
  if (!room || !exit) return;
  const ds = room.doorStates.get(node.dir);
  switch (exit.type) {
    case ExitType.Locked:
    case ExitType.WoodBolted:
    case ExitType.IronBolted: {
      if (exit.type !== ExitType.Locked && exit.para2 > 0) return;
      if (doorWordOf(exit, ds) === 2) return;
      room.doorStates.set(node.dir, { ...(ds ?? { trapState: 0 }), locked: true, bolted: true });
      tell(room.coords, `${C.bWhiteNb}${relockLine(exit.type, node.dir)}`);
      return;
    }
    case ExitType.Trap:
    case ExitType.TrapSpell:
      if (ds && (ds.trapState === 1 || ds.trapState === 4)) ds.trapState -= 1;
      return;
    case ExitType.Hidden: {
      const w = rehideWord(hiddenWord(exit, ds), exit.para2);
      if (w !== null) exitStateOf(room, exit).hiddenBits = w;
      return;
    }
    case ExitType.MessageGuard:
      toggleExit(world, room, exit, messages, tell);
      return;
    default:
      return;
  }
}

/**
 * The boot pass's exit loop (`_PRELOAD_AND_GENERATE_BUFFERS`): every room in (map, room) order, every
 * exit with a destination, once at startup. Silent. 2 / 7 / 0xb -> word 2 (no para2 exception here), 9 / 0x18 trap
 * 1 -> 0 and 4 -> 3, 6 the re-hide, 0x10 armed on the relock list with count para2 (its saved word kept). It works on
 * the restored room records (world/roomState.ts `restoreRoomStates` runs first; `reinit == 0`). The
 * DLL runs it in slices over its background cycles (INITRATE 195 records a kick); the engine runs it whole at kick
 * clock 0 (SYS-doors/hidden-rehide regime note).
 */
export function bootResetExits(world: WorldState): void {
  const rooms = world.allRooms().sort((a, b) => a.coords.map - b.coords.map || a.coords.x - b.coords.x);
  for (const room of rooms) {
    for (const exit of [...room.template.exits].sort((a, b) => a.direction - b.direction)) resetExitAtBoot(world, room, exit);
  }
}

/** One exit of `bootResetExits`; a content publish runs it on a new or changed exit (content/liveApply.ts). */
export function resetExitAtBoot(world: WorldState, room: Room, exit: RoomExit): void {
  const ds = room.doorStates.get(exit.direction);
  switch (exit.type) {
    case ExitType.Locked:
    case ExitType.WoodBolted:
    case ExitType.IronBolted:
      if (doorWordOf(exit, ds) !== 2) room.doorStates.set(exit.direction, { ...exitStateOf(room, exit), locked: true, bolted: true });
      break;
    case ExitType.Trap:
    case ExitType.TrapSpell: {
      const t = ds?.trapState ?? exit.para2;
      if (t === 1 || t === 4) exitStateOf(room, exit).trapState = t - 1;
      break;
    }
    case ExitType.Hidden: {
      const w = rehideWord(hiddenWord(exit, ds), exit.para2);
      if (w !== null) exitStateOf(room, exit).hiddenBits = w;
      break;
    }
    case ExitType.MessageGuard:
      world.exitRelock.add(room.coords, exit.direction, exit.para2);
      break;
  }
}

/**
 * `_BACKGROUND_UPDATE_EXITS` as a kick on the loop's timer queue: every `ExitRelockList.add` arms one node (`_ADD_EXIT_TO_LIST` ->
 * `_MY_RTKICK`), and a node reaching the front works the list head (`fire`). Call after the cycles are registered, so
 * a boot-armed relock is a newer node than they are (the DLL's preload arms its timed exits after the boot cycles).
 */
export function armExitRelock(loop: GameLoop, world: WorldState, tell: RoomTell, messages: ExitMessages): void {
  loop.registerKick("relock", () => world.exitRelock.fire((node) => resetExit(world, node, tell, messages)));
  world.exitRelock.setArm((delay) => loop.armKick("relock", delay));
}

/** The DAT word's engine flags (doors.ts `doorFlags`; duplicated here to keep this module leaf-level). */
function doorFlagsOf(exit: RoomExit): { locked: boolean; bolted: boolean } {
  const w = exit.type === ExitType.Locked ? exit.para2 : exit.para1;
  if (exit.type !== ExitType.Locked && exit.type !== ExitType.WoodBolted && exit.type !== ExitType.IronBolted) {
    return { locked: false, bolted: false };
  }
  if (w === 0) return { locked: false, bolted: false };
  if (w === 1) return exit.type === ExitType.Locked ? { locked: false, bolted: true } : { locked: true, bolted: false };
  return { locked: true, bolted: true };
}

/** The DLL state word from the engine flags (doors.ts `doorWord`; duplicated here to keep this module leaf-level). */
function doorWordOf(exit: RoomExit, ds: { locked: boolean; bolted: boolean } | undefined): number {
  if (!ds) return exit.type === ExitType.Locked ? exit.para2 : exit.para1;
  if (!ds.locked && !ds.bolted) return 0;
  if (ds.locked && ds.bolted) return 2;
  return 1;
}
