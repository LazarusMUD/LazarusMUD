import type { CommandHandler } from "./dispatch.js";
import { C } from "./colors.js";
import { givenName } from "../player/names.js";
import { speakerEcho, speakerEchoTag } from "../player/prefs.js";
import { chatRefusal } from "./chatRules.js";
import { dllLine } from "../originals/text.js";

/**
 * TALK {Fast/Slow}: sets the talk mode (CMD_TALK in, the cmd switch). Its gate is `margc != 2`
 *   `talk`, `talk a b...` → ANSI_LTREDBLK (live session 58: `talk bogus words`, fast or slow)
 *   `talk fast`/`slow`     → sets the mode SILENTLY (no message), case-insensitive (sameas)
 *   `talk <one other word>`→ rc=0: falls through to unrecognised-input handling (FAST: spoken; SLOW:)
 * The mode itself governs unrecognised input in server.ts (FAST = speak it).
 */
export const talkCommand: CommandHandler = {
  name: "talk",
  priority: 10,
  execute(ctx) {
    const arg = ctx.args.trim().toLowerCase();
    if (arg === "" || /\s/.test(arg)) {
      ctx.send(`${C.bRed}${dllLine("1128:223")}`); // margc != 2
    } else if (arg === "fast") {
      ctx.player.talkFast = true; // silent set (oracle: no message)
    } else if (arg === "slow") {
      ctx.player.talkFast = false; // silent set
    } else {
      // Unrecognised sub-argument: vanilla treats the whole line as unknown
      // input. NOTE: reconstructed as `talk <args>`; an abbreviated verb form
      // (e.g. `ta blah`) would echo slightly differently — minor known gap,
      // tracked under the F-018 abbreviation-parser rework.
      const line = `talk ${ctx.args.trim()}`;
      const refused = chatRefusal(ctx.player, line, ctx.clock); // the host's mute and body cap
      if (refused) {
        ctx.send(refused);
      } else if (ctx.player.talkFast) {
        ctx.send(`${C.greenReset}${speakerEcho(ctx.player, `You say "${line}"`)}`, speakerEchoTag(ctx.player, line)); // speech reply: green no-bg (matches the server's handleSay); SET RESPONSES BRIEF
        const who = givenName(ctx.player);
        ctx.sendToRoom(`${C.greenReset}${who} says "${line}"`, true, 0, false, undefined, { ch: "room", who }); // ANSI_GREEN
      } else {
        ctx.send(dllLine("11b0:1cc"));
      }
    }
  },
};

// SET (`_CMD_SET`) lives in prefs.ts with PAGE and PROFILE; re-exported so `talk.js` keeps its public surface.
export { setCommand } from "./prefs.js";
