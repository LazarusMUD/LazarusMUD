import type { CommandHandler } from "./dispatch.js";
import { C } from "./colors.js";
import { dllLine } from "../originals/text.js";
import { hideCommand } from "./hide.js";

/**
 * The refusals an A+ class meets on verbs whose systems stay frozen (stash = Thief; ROB is commands/rob.ts). The gang verbs are
 * commands/gang.ts (SYS-gangs/membership); STOCK / UNSTOCK / MARKUP are commands/gangShop.ts (SYS-gangs/controller-key-stock).
 * Only these refusal branches are built. Each line is live: aplusverbs.json (warrior hwarelf, no gang).
 * STASH with an argument is HIDE {item} / line (falls through to cmd_hide).
 */
export const stashCommand: CommandHandler = {
  name: "stash",
  priority: 10,
  execute(ctx) {
    if (ctx.args.trim() !== "") return hideCommand.execute(ctx);
    ctx.send(`${C.bRed}${dllLine("1128:132")}`); // _HANDLE_COMMANDS case 0x60
  },
};
