import { type Direction, DIRECTION_NAMES } from "../types/common.js";
import { ExitType, type RoomExit } from "../types/templates.js";
import type { Room } from "../types/world.js";
import type { CommandContext, CommandHandler } from "./dispatch.js";
import { defaultRng } from "../util/rng.js";
import { exitStateOf, hiddenWord } from "../world/exitRelock.js";
import { givenName } from "../player/names.js";
import { cannotSeeLine } from "./look.js";
import { insideAutocombat } from "../player/autocombat.js";
import { spotHiddenUsers } from "../player/hiddenSearch.js";
import { dropResidue } from "./colors.js";
import { searchHiddenFloor } from "../world/hiddenSearch.js";
import { parseDirection } from "./doors.js";
import { dll, dllf, dllLine } from "../originals/text.js";

/**
 * SEARCH <word> (margc 2): `parse_command(&dir, margv[1])` with `found != 0 && dir < CMD_NONE` — the command
 * trie, as OPEN / PICKLOCK / key USE (doors.ts parseDirection; trie driven in commandWords.drivenTrace and door-open.json).
 * Any trie form of a direction (`nor`, `dow`, `northe`...) searches; anything else is.
 * SYS-traps-picklock/direction-words.
 */
function exitFoundMessage(dir: Direction): string {
  // DLL / :2462 / :2480 — the up/down forms are separate strings, not the
  // directional one with "up" substituted, so they must not be generated from a template.
  if (dir === 8) return dllLine("1118:2446");
  if (dir === 9) return dllLine("1118:2462");
  return dllLine("1118:2480", DIRECTION_NAMES[dir]);
}

function trapFoundMessage(dir: Direction): string {
  if (dir === 8) return dllLine("1118:2519");
  if (dir === 9) return dllLine("1118:2536");
  return dllLine("1118:2553", DIRECTION_NAMES[dir]);
}

function nothingFoundMessage(dir: Direction): string {
  if (dir === 8) return dllLine("1118:249e");
  if (dir === 9) return dllLine("1118:24c7");
  return dllLine("1118:24f0", DIRECTION_NAMES[dir]);
}

const NO_PROMPT = { noPrompt: true } as const;

export const searchCommand: CommandHandler = {
  name: "search",
  priority: 10,
  execute(ctx: CommandContext) {
    // `_CMD_SEARCH`: hidden and sneak are cleared first, then `_CAN_SEE`, then the
    // autocombat refusal. A hidden searcher is therefore always announced.
    ctx.player.hidden = false;
    ctx.player.sneaking = false;
    const blind = cannotSeeLine(ctx);
    if (blind) {
      ctx.send(blind);
      ctx.player.actionDelay += 1; // `add_delay(usrnum,1)`: "too dark or blinded: the try still costs a tick" (driven: blind-user-search.json delay 1)
      return;
    }
    if (insideAutocombat(ctx.player)) { // `_IS_INSIDE_AUTOCOMBAT`; being swung at is no refusal (live lockchase)
      ctx.send(dllLine("11b8:111d"));
      ctx.player.actionDelay += 1;
      return;
    }

    // MARGC other than 1 or 2 returns 0 after the sight and combat tests, no delay: `search n s` is speech
    // (live 2026-10-22, trigger-routing residuals).
    if (ctx.args.trim().split(/\s+/).length > 1) return { fallthrough: true } as const;

    // MARGC 1 and 2 return RC_NOPROMPT: the delay-end prompt is the only one (live
    // 2026-10-25, rob-live-branches.json delayVerbs). The blind and autocombat refusals above return 1 and keep theirs.

    if (!ctx.args.trim()) {
      // `_DISPLAY_ITEMS_IN_ROOM(_USRNUM, 0, 0, 1, 1)` (search mode), then the room line. First the hidden
      // coins and the found hidden items (`searchHiddenFloor`: the perception rolls, found bits and searchers), cyan +
      // list + 11e9; its hidden-USER half is `_DISPLAY_USERS_HIDDEN_IN_ROOM` (`spotHiddenUsers`): bold red + aea
      // + 129f, else, when nothing at all was listed, the cyan (
      // live presence.json / lockchase.json). SYS-traps-picklock/search-hidden-items.
      const rng = ctx.rng ?? defaultRng;
      const room = ctx.world.getRoom(ctx.player.room);
      const floor = room ? searchHiddenFloor(ctx.player, room, ctx.gameData, rng) : null;
      // With nothing listed `_DISPLAY_ITEMS_IN_ROOM` CLRPRFs (raw census: bare `search` reads no residue); a list keeps it.
      if (floor) ctx.send(`\x1b[0;36m${dll("1160:11d9")}${floor}${dllLine("1160:11e9")}`);
      else dropResidue(ctx);
      const spotted = spotHiddenUsers(ctx.player, ctx.world, ctx.gameData, rng);
      if (spotted.length) {
        const [first, ...rest] = spotted.map(givenName);
        ctx.send(`\x1b[1;31m${dllf("1160:1294", first)}${rest.map((n) => dllf("1160:aea", n)).join("")}${dllLine("1160:129f")}`);
      }
      else if (!floor) ctx.send(`\x1b[0;36m${dllLine("1160:11f1")}`);
      ctx.sendToRoom(dllLine("11b8:1142", givenName(ctx.player)), true);
      ctx.player.actionDelay += 1;
      return NO_PROMPT;
    }

    const dir = parseDirection(ctx.args);
    if (dir === null) {
      ctx.send(dllLine("11b8:115d"));
      ctx.player.actionDelay += 1;
      return NO_PROMPT;
    }

    ctx.sendToRoom(dllLine("1118:242a", givenName(ctx.player)), true);

    const room = ctx.world.getRoom(ctx.player.room);
    if (!room) {
      ctx.send(nothingFoundMessage(dir));
      ctx.player.actionDelay += 1;
      return NO_PROMPT;
    }

    // `search_for_hidden_exits` tests the slot's type with no destination check, so a destination-0 Trap
    // slot (map 17 rooms 3052/3055 northeast) still rolls the traps skill (SYS-room-display/dest-zero-secret-exits).
    const exit = slotAt(room, dir);

    // DLL `_SEARCH_FOR_HIDDEN_EXITS` branches on the exit type, and the two
    // branches roll against DIFFERENT stats — perception for a concealed exit, the traps
    // skill for a trap. Both draw GENRDN(0,100) = [0,99] (IS-2).
    const rng = ctx.rng ?? defaultRng;

    if (exit && exit.type === ExitType.Hidden) {
      // F-093. Only exits whose LIVE word carries bit 1 can be found (a find overwrites it with 4, a remote action with 8); the other 1,203 type-6
      // exits in the shipped data are concealed by something other than searching and the
      // DLL falls straight through to "nothing" for them.
      if ((hiddenWord(exit, room.doorStates.get(dir)) & 0x02) !== 0) {
        // chance = max(3, perception - 15), so even a dull character keeps a 3% floor.
        const chance = Math.max(3, ctx.player.perception - 15);
        if (rng.roll(0, 99) < chance) {
          revealHiddenExit(ctx, dir);
          ctx.send(exitFoundMessage(dir));
          ctx.player.actionDelay += 1;
          return NO_PROMPT;
        }
      }
    } else if (exit && exit.type === ExitType.Trap) {
      if (rng.roll(0, 99) < ctx.player.traps) {
        // Note the asymmetry with the exit branch, which is the DLL's: finding a trap
        // changes NO state. It is reported and stays exactly as armed.
        ctx.send(trapFoundMessage(dir));
        ctx.player.actionDelay += 1;
        return NO_PROMPT;
      }
    }

    ctx.send(nothingFoundMessage(dir));
    ctx.player.actionDelay += 1;
    return NO_PROMPT;
  },
};

/**
 * `_SEARCH_FOR_HIDDEN_EXITS`: `para1[dir] = 4` in the ROOM record, so the reveal is global (the next
 * player through sees the exit without searching), and the exit goes on the relock list with count 1: 300 s later
 * the kick re-hides it (bit 4 -> 2, world/exitRelock.ts `rehideWord`), and the boot pass re-hides any reveal a
 * restart finds. SYS-doors/hidden-rehide (F-110's persistence premise refuted).
 */
/** The room's exit slot in a direction: an exit, else a destination-0 slot (`deadExits`). */
function slotAt(room: Room, dir: Direction): RoomExit | undefined {
  return room.template.exits.find((e) => e.direction === dir) ?? room.template.deadExits?.find((e) => e.direction === dir);
}

function revealHiddenExit(ctx: CommandContext, dir: Direction): void {
  const room = ctx.world.getRoom(ctx.player.room);
  const exit = room && slotAt(room, dir);
  if (!room || !exit) return;
  exitStateOf(room, exit).hiddenBits = 4;
  ctx.world.exitRelock.add(room.coords, dir, 1);
}
