import { type Direction, DIRECTION_NAMES } from "../types/common.js";
import { ExitType } from "../types/templates.js";
import type { CommandContext, CommandHandler } from "./dispatch.js";
import { getTrapState, moveUser } from "./move.js";
import type { Room } from "../types/world.js";
import { C } from "./colors.js";
import { givenName } from "../player/names.js";
import { roomCast } from "../quests/host.js";
import { substituteMessage } from "../data/messages.js";
import { defaultRng } from "../util/rng.js";
import { parseFirstWord } from "./commandWords.js";
import { unreadyCommand } from "./equip.js";
import { dllLine } from "../originals/text.js";
import { s16Biased } from "../util/int16.js";

// `_CMD_DISARM` reads its direction with `_PARSE_COMMAND` and gives up (silently) unless the
// word parses to a movement index 0–9 — so directions resolve through the command trie
// (`eas` works, `no` does not), not a keyword list.
function parseDirection(word: string): Direction | null {
  const code = parseFirstWord(word);
  return code !== undefined && code <= 9 ? (code as Direction) : null;
}

export const disarmCommand: CommandHandler = {
  name: "disarm",
  priority: 10,
  execute(ctx: CommandContext) {
    // F-134: `_HANDLE_COMMANDS` case 0x44 calls `_CMD_DISARM` ONLY for exactly
    // `disarm trap <x>` (_MARGC == 3 && SAMEAS(word 2, "trap") — string); every
    // other form jumps to the UNREADY case (switchD caseD_2f → _READY_WEAPON(user,0,...)).
    // Oracle 2026-09-26 (_cmdsurface.probe.ts disarm/unready): `disarm`, `disarm north`,
    // `disarm north trap`, `di` → (silent when unarmed).
    const words = ctx.args.trim().split(/\s+/).filter(Boolean);
    if (words.length !== 2 || words[0].toLowerCase() !== "trap") {
      unreadyCommand.execute({ ...ctx, args: "" });
      return;
    }
    // Not a movement word (`disarm trap xyzzy`, `disarm trap look`): vanilla returns with
    // only the prompt (_CMD_DISARM: _PARSE_COMMAND == 0 or index > 9 → return 1).
    const dir = parseDirection(words[1]);
    if (dir === null) return;

    const room = ctx.world.getRoom(ctx.player.room);
    if (!room) return;
    cmdDisarm(ctx, room, dir);
  },
};


/**
 * `cmd_disarm` once `DISARM TRAP <dir>` parsed to a movement index. Driven: fixtures/driven/traps/trap-disarm.json
 * (configs/trap_disarm.json, gen-trap-cases.py; SYS-traps-picklock/trap-spring-port).
 *
 * A spell trap in state 0 / 3 and a trap in state 0 / 3 roll GENRDN(0,100) against the disarm skill (+0x5fd). Success marks the exit disarmed
 * (0 -> 1, 3 -> 4) and queues the re-arm; a SPELL trap's success also tells message para3's triple. A spell trap's failure is the LTRED line and
 * message para4's triple, then state 3 carries the player through the exit (`_MOVE_USER(dir, 7)`) and anything else casts room spell para1 on him
 * (knocked down if that took him from above 0 to 0 or below). A trap's near miss (skill > roll - 10) is only the LTRED line; a bad miss is the
 * para4 triple, then the same carry or HP -= GENRDN(para1/2, para1+1) with the knock-down. A spell trap in any other state answers nothing; a trap
 * in another state, and any other exit, get the LTRED line.
 */
function cmdDisarm(ctx: CommandContext, room: Room, dir: Direction): void {
  const p = ctx.player;
  const exit = room.template.exits.find((e) => e.direction === dir);
  const dirName = DIRECTION_NAMES[dir];
  const failed = (): void => ctx.send(`${C.bRed}${dllLine("11e8:25c9", dirName)}`);
  /** The message triple: line 2 to this room, line 3 to the room behind the exit (clear-line + yellow, the name green), line 1 to the player in green. */
  const triple = (id: number): void => {
    const msg = id > 0 ? ctx.gameData.messages.get(id) : undefined;
    if (!msg) return;
    const who = `\x1b[0;32m${givenName(p)}`;
    ctx.sendToRoom(`${C.bYellowNb}${substituteMessage(msg.line2, [who])}`, true);
    ctx.sendToRoomAt?.(exit!.destination, `${C.bYellowNb}${substituteMessage(msg.line3, [who])}`);
    ctx.send(`\x1b[0;32m${msg.line1}`);
  };
  const knockOut = (wasUp: boolean): boolean => {
    if (wasUp && p.hp <= 0) {
      ctx.dropsToGround?.();
      return true;
    }
    return false;
  };
  if (!exit || (exit.type !== ExitType.Trap && exit.type !== ExitType.TrapSpell)) return failed();
  const ts = getTrapState(room, exit);
  const spell = exit.type === ExitType.TrapSpell;
  if (ts.trapState !== 0 && ts.trapState !== 3) {
    if (!spell) failed(); // a spell trap in another state answers nothing
    return;
  }
  const rng = ctx.rng ?? defaultRng;
  const roll = rng.roll(0, 99); // GENRDN(0,100)
  const skill = s16Biased(p.disarmTraps);
  if (skill > roll) {
    ctx.send(dllLine("11e8:252c", dirName));
    ts.trapState = ts.trapState === 0 ? 1 : 4;
    if (spell) triple(exit.para3);
    ctx.world.exitRelock.add(room.coords, dir, 1); // re-armed 300 s later (world/exitRelock.ts)
    return;
  }
  if (spell) {
    failed();
    triple(exit.para4);
    if (ts.trapState === 3) {
      moveUser(ctx, dir, 7);
      return;
    }
    const wasUp = p.hp > 0;
    roomCast(ctx, exit.para1);
    knockOut(wasUp);
    return;
  }
  if (skill > roll - 10) return failed(); // a near miss is harmless
  triple(exit.para4);
  if (ts.trapState === 3) {
    moveUser(ctx, dir, 7);
    return;
  }
  const wasUp = p.hp > 0;
  p.hp = s16Biased(p.hp - rng.roll(Math.floor(exit.para1 / 2), exit.para1)); // GENRDN(para1/2, para1+1)
  p.dirty = true;
  knockOut(wasUp);
}
