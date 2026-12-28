import type { CommandHandler } from "./dispatch.js";
import { C } from "./colors.js";
import { dll, dllLine } from "../originals/text.js";

/**
 * SYS-host-services: the inline `_HANDLE_COMMANDS` host verbs (SAVE, 16414 FEEDBACK
 * 16584 VERSION). Each prints only with MARGC == 1 (FEEDBACK: either way); any argument jumps to
 * caseD_a, the unparsed-input path, i.e. speech. Oracle: command-surface-inert.json (save, vers),
 * command-shortcuts2-live.json (`sa` reaches SAVE), multisession/aplusverbs.json (feedback).
 */
export const saveCommand: CommandHandler = {
  name: "save",
  priority: 10,
  execute(ctx) {
    if (ctx.args.trim() !== "") return { fallthrough: true };
    // ac / ed: three PRFs, each ending in \r.
    ctx.send(dllLine("1128:69"));
    ctx.send(dllLine("1128:ac"));
    ctx.send(dllLine("1128:ed"));
  },
};

export const versionCommand: CommandHandler = {
  name: "version",
  priority: 10,
  execute(ctx) {
    if (ctx.args.trim() !== "") return { fallthrough: true };
    // with the DLL's build string at.
    ctx.send(dllLine("1128:214", dll("1120:37fa")));
  },
};

export const feedbackCommand: CommandHandler = {
  name: "feedback",
  priority: 10,
  execute(ctx) {
    if (ctx.args.trim() === "") {
      ctx.send(`${C.bRedNb}${dllLine("1128:316")}`); // after the 1;31 prefix
      return;
    }
    // _SEND_FEEDBACK_MAIL mails the sysop. no-finding: the engine has no BBS mail; the operator's
    // tester-report path is SYS-platform-beta/tester-intake.
    ctx.send(dllLine("1128:333"));
  },
};
