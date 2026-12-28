import type { CommandHandler } from "./dispatch.js";
import { C } from "./colors.js";
import { keysLine } from "./items.js";

/**
 * KEYS (command 0x17, KE/KEY/KEYS, bare only: `_HANDLE_COMMANDS`) = `_DISPLAY_USERS_KEYS` over the key ring
 * (SYS-inventory/key-ring; live 2026-10-17, aplus7-keyring). White-on-black base (oracle keys-empty: 37;40).
 */
export const keysCommand: CommandHandler = {
  name: "keys",
  priority: 10,
  execute(ctx) {
    ctx.send(`${C.white}${keysLine(ctx.player, ctx.gameData)}`);
  },
};
