import type { CommandHandler } from "./dispatch.js";
import { givenName } from "../player/names.js";
import { C, dropResidue } from "./colors.js";
import { findActionTarget } from "./actionTarget.js";
import { ambiguityLines } from "./items.js";
import { dllLine } from "../originals/text.js";

/**
 * AID {user name}, `cmd_aid`. The command ends resting and meditating; with a name it ends sneaking and
 * hiding too, then looks the name up among the room's other players (`find_action_target`, SRCH_USERS|SRCH_NOTSELF). An
 * ambiguous name keeps the "which one?" list (`terminate_multiple_matches(0)`); otherwise the lookup's
 * `terminate_multiple_matches(1)` drops any leftover (F-312 G-7). A downed player is marked aided (again, if already aided:
 * there is no refusal) and both are told; a standing one gets line. No room line.
 * Driven: tell-fanout-input.json i-aid-* (net/tellFanout.drivenDiff.test.ts), which also fixes the strings.
 */
export const aidCommand: CommandHandler = {
  name: "aid",
  priority: 10,
  execute(ctx) {
    const p = ctx.player;
    p.resting = false;
    p.meditating = false;
    const text = ctx.args.trim();
    if (!text) {
      ctx.send(`${C.bRed}${dllLine("11b8:1fe1")}`);
      return;
    }
    p.sneaking = false;
    p.hidden = false;

    const hit = findActionTarget(ctx, text, 0x82);
    if (hit.code & 0x20) {
      ctx.send(ambiguityLines(hit.options).join("\n"));
      return;
    }
    dropResidue(ctx);
    const target = hit.code === 1 ? hit.player : undefined;
    if (!target) {
      ctx.send(`${C.bRed}${dllLine("11b8:1fe1")}`);
      return;
    }
    if (target.hp > 0) {
      ctx.send(dllLine("11b8:203c", givenName(target)));
      return;
    }

    target.aided = true;
    // only the aided flag: cmd_aid breaks no combat
    const pronoun = target.gender === 1 ? "her" : "his";
    ctx.send(dllLine("11b8:1ffa", givenName(target), pronoun));
    ctx.sendToPlayer(target.id, dllLine("11b8:2029", givenName(p)));
  },
};
