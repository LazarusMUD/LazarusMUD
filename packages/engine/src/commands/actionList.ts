import type { CommandHandler } from "./dispatch.js";
import { ljnsame } from "./items.js";

/**
 * ACTION (command 0x7c, `_HANDLE_COMMANDS`). Bare, or `action list` (`_LJNSAME` on DS
 * "list"): `_DISPLAY_LIST_OF_ACTIONS` PRFs "%s " (DS) per row of the boot-loaded action table
 * then "\r", with the host word wrap set to 79 columns (`btutsw(usrnum, 0x4f)`) around the send; the
 * wrap itself is the host's (SYS-room-display/host-word-wrap). The table is `_INITIALIZE_LJNGAME_ACTIONS`' Btrieve
 * step order (STPBTVL first/next), taken here as the data order (SYS-actions-emotes/action-list, live anchor owed).
 * `action on` clears +0x6ed & 0x200 and `action off` sets it, silently (`_LJNSAME` on "on" / "off"
 * ). no-finding: no DLL code reads +0x6ed & 0x200 (v2.c has no `0x6ee & 2` / `0x6ed & 0x200` test), so the
 * flag is kept on the player only. Any other argument returns 0: the unparsed path (speech).
 */
export const actionListCommand: CommandHandler = {
  name: "action",
  priority: 10,
  execute(ctx) {
    const arg = ctx.args.trim().split(/\s+/)[0] ?? "";
    if (arg === "" || ljnsame(arg, "list")) {
      const names = [...ctx.gameData.actions.values()].map((a) => `${a.name} `).join("");
      ctx.send(names);
      return;
    }
    if (ljnsame(arg, "on")) {
      ctx.player.actionsOff = false;
      return;
    }
    if (ljnsame(arg, "off")) {
      ctx.player.actionsOff = true;
      return;
    }
    return { fallthrough: true };
  },
};
