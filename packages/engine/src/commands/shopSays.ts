import type { CommandContext } from "./dispatch.js";

/**
 * SYS-platform-beta/lazarus-buy-sell-parity: runs a shop command's in-shop part and frames what it printed to the player (a sale,
 * a purchase, a price, any refusal) as one `shopSaid` frame: the printed text, colour removed, nothing added. It listens on the
 * outcome (`ctx.send`), so every answer the command has is covered without a list of them. No client, no frame, no change.
 */
export function shopSays<T>(ctx: CommandContext, run: (ctx: CommandContext) => T): T {
  if (!ctx.shopShown) return run(ctx);
  const said: string[] = [];
  const result = run({ ...ctx, send: (text, ...rest) => { said.push(text); ctx.send(text, ...rest); } });
  const line = said.join("\n").replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean).join("\n");
  if (line) ctx.shopShown({ type: "shopSaid", line });
  return result;
}
