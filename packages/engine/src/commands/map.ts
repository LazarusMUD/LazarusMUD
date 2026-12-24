import type { CommandHandler } from "./dispatch.js";
import { dllLine } from "../originals/text.js";

/**
 * DLL `cmd_map` (recovered source): a room with a map file (room +0x32B) gets the file line by line, then an empty line; a
 * room with none gets `line ` (ANSI_LTREDBLK); a file that cannot be opened gives just the empty line
 * (the DLL's `fopen` fails and nothing is said). Driven: configs/strings_map.json (SYS-help-map/residual-strings). The host's line clear before a
 * map is not sent (modern client, FAITHFULNESS §0).
 */
export const mapCommand: CommandHandler = {
  name: "map",
  priority: 10,
  execute(ctx) {
    const room = ctx.world.getRoom(ctx.player.room);
    if (!room) return;

    const mapName = room.template.ansiMap;
    if (!mapName) {
      ctx.send(dllLine("11b8:1e29", "\x1b[1;31;40m"));
      return;
    }

    const content = ctx.gameData.maps.get(mapName.toUpperCase());
    ctx.send(content ?? "");
  },
};
