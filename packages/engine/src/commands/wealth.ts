import type { CommandHandler } from "./dispatch.js";
import { runicName, totalCopperOnHand } from "./currency.js";
import { properCurrencyName } from "./get.js";
import { C } from "./colors.js";

// DLL `display_user_money` (CMD_WEALTH): each denomination HELD, as held (no rebalancing), runic -> copper
// runic under the CNF name as it is; then the green/cyan line, as the inventory's.
//   zero:    "You have No money!"          (capture-2026-05-16-04-07-26)
//   nonzero: live s189 (2026-10-31): 74 silver held -> line / line
export const wealthCommand: CommandHandler = {
  name: "wealth",
  priority: 10,
  execute(ctx) {
    const p = ctx.player;
    const parts: string[] = [];
    for (const [n, tier] of [[p.runic, 4], [p.platinum, 3], [p.gold, 2], [p.silver, 1], [p.copper, 0]] as const) {
      if (n) parts.push(`${n >>> 0} ${tier === 4 ? runicName() : properCurrencyName(n, tier)}`);
    }
    if (parts.length === 0) {
      ctx.send(`${C.white}You have No money!`);
      return;
    }
    ctx.send(`${C.white}You have ${parts.join(", ")}.\n${C.greenReset}Wealth: ${C.cyanNb}${totalCopperOnHand(p)} ${properCurrencyName(2, 0)}`);
  },
};
