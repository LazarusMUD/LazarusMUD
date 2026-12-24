import { type Direction, DIRECTION_NAMES } from "../types/common.js";
import { ExitType, type RoomExit } from "../types/templates.js";
import type { Room } from "../types/world.js";
import type { CommandContext, CommandHandler } from "./dispatch.js";
import { getDoorState, farDoor, parseDirection, setDoorWord } from "./doors.js";
import { armDoorRelock } from "../world/exitRelock.js";
import { defaultRng } from "../util/rng.js";
import { insideAutocombat } from "../player/autocombat.js";
import { roomCast } from "../quests/host.js";
import { givenName } from "../player/names.js";
import { dllLine } from "../originals/text.js";

/**
 * DLL `_CMD_PICKLOCK` — the lock-picking ACTION for the F-005
 * `picklocks` skill. Rides the existing door plumbing (`doors.ts`
 * open/close/lock/bash + `DoorState.locked/bolted`); this is a handler on
 * finished plumbing, not a new subsystem. See F-113.
 *
 * Fidelity: Behavior-Verified (relaxed tier, ADR-0006 §2a) — F-113 CLOSED
 * 2026-08-27. The gate, roll, seven strings, directional room-TELL and the
 * per-outcome delay split are all decompile-transcribed and oracle-diffed clean
 * (strings + room-TELL live-captured; the three +2 `_ADD_DELAY` sites are
 * Source-Confirmed at, giving +2 on every
 * success/no-attempt path and +4 on a real Locked/bolted failure). The bolted-door
 * FAILURE trap-spring (room `picktrap`, 43 rooms) casts through the driven room-cast
 * port (SYS-spells/deferred-hooks, session 58).
 */

// `_CMD_PICKLOCK` reads its direction with `_PARSE_COMMAND` (index <= 9): the command trie, shared with the door
// verbs (doors.ts `parseDirection`; driven over twenty words in door-open.json: `eas` is east, `ea` is not).
// _CMD_PICKLOCK breaks autocombat (IS_INSIDE_AUTOCOMBAT -> DISPLAY_AUTOCOMBAT_BROKEN
// -> KILL_AUTOCOMBAT) AFTER the bare-command check but BEFORE parsing the direction,
// so even a bad-direction `picklock xyzzy` breaks combat, then syntax-refuses.
function breakAutocombat(ctx: CommandContext): void {
  if (insideAutocombat(ctx.player)) {
    ctx.player.combatTarget = null;
    ctx.player.autocombatMonster = null;
    ctx.player.autocombatPlayer = null;
    ctx.send(`\x1b[0;33m${dllLine("1188:484")}`);
    ctx.sendPrompt?.(); // `_DISPLAY_AUTOCOMBAT_BROKEN`'s `_PRF_PROMPT`
  }
}

// _CMD_PICKLOCK object fill (dll-strings): IronBolted -> "gate"
// Locked/WoodBolted -> "door".
function doorObject(exit: RoomExit): string {
  return exit.type === ExitType.IronBolted ? "gate" : "door";
}

// Success: flip this side's lock/bolt, propagate to the connected room's opposite
// exit (doors.ts updateBothSides), broadcast the directional line to the room
// (TELL_ROOM), then the self-facing confirmation. Strings verbatim from dll-strings
// selector 11b8: up 0x102e, down 0x105d, lateral 0x108c, self-confirm 0x10bb.
function pickSuccess(ctx: CommandContext, exit: RoomExit, dir: Direction): void {
  const obj = doorObject(exit);

  // `_CMD_PICKLOCK`: this side -> word 1 (closed, unlocked) and the relock armed; the far side too
  // when its reverse exit leads back (type 2: a 7 / 0xb or 2 far side; 7 / 0xb: a 7 / 0xb far side).
  const room = ctx.world.getRoom(ctx.player.room)!;
  setDoorWord(room, exit, 1);
  armDoorRelock(ctx.world, room, exit);
  const far = farDoor(ctx, exit, exit.type === ExitType.Locked
    ? [ExitType.WoodBolted, ExitType.IronBolted, ExitType.Locked] : [ExitType.WoodBolted, ExitType.IronBolted]);
  if (far) {
    setDoorWord(far.room, far.exit, 1);
    armDoorRelock(ctx.world, far.room, far.exit);
  }

  let roomMsg: string;
  if (dir === 8) {
    roomMsg = dllLine("11b8:102e", givenName(ctx.player), obj);
  } else if (dir === 9) {
    roomMsg = dllLine("11b8:105d", givenName(ctx.player), obj);
  } else {
    roomMsg = dllLine("11b8:108c", givenName(ctx.player), obj, DIRECTION_NAMES[dir]);
  }
  // F-113 residual: the DLL calls _TELL_ROOM unconditionally here (no hidden gate in
  // the decompile), so this pass broadcasts unconditionally. The confirm-capture pins
  // whether a hidden picker suppresses the room line.
  ctx.sendToRoom(roomMsg, true);

  ctx.send(dllLine("11b8:10bb", obj));
}

export const picklockCommand: CommandHandler = {
  name: "picklock",
  priority: 10,
  execute(ctx: CommandContext): void | { fallthrough: true } {
    const raw = ctx.args.trim();

    // `_MARGC == 1`: a bare `picklock` (no argument) returns before the autocombat
    // break WITHOUT printing — which in the DLL routes the raw line to the speech
    // path (F-019). ORACLE-CONFIRMED 2026-08-26 (fixtures/ninja/picklock-f113.json):
    // bare `picklock` at the live game prints `You say "picklock"`, NOT a syntax
    // line and NOT silence. So fall through to speech rather than swallowing it.
    if (raw === "") return { fallthrough: true };

    breakAutocombat(ctx);

    // _PARSE_COMMAND: an argument that is not a direction index (<= 9) -> syntax
    // refusal. dll-strings.
    const dir = parseDirection(raw);
    if (dir === null) {
      ctx.send(dllLine("11b8:10ff"));
      return;
    }

    const room = ctx.world.getRoom(ctx.player.room);
    if (!room) return;

    const exit = room.template.exits.find((e) => e.direction === dir);
    if (!exit) {
      // DLL: an exit with no destination (0,0) skips the whole block -> generic
      // fail with NO delay applied.
      ctx.send(dllLine("11b8:10de"));
      return;
    }

    // "any try gives the player away": cmd_picklock clears sneaking and hiding when the direction parses and the exit exists, before the
    // type branch (driven valid-arg-clears.json P-*: every door / open exit clears; no exit, junk word and bare PICKLOCK keep both)
    ctx.player.sneaking = false;
    ctx.player.hidden = false;
    // DLL site (A): +2 delay is applied on entry for ANY existing exit, before the
    // type branch, so it lands on every outcome below (success and failure).
    ctx.player.actionDelay += 2;

    const rng = ctx.rng ?? defaultRng;

    if (exit.type === ExitType.Locked) {
      // GATE: picklocks > 0, else skip the roll (no draw) and fall to failure.
      // NO ability-id check (unlike bash/smash). chance = doorDifficulty + picklocks
      // where doorDifficulty is the per-exit Para3 (Long @room+944, decompile word
      // offset 0x1d8). GENRDN(0,100) = [0,99] (ADR-0003); success iff roll < chance.
      if (ctx.player.picklocks > 0) {
        const roll = rng.roll(0, 99);
        const chance = exit.para3 + ctx.player.picklocks;
        if (roll < chance) {
          pickSuccess(ctx, exit, dir);
          return;
        }
      }
      // DLL site (B): the Locked failure / no-skill path adds a SECOND +2 delay
      // (net +4 on failure vs +2 on success). F-113 confirm-capture verifies this.
      ctx.player.actionDelay += 2;
      ctx.send(dllLine("11b8:10de"));
      return;
    }

    if (exit.type === ExitType.WoodBolted || exit.type === ExitType.IronBolted) {
      const ds = getDoorState(room, dir);
      // DLL bolt-state guard (0x1ba==2 && 0x1bb==0): only a currently-bolted door is
      // pickable. Otherwise the DLL jumps to the generic fail BEFORE the second
      // delay, so this path keeps just the site (A) +2.
      if (!ds.bolted) {
        ctx.send(dllLine("11b8:10de"));
        return;
      }
      // chance = doorDifficulty + picklocks; bolted difficulty is the per-exit Para2
      // (Int @room+924, decompile word offset 0x1ce).
      if (ctx.player.picklocks > 0) {
        const roll = rng.roll(0, 99);
        const chance = exit.para2 + ctx.player.picklocks;
        if (roll < chance) {
          pickSuccess(ctx, exit, dir);
          return;
        }
      }
      // DLL site (C): the bolted failure / no-skill path adds a SECOND +2 delay
      // (net +4 on a bolted-fail), applied BEFORE the trap-spring check below —
      // confirmed at.
      ctx.player.actionDelay += 2;
      // A trapped lock: the room's pick-lock trap spell (room +0x5EE `picktrap`) is cast on the picker, whose own text
      // replaces the fail line (cmd_picklock, door / gate branch only, after the second delay).
      const trap = room.template.pickTrap ?? 0;
      if (trap !== 0) {
        roomCast(ctx, trap);
        return;
      }
      ctx.send(dllLine("11b8:10de"));
      return;
    }

    // Exit exists but is not a door type: the DLL else-branch jumps to the generic
    // fail after only the site (A) +2.
    ctx.send(dllLine("11b8:10de"));
  },
};
