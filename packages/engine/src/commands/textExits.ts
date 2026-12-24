import { C } from "./colors.js";
import { ExitType, type RoomExit } from "../types/templates.js";
import type { Direction, RoomCoords } from "../types/common.js";
import type { CommandContext } from "./dispatch.js";
import { displayRoom } from "./look.js";
import { moveUser, textExitMessageMove } from "./move.js";
import { updateEncumbrance } from "../player/encumbrance.js";
import { arrivalRoomCast } from "../quests/host.js";
import { substituteMessage } from "../data/messages.js";
import { givenName } from "../player/names.js";
import { DIRECTION_NAMES, oppositeDirection } from "../types/common.js";
import type { Room } from "../types/world.js";
import { getDoorState } from "./doors.js";
import { findItemInInventory, FIND_ANY } from "./items.js";
import { deductCharge } from "./consume.js";
import { moveMonsterDll } from "../world/moveMonster.js";
import { defaultRng } from "../util/rng.js";
import { exitStateOf, relockCount } from "../world/exitRelock.js";
import { dllLine } from "../originals/text.js";

/** What the caller still owes the mover: the number of prompts `_EXECUTE_INPUT` / `_MOVE_USER` print. */
export interface TextExitOutcome {
  prompts: number;
}

/**
 * F-163 — the `_EXECUTE_INPUT` exit loop. It runs only when `_HANDLE_COMMANDS`
 * returned 0 (the engine: no handler resolved, or a handler fell through) and the player has HP > 0,
 * BEFORE the room special command, spellbook cast, LJN actions and speech. It walks the room's exits
 * in direction order and compares the raw input, case-insensitively and whole (SAMEAS), with the 3
 * lines of the para1 message. Live 2026-10-11 (fixtures/multisession/textexits.json): the upper-case form of the line 1 input
 * and the lower-case form move; the same input with two spaces and the same word with a plural s do not (speech).
 *
 * Type 0xa: HoldPerson / stunned refuse with no prompt; otherwise the sneak and
 * hide bits are cleared and `_MOVE_USER(dir, 4)` runs (moveByTextExit). Type 0xc is a remote action
 * on another exit (remoteAction). Returns null when nothing matched (the input goes on to speech).
 */
export function tryTextExit(ctx: CommandContext, input: string): TextExitOutcome | null {
  if (ctx.player.hp <= 0 || followClaims(input)) return null;
  const room = ctx.world.getRoom(ctx.player.room);
  if (!room) return null;
  const typed = input.toLowerCase();
  for (let dir = 0; dir <= 9; dir++) {
    const exit = room.template.exits.find((e) => e.direction === dir);
    if (!exit || (exit.type !== ExitType.CompanionPortal && exit.type !== ExitType.Blocked)) continue;
    const msg = exit.para1 ? ctx.gameData.messages.get(exit.para1) : undefined;
    if (!msg || ![msg.line1, msg.line2, msg.line3].some((l) => l.toLowerCase() === typed)) continue;
    if (exit.type === ExitType.Blocked) {
      const acted = remoteAction(ctx, exit);
      // A trap sweep leaves through `_MOVE_USER` mode 7, which prints no prompt (live remotetrap2).
      if (acted) return { prompts: acted === "swept" ? 0 : 1 };
      continue;
    }
    if (ctx.player.held) {
      ctx.send(dllLine("1118:945"));
      return { prompts: 0 };
    }
    if (ctx.player.stunned) {
      ctx.send(dllLine("1118:967"));
      return { prompts: 0 };
    }
    ctx.player.sneaking = false;
    ctx.player.hidden = false;
    return moveByTextExit(ctx, exit, dir as Direction);
  }
  return null;
}

/**
 * `_CMD_FOLLOW` (command table FO..FOLLOW) returns 1 for an unknown target, so `_HANDLE_COMMANDS` eats
 * the 81 `follow path` / `line line 2` exit lines before the exit loop: live 2026-10-11, `follow path`
 * `line ` (fixtures/multisession/keyunlock.json). The engine has no FOLLOW
 * yet (SYS-party/follow); until it does, such input must still never reach the loop.
 */
export function followClaims(input: string): boolean {
  const verb = input.split(" ")[0]!.toLowerCase();
  return verb.length >= 2 && "follow".startsWith(verb);
}

/**
 * `_MOVE_USER(u, dir, 4)` for a type-0xa exit (preamble, case 10 at :2695-2790).
 * Mode 4 skips the sneak roll, the departure free attack and the commit path. The case-10 body moves
 * the player (: room + trail); its drag-partner move never runs (movedrag is set only by `drag_user`, how 2, and how 4
 * leaves the partner where he lies, his drag link and search flag kept: driven drag_portal_legs.json), then prints para3's line2 to the old
 * room, line3 to the new room, line1 to the mover, the room, and a prompt; then prints a
 * second prompt (live: two prompts after the room). A para3 with no message `break`s onto the open
 * path (the one shipped case is 1/1540 down).
 */
function moveByTextExit(ctx: CommandContext, exit: RoomExit, dir: Direction): TextExitOutcome {
  // `_MOVE_USER` ends hiding, resting and meditating before anything else, the "too heavy" refusal included; the caller
  //  already cleared sneaking and hiding. Driven: validArgClears X-* (SYS-stealth/sneak-clearing), the engine left R and M set.
  ctx.player.resting = false;
  ctx.player.meditating = false;
  // `line `; mode != 3 returns with no prompt.
  updateEncumbrance(ctx.player, ctx.gameData);
  if (ctx.player.encumbrance > 100) {
    ctx.send(`${C.bWhite}${dllLine("1118:a1b")}`);
    return { prompts: 0 };
  }
  const text = exit.para3 ? ctx.gameData.messages.get(exit.para3) : undefined;
  const destRoom = ctx.world.getRoom(exit.destination);
  if (!text) {
    moveUser(ctx, dir, 4);
    return { prompts: 1 };
  }
  if (!destRoom) {
    ctx.send(`${C.white}${dllLine("1118:cd2")}`);
    return { prompts: 1 };
  }
  return { prompts: textExitMessageMove(ctx, exit, dir, text) ? 2 : 1 };
}


/**
 * A matched type-0xc exit. para4 names a required item: `_FIND_ITEM_IN_INVENTORY`
 * by that item's name; missing it, the loop just moves on (false), else `_DEDUCT_ITEM_CHARGE`. Then
 * (destination room, para3, para2 / 10, para2 % 10) acts on that room's exit in direction
 * para2 % 10: para3's line2 (%s = the player) to the player's room, its line1 to the player, both bare,
 * then the handler for the target's type (jump table, disassembled 2026-10-11): type 6
 * openHiddenExit, 7 / 0xb toggleRemoteDoor, 9 / 0x18 sweepThroughTrap (one
 * shipped target); every other type does nothing more. One prompt, none after a trap sweep.
 */
function remoteAction(ctx: CommandContext, exit: RoomExit): boolean | "swept" {
  if (exit.para4) {
    const item = ctx.gameData.items.get(exit.para4);
    const found = item ? findItemInInventory(ctx.player, item.name, FIND_ANY, ctx.gameData).match : null;
    if (!found) return false;
    deductCharge(ctx.player, "inventory", found.index, found.item, found.template, ctx.gameData, ctx);
  }
  const room = ctx.world.getRoom(exit.destination);
  if (!room) return false;
  return remoteExitAction(ctx, room, exit.para3, Math.trunc(exit.para2 / 10), exit.para2 % 10);
}

/**
 * `(room, msg, code, dir)`: message `msg`'s line2 (%s = the player) to the player's room and its
 * line1 to the player, then the handler for the type of `room`'s exit `dir`. Shared by the type-0xc exit above
 * and the quest script's `remoteaction <room> <msg> <code> <dir>` (quests/script.ts).
 */
export function remoteExitAction(ctx: CommandContext, room: Room, msgId: number, code: number, dir: number): true | "swept" {
  const text = msgId ? ctx.gameData.messages.get(msgId) : undefined;
  if (text?.line2) ctx.sendToRoom(substituteMessage(text.line2, [givenName(ctx.player)]), true);
  if (text?.line1) ctx.send(text.line1);
  const target = room.template.exits.find((e) => e.direction === (dir as Direction));
  if (target?.type === ExitType.Hidden) openHiddenExit(ctx, room, target, code);
  else if (target?.type === ExitType.WoodBolted || target?.type === ExitType.IronBolted) toggleRemoteDoor(ctx, room, target);
  else if ((target?.type === ExitType.Trap || target?.type === ExitType.TrapSpell) && sweepThroughTrap(ctx, room, target)) {
    return "swept";
  }
  return true;
}

/**
 * (types 9 / 0x18; disassembled 2026-10-17, `scripts/ne-disasm.py 130 --reloc`). Only a trap
 * whose state word (+0x39c, `trapState`) is 2 acts; it writes nothing, arms no timer and prints nothing itself. Every
 * online user standing in the room, by channel, goes through with `_MOVE_USER(user, dir, 7)`: mode 7 is the one mode
 * state 2 lets through, onto case 9's body: GENRDN(para1 / 2, para1 + 1) damage, para3's line2 to the
 * room left and line3 to the room entered, the move, then line1 (ESC[0;32m) and the room to the mover; mode 7 prints
 * no prompt. Then every monster in the room's slots goes through with `_MOVE_MONSTER(mon, dir, -1, 1)`. Live
 * 2026-10-17 (multisession/remotetrap2.json, 6/993 `push button`): the channel-0 mage fell first (draws 24, 25 at
 * 0002:49CF), the channel-1 ninja after, and the mage saw it fall in.
 */
function sweepThroughTrap(ctx: CommandContext, room: Room, exit: RoomExit): boolean {
  const ds = room.doorStates.get(exit.direction);
  if ((ds?.trapState ?? exit.para2) !== 2) return false;
  const rng = ctx.rng ?? defaultRng;
  const movers = [...room.players]
    .map((id) => ctx.world.getPlayer(id))
    .filter((p): p is NonNullable<typeof p> => p != null)
    .sort((a, b) => (ctx.world.channelOf(a.id) ?? 0) - (ctx.world.channelOf(b.id) ?? 0));
  const text = exit.para3 ? ctx.gameData.messages.get(exit.para3) : undefined;
  for (const p of movers) {
    const pctx = p.id === ctx.player.id ? ctx : ctx.contextFor?.(p.id);
    if (!pctx || !ctx.world.getRoom(exit.destination)) continue;
    p.hp -= rng.roll(Math.floor(exit.para1 / 2), exit.para1);
    p.dirty = true;
    // lines 2 and 3 are PRF (ESC[1;33m) + the text over SPR("%s%s", b48 ESC[0;32m, name): the case-5 build
    // (messagePortal), driven by text_exit_arrival.json
    const who = `\x1b[0;32m${givenName(p)}`;
    if (text?.line2) pctx.sendToRoom(`${C.bYellowNb}${substituteMessage(text.line2, [who])}`, true); // the room left, the mover excluded
    const from = { ...p.room };
    // case 9's: the history shift and the arrival room cast, after the damage and para3's
    // line 2 and before line 1 and the room; a teleport the cast makes is overwritten by the position write
    arrivalRoomCast(pctx, exit.destination);
    ctx.world.enterRoom(p, exit.destination, !text?.line3, !text?.line2);
    if (text?.line3) pctx.sendToRoom(`${C.bYellowNb}${substituteMessage(text.line3, [who])}`, true); // the room entered
    if (text?.line1) pctx.send(`\x1b[0;32m${text.line1}`);
    displayRoom({ ...pctx, args: "" });
  }
  const deps = { world: ctx.world, gameData: ctx.gameData, rng, send: (c: RoomCoords, t: string) => ctx.sendToRoomAt?.(c, t) };
  for (const id of [...room.monsters]) {
    const m = id == null ? undefined : ctx.world.getMonster(id);
    if (m) moveMonsterDll(deps, m, exit.direction, true);
  }
  return true;
}

/**
 * . The hidden exit's para1 bits 0x10..0x2000 are locks. Code 0 clears them all; code n
 * (1-10) clears bit 0x10 << (n-1), but when the exit's para2 >= 0 only if the next bit up is already
 * clear (the locks must go in order); a code above 10 changes nothing. With every lock clear, para1
 * becomes 8 (passable and listed), the re-hide timer is armed (`_ADD_EXIT_TO_LIST(.., 1)`:
 * SYS-doors/relock), and the target room, the actor included, gets PRF (ESC[1;37m) + the
 * exit's para3 line1 (%s = the direction), or `line ` with
 * no para3. Repeating it re-opens and re-broadcasts. Live 2026-10-11 (fixtures/multisession/remote.json:
 * 493 push button, 509 pull lever, both single-lock).
 */
function openHiddenExit(ctx: CommandContext, room: Room, exit: RoomExit, code: number): void {
  const ds = exitStateOf(room, exit);
  let bits = ds.hiddenBits ?? exit.para1;
  if (code === 0) bits &= ~0x3ff0;
  else if (code >= 1 && code <= 10) {
    const lock = 0x10 << (code - 1);
    if (code === 10 || exit.para2 < 0 || (bits & (lock << 1)) === 0) bits &= ~lock;
  }
  if ((bits & 0x3ff0) === 0) {
    bits = 8;
    ctx.world.exitRelock.add(room.coords, exit.direction, 1); // before the line (ne-disasm)
    const t = exit.para3 ? ctx.gameData.messages.get(exit.para3) : undefined;
    const where = DIRECTION_NAMES[exit.direction];
    const line = t ? substituteMessage(t.line1, [where]) : dllLine("1210:27e", where);
    ctx.sendToRoomAt?.(room.coords, `\x1b[1;37m${line}`);
  }
  ds.hiddenBits = bits;
}

/**
 * . The code is ignored: the door's state word toggles open (0) -> bolted (2), anything else
 * -> open, and the destination's reverse door (pointing back, type 7 / 0xb) toggles the same way on
 * its own state; each arms the relock timer max(para3, 1) (SYS-doors/relock, SYS-doors/remote-door-relock). Nothing is printed.
 * Desk-sourced (the only shipped targets sit in monster rooms). Engine 7/0xb state: open = neither
 * `locked` nor `bolted`, bolted = both (doors.ts).
 */
function toggleRemoteDoor(ctx: CommandContext, room: Room, exit: RoomExit): void {
  // Each swap is queued to be undone after max(para3, 1) relock counts (:1237, `run_room_exit_action`); the
  // DLL compares para3 unsigned there, which differs from `relockCount` only for a negative para3: no-finding: every shipped
  // remote-action door or gate has para3 0 or 1.
  const flip = (r: Room, d: Direction) => {
    const ds = getDoorState(r, d);
    const open = !ds.locked && !ds.bolted;
    ds.locked = open;
    ds.bolted = open;
    const e = r.template.exits.find((x) => x.direction === d)!;
    ctx.world.exitRelock.add(r.coords, d, relockCount(e.para3));
  };
  flip(room, exit.direction);
  const dest = ctx.world.getRoom(exit.destination);
  const back = oppositeDirection(exit.direction);
  const rev = dest?.template.exits.find((e) => e.direction === back);
  const c = rev?.destination;
  if (dest && rev && c && (rev.type === ExitType.WoodBolted || rev.type === ExitType.IronBolted) &&
      c.map === room.coords.map && c.x === room.coords.x && c.y === room.coords.y && c.z === room.coords.z) {
    flip(dest, back);
  }
}
