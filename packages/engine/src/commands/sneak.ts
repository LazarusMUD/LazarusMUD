import type { CommandContext, CommandHandler, CommandOutcome } from "./dispatch.js";
import { canSneak } from "../combat/beingAttacked.js";
import { computeStealthChance, rollStealth } from "./stealth.js";
import { breakAutocombat } from "../player/autocombat.js";
import { dll, dllLine } from "../originals/text.js";

// F-112: SNEAK producer. Sourced against `_CMD_SNEAK`, gate `_CAN_SNEAK`
// and oracle captures (2026-08-25). Bare `sneak` sets the persistent SNEAK
// MODE bit (player.sneaking, DLL 0x6e2&4) on a successful stealth roll. It is NOT a
// one-move primer: the bit PERSISTS across hops and is re-rolled every move (move.ts,
// mirroring `_FAST_UPDATE_CHARACTER`:20773-20786 dispatch through the `_SNEAK` branch
// while bit4 is set); it only clears on a failed per-hop roll (`_MOVE_USER`:2357) or a
// blocked move (`_CMD_MOVE`:68689) (re-analyst read 2026-09-04, Source-CONFIRMED). The
// two-arg `sneak <dir>` form is a DLL no-op (`_CMD_SNEAK` _MARGC==2, :54124-54126), so
// only the bare-word form exists here. Distinct from HIDE (player.hidden). Fidelity:
// Unverified (numeric stealth-score coefficients + GENRDN bound owed to an end-to-end
// diff; control-flow + strings Confirmed).
const NO_PROMPT = { noPrompt: true } as const;

export const sneakCommand: CommandHandler = {
  name: "sneak",
  priority: 10,
  execute(ctx: CommandContext): void | CommandOutcome {
    // the sneak bit (+0x6e2 & 4) is cleared on entry, so only this attempt's roll can set it again (driven
    // sneak_cmd.json *-already). The +0x6e2 0x400 / +0x7ae 0x100 clears have no engine field.
    ctx.player.sneaking = false;

    // `_CAN_SNEAK` (combat/beingAttacked.ts; captured refusal line 2026-08-25), with `_ADD_DELAY(usr, 1)`.
    if (!canSneak(ctx.player, ctx.world, ctx.gameData)) {
      ctx.player.actionDelay += 1;
      ctx.send(dllLine("11b8:fb7"));
      return;
    }

    // MARGC 2 returns 0 (the line falls to speech); more words refuse (11b0:0, 1;31;40). Neither adds a delay. Driven: *-dir, *-two-words.
    const words = ctx.args.trim().split(/\s+/).filter(Boolean).length;
    if (words === 1) return { fallthrough: true };
    if (words > 1) {
      ctx.send(`\x1b[1;31;40m${dllLine("11b8:100e")}`);
      return;
    }

    // inside autocombat, `_DISPLAY_AUTOCOMBAT_BROKEN(usr, 0)` (*Combat Off* + the prompt), then `_KILL_AUTOCOMBAT(usr, 1)`
    // before the attempt line and `_DELAY_DONE` (driven: sneak_cmd.json ring-*).
    breakAutocombat(ctx.player, ctx.send, ctx.sendPrompt);
    // `_DELAY_DONE` (+0x6ac == 0) false:, no delay added, no roll (driven: *-delay)
    if (ctx.player.actionDelay !== 0) {
      ctx.send(dllLine("11b8:1fd"));
      return;
    }
    ctx.player.actionDelay += 1; // the attempt returns RC_NOPROMPT: only the delay-end prompt, live rob-live-branches.json

    // F-112: ability 186 (0xba, "PerfectStealth") is an AUTO-SUCCEED. `_CMD_SNEAK`
    // (L54149-54165): when `_USER_HAS_ABILITY(0xba)` is true the GENRDN
    // stealth roll is SKIPPED entirely (goto) and the SNEAK bit is primed
    // unconditionally — a guaranteed sneak. The player still sees only the proceed line;
    // the extra "PerfectStealth" flavor line (L54170, PRF-gated) is an uncaptured string,
    // so it is not emitted here (F-112 residual, oracle batch). Granted to the stealth
    // classes at level via the level_gated_abilities fact table → player.perfectStealth (stats.ts).
    if (ctx.player.perfectStealth) {
      ctx.player.sneaking = true;
      ctx.send(dll("11b8:fd5"));
      return NO_PROMPT;
    }

    const chance = computeStealthChance(ctx);
    const { success, nearMiss } = rollStealth(ctx, chance);

    if (success) {
      ctx.player.sneaking = true;
      ctx.send(dll("11b8:fd5"));
      return NO_PROMPT;
    }

    if (nearMiss) {
      // Captured verbatim 2026-08-25 (note: NO space after "...").
      ctx.send(dll("11b8:fd5") + dllLine("11b8:fec"));
      return NO_PROMPT;
    }

    // Total fail: identical to success from the player's view.
    ctx.send(dll("11b8:fd5"));
    return NO_PROMPT;
  },
};
