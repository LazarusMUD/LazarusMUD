import { seesHidden } from "../player/seeHidden.js";
import type { CommandHandler, CommandOutcome } from "./dispatch.js";
import { dragBitSet } from "../player/dragState.js";
import { dropResidue, C } from "./colors.js";
import { parseFirstWord } from "./commandWords.js";
import { findTarget, MASK_USER_ONLY } from "./party.js";
import { ambiguityLines } from "./items.js";
import { givenName } from "../player/names.js";
import { hearsRoomLine, ROOM_LEVEL_LOW } from "../player/prefs.js";
import { ARENA_ROOM_TYPE, DIRECTION_NAMES, type Direction } from "../types/common.js";
import { arenaSafeIn } from "../world/hangup.js";
import { dllLine } from "../originals/text.js";

/**
 * DRAG (0x55) -> `_CMD_DRAG`. Live: aplusverbs.json (bare silent, `drag nobody`
 * syntax, `drag <healthy>` + the target line) and aplus5a.json (2026-10-14: a downed player dragged, both moves,
 * the release). The carry itself is `_MOVE_USER`'s (commands/move.ts `dragPartner`).
 */
/** `_PARSE_COMMAND` on the third word: the DLL command index of every accepted spelling (0-9 = the ten directions). */
export const dragCommand: CommandHandler = {
  name: "drag",
  priority: 10,
  execute(ctx): void | CommandOutcome {
    // Every call first clears resting (+0x6e2 & 0xfbff) and meditating (+0x7ae & 0xfeff).
    ctx.player.resting = false;
    ctx.player.meditating = false;
    const argv = ctx.args.trim().split(/\s+/).filter(Boolean);
    // Bare DRAG while dragging: the release; else silent (`if (MARGC < 2) return 1`).
    if (argv.length === 0) {
      // The release keys on the bit and names the slot's player: after a teleport cleared the slot alone the name is
      // empty (live draglife: line).
      const d = ctx.player.dragging != null ? ctx.world.getPlayer(ctx.player.dragging) : undefined;
      if (dragBitSet(ctx.player)) ctx.send(dllLine("11b8:144c", d ? givenName(d) : ""));
      ctx.player.dragging = null;
      ctx.player.dragBitOnly = false;
      return;
    }
    // The lookup skips the dragger, so (1494) is
    // unreachable: live `drag hwarelf` by hwarelf -> the syntax line (aplusverbs2.json).
    // `_FIND_ACTION_TARGET` does not return a hidden player to a dragger who can't see hidden (live sneakdrag.json:
    // `drag hhalfthf` at a hidden Hhalfthf -> this line); a dragger with 6e3&0x20 (ability 57) does find it (driven drag_cmd.json).
    const t = findTarget(ctx, argv[0], MASK_USER_ONLY);
    if (t.kind === "ambiguous") return void ctx.send(ambiguityLines(t.names).join("\n")); // 0x20 -> TERMINATE(0)
    dropResidue(ctx); // after the ambiguity list (printed with the residue): `_TERMINATE_MULTIPLE_MATCHES(1)` CLRPRFs (prf-residue census)
    if (t.kind !== "player") return void ctx.send(`${C.bRed}${dllLine("11b8:146c")}`);
    const target = t.p;
    ctx.player.sneaking = false; // 6e2 &= ~4
    ctx.player.hidden = false; // 5ec = 0
    // `_USER_BEING_DRAGGED(target)`: someone already drags it, before the hidden and health tests.
    if (ctx.world.allPlayers().some((q) => q.dragging === target.id)) {
      return void ctx.send(`${C.bRed}${dllLine("11b8:14c1", givenName(target))}`);
    }
    // A hidden target answers the direction syntax unless the dragger sees hidden (6e3&0x20 = ability 57, `player/seeHidden.ts`).
    // `findTarget` already returns a hidden player only to such a dragger, so this arm is the DLL's belt and braces (14df).
    if (target.hidden && !seesHidden(ctx.player, ctx.gameData)) return void ctx.send(dllLine("11b8:14df")); // 14df, trailing space
    if (target.hp > 0) {
      ctx.send(dllLine("11b8:1545", givenName(target))); // 1545
      // The target line goes only to a High-messages target (70b == 0). The room line is `_TELL_ROOM`
      // level 0x14, which also passes only a viewer at High (: level < 0x15 && 70b == 0).
      const high = (id: number) => { const o = ctx.world.getPlayer(id); return !!o && hearsRoomLine(o, ROOM_LEVEL_LOW); };
      if (high(target.id)) ctx.sendToPlayer(target.id, dllLine("11b8:1567", givenName(ctx.player))); // 1567
      const line = dllLine("11b8:158c", givenName(ctx.player), givenName(target)); // 158c
      for (const id of ctx.world.getRoom(ctx.player.room)?.players ?? []) {
        if (id !== ctx.player.id && id !== target.id && high(id)) { ctx.sendToPlayer(id, line); ctx.heardActing?.(id, [ctx.player.id, target.id]); }
      }
      return;
    }
    // A downed target. A third word that parses as a direction (0-9) drags that way on the next tick; any other
    // third word is ignored (`_PARSE_COMMAND` 0) and so is a non-direction command (> 9: silent).
    const room = ctx.world.getRoom(ctx.player.room);
    const colosseum = room?.template.roomType === ARENA_ROOM_TYPE && arenaSafeIn(ctx.world);
    // margv[2] (argv excludes the verb) through `_PARSE_COMMAND`: an unparsed word is ignored (the plain drag), an index
    // above 9 (LOOK,...) returns silently with nothing set, 0-9 is the direction (driven: s*-look).
    const code = argv.length >= 2 ? parseFirstWord(argv.slice(1).join(" ")) : undefined;
    if (code !== undefined && code > 9) return;
    const dir = code as Direction | undefined;
    if (dir === undefined) {
      if (colosseum) return void ctx.send(dllLine("11b8:1506"));
      ctx.player.dragging = target.id;
      ctx.player.dragBitOnly = false;
      return void ctx.send(dllLine("11b8:152b", givenName(target)));
    }
    if (colosseum) return void ctx.send(dllLine("11b8:1506"));
    if (!room?.template.exits.some((e) => e.direction === dir)) {
      return void ctx.send(`${C.bRed}${dir === 8 ? dllLine("11b8:43e") : dir === 9 ? dllLine("11b8:45b") : dllLine("11b8:47a", DIRECTION_NAMES[dir])}`);
    }
    // the drag is set, the delay started if it was done, and the move waits for the tick (+0x6e4).
    ctx.player.dragging = target.id;
    if ((ctx.player.actionDelay ?? 0) <= 0) ctx.player.actionDelay = 1;
    ctx.player.pendingMove = dir;
    return { noPrompt: true }; // rc = RC_NOPROMPT (cmd_drag): the move's own arrival shows the prompt
  },
};
