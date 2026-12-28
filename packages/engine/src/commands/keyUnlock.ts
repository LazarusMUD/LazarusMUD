import { ExitType, type ItemTemplate, type RoomExit } from "../types/templates.js";
import type { Room } from "../types/world.js";
import { oppositeDirection, type Direction } from "../types/common.js";
import type { CommandContext } from "./dispatch.js";
import { getDoorState, parseDirection } from "./doors.js";
import { armDoorRelock } from "../world/exitRelock.js";
import { dllLine } from "../originals/text.js";

/** Item type 7: the only type `_CMD_USE` hands a direction to (`[0x17a] != 7`). */
export const KEY_ITEM_TYPE = 7;

/**
 * F-164 — `USE <key> <dir>`: `_CMD_USE` parses the word after the key with
 * `_PARSE_COMMAND`; a direction (index 0-9) goes to `_USE_NO_TARGET`, anything else
 * (no word, a non-direction) does nothing at all. Returns whether the key was "used": the caller then
 * charges it (`_DEDUCT_ITEM_CHARGE`), which happens on an unlock AND on line.
 *
 * - no exit that way: nothing printed, not used.
 * - type 2 whose para1 is this key: para2 2 -> 1 (locked -> closed), mirrored on the destination's
 *   reverse exit when it is a type 2 pointing back; else.
 * - type 7 / 0xb whose para4 is this key: para1 2 -> 1, mirrored likewise (7 or 0xb); with
 *   `door` (7) / `gate` (0xb), else.
 * - anything else: `line `, not used.
 * Every line is bare (no SGR). Live 2026-10-11, every branch: fixtures/multisession/keyunlock.json
 * (2235 type 2 obsidian key, Jail Cell 42 type 0xb jail key). The relock timer `_ADD_EXIT_TO_LIST`
 * arms (type 2: para4, 7/0xb: para3, min 1) is SYS-doors/relock.
 */
export function useKeyOnExit(ctx: CommandContext, key: ItemTemplate, rest: string): boolean {
  if (rest.length === 0) return bareKeyOutOfBounds(ctx, key);
  const dir = parseDirection(rest.split(" ")[0]!);
  if (dir === null) return false;
  const room = ctx.world.getRoom(ctx.player.room);
  const exit = room?.template.exits.find((e) => e.direction === dir);
  if (!room || !exit) return false;

  if (exit.type === ExitType.Locked && exit.para1 === key.id) {
    // Engine type-2 door state: `locked` = DLL state 2, `bolted` = closed (doors.ts).
    const ds = getDoorState(room, dir);
    if (!ds.locked) {
      ctx.send(dllLine("1178:129"));
      return true;
    }
    const mirror = mirroredState(ctx, room, exit, dir, [ExitType.Locked]);
    for (const s of [ds, mirror?.ds]) if (s) s.locked = false;
    armDoorRelock(ctx.world, room, exit); // 46575: both sides armed (para4)
    if (mirror) armDoorRelock(ctx.world, mirror.room, mirror.exit);
    ctx.send(dllLine("1178:104"));
    return true;
  }

  if ((exit.type === ExitType.WoodBolted || exit.type === ExitType.IronBolted) && exit.para4 === key.id) {
    // Engine 7/0xb door state: `bolted` = DLL state 2, `locked` = closed (doors.ts).
    const noun = exit.type === ExitType.WoodBolted ? "door" : "gate";
    const ds = getDoorState(room, dir);
    if (!ds.bolted) {
      ctx.send(dllLine("1178:170", noun));
      return true;
    }
    const mirror = mirroredState(ctx, room, exit, dir, [ExitType.WoodBolted, ExitType.IronBolted]);
    for (const s of [ds, mirror?.ds]) if (s) { s.bolted = false; s.locked = true; }
    armDoorRelock(ctx.world, room, exit); // 46624: both sides armed (para3)
    if (mirror) armDoorRelock(ctx.world, mirror.room, mirror.exit);
    ctx.send(dllLine("1178:143", noun));
    return true;
  }

  ctx.send(dllLine("1178:188", key.name));
  return false;
}

/**
 * A bare `USE <key>` reaches `use_no_target` with dir = CMD_USE (22), and the key code reads the exit tables past their ten
 * entries ((sic); struct room offsets). exits[22] is exitpar1s[7] (+0x390): non-zero when the
 * southwest exit has a para1, which is when the DLL goes on to the lock tests. Those read exittypes[22] = the low word of
 * exitpar1s[6] (southeast), exitpar1s[22] = exitpar3s[7], exitpar4s[22] = monsters[12] (run time). Census of rooms.json
 * (2026-10-25, `use-key-bare-oob`): 193 rooms have exits[22] != 0; none has the low word at 7 or 11, and the five at
 * 2 hold a para3 of 0 or 1, which no key item has, so the only line is the mismatch one, with no charge (rc 0). A key
 * number is never 0 or 1, so the unlock arms stay dormant: any other regime (a monster in slot 12) is outside what is read.
 */
function bareKeyOutOfBounds(ctx: CommandContext, key: ItemTemplate): boolean {
  const room = ctx.world.getRoom(ctx.player.room);
  const sw = room?.template.exits.find((e) => e.direction === 7);
  if (!sw || sw.para1 === 0) return false;
  ctx.send(dllLine("1178:188", key.name));
  return false;
}

/** The destination room's reverse exit state, when that exit leads back here and has one of `types`. */
function mirroredState(ctx: CommandContext, room: Room, exit: RoomExit, dir: Direction, types: ExitType[]) {
  const dest = ctx.world.getRoom(exit.destination);
  const back = oppositeDirection(dir);
  const rev = dest?.template.exits.find((e) => e.direction === back);
  if (!dest || !rev || !types.includes(rev.type)) return null;
  const c = rev.destination;
  if (c.map !== room.coords.map || c.x !== room.coords.x || c.y !== room.coords.y || c.z !== room.coords.z) return null;
  return { room: dest, exit: rev, ds: getDoorState(dest, back) };
}
