/**
 * `_MOVE_USER`'s room lines: the departure line to the room left and the arrival line to the room entered
 * split out of `performMove` (commands/move.ts, SYS-platform-beta/engine-performmove-split). Order of output and draws unchanged.
 */
import { type Direction, DIRECTION_NAMES, oppositeDirection } from "../types/common.js";
import type { Player } from "../types/player.js";
import type { CommandContext } from "./dispatch.js";
import { alignmentDraw } from "../combat/resolve.js";
import { defaultRng } from "../util/rng.js";
import { givenName } from "../player/names.js";
import { Slot, slotMark } from "../player/palette.js";
import { dllLine, dllf } from "../originals/text.js";

/** the broken sneak's colour (live sneakdrag.json). */
const SNEAK_NOTICE = "\x1b[0;33m";

/**
 * for a partner that is in the game, hidden or not (driven with a hidden partner, trap-move-ext.json
 * F-270). a68 is only the partner that has left the game (:2901), which `dragPartner` never lets through.
 */
function dragSuffix(d: Player): string {
  return dllf("1118:a59", givenName(d));
}

/**
 * `_MOVE_USER`'s leave / arrive line (-3195): three `_TELL_ROOM` calls, each recipient's own palette
 * (player/palette.ts marks, resolved on delivery): the mover's name in slot 9, the sentence in slot 11 and, after its
 * period, slot 10. Live paletteroom.json: palette 0 `ESC[1;31mHdispESC[0;32m line line 2`, palette 2
 * `ESC[0;30mESC[47mHdisp` + the same sentence + `ESC[40m`. `body` starts with its space and ends with the period.
 */
function moveLine(mover: Player, body: string): string {
  return `${slotMark(Slot.MoveName)}${givenName(mover)}${slotMark(Slot.MoveBody)}${body}${slotMark(Slot.MoveEnd)}`;
}

/** `_TELL_ROOM` with the mover and the dragged player both excluded (`(..., partner,...)`). */
function tellRoomBut(ctx: CommandContext, text: string, also: Player): void {
  for (const pid of ctx.world.getRoom(ctx.player.room)?.players ?? []) {
    if (pid !== ctx.player.id && pid !== also.id) ctx.sendToPlayer(pid, text);
  }
}

/**
 * F-112: the departure broadcast, sent unless the sneak is holding quiet this hop (the caller's gate).
 * `_MOVE_USER` : up/down are (line); any other direction draws
 * GENRDN(1,4) (0002:583A) to pick one of three "to the" templates, which differ only in where the anti-scrape letter
 * + backspace sits (the engine sends the plain words, so the draw is inert, F-187). Only on a
 * hop that did not start as a sneak (` == 0`, driven move-departure-draw.csv). A broken sneak takes
 * the 0xf09 branch instead: yellow line with no draw
 * (live sneakdrag.json, SYS-movement/broken-sneak-lines).
 * `left` = a partner the drag let go this move: still skipped by the room line (see `dragPartner`).
 */
export function departureLines(ctx: CommandContext, dirIndex: Direction, wasSneakingThisHop: boolean, dragged: Player | null, left: Player | undefined): void {
  if (dirIndex < 8 && !wasSneakingThisHop) alignmentDraw(ctx.rng ?? defaultRng, 1, 4);
  const drag = dragged ? dragSuffix(dragged) : "";
  const name = givenName(ctx.player);
  const dirWord = DIRECTION_NAMES[dirIndex];
  const noticed = `${SNEAK_NOTICE}${dirIndex === 8 ? dllLine("1118:f1e", name, drag) : dirIndex === 9 ? dllLine("1118:f45", name, drag) : dllLine("1118:f6e", name, dirWord, drag)}`;
  // The DLL's first %s is the anti-scrape " \b" (move_user): sent as "" under D-011, so the three
  // "to the" templates print alike and the default one stands for the draw's pick.
  const leftBody = (suffix: string): string =>
    dirIndex === 8 ? dllf("1118:100a", "", suffix) : dirIndex === 9 ? dllf("1118:1025", "", suffix) : dllf("1118:103f", "", dirWord, suffix);
  if (wasSneakingThisHop) {
    if (dragged ?? left) tellRoomBut(ctx, noticed, (dragged ?? left)!);
    else ctx.sendToRoom(noticed, true);
  } else if (dragged) tellRoomBut(ctx, moveLine(ctx.player, leftBody(drag)), dragged);
  else if (left) tellRoomBut(ctx, moveLine(ctx.player, leftBody("")), left);
  else ctx.sendToRoom(moveLine(ctx.player, leftBody("")), true);
}

/**
 * F-112: the arrival broadcast, sent unless the sneak is holding quiet this hop (the caller's gate). An exit with its own
 * arrival message (`checkExitType`'s `arrivalMessage`) sends that instead.
 * from up = "from above", from down = 10b0 "from below", else 10d3 "from the %s".
 */
export function arrivalLines(ctx: CommandContext, dirIndex: Direction, wasSneakingThisHop: boolean, dragged: Player | null, arrivalMessage: string | undefined): void {
  if (arrivalMessage) {
    ctx.sendToRoom(arrivalMessage, true);
    return;
  }
  const from = oppositeDirection(dirIndex);
  const drag = dragged ? dragSuffix(dragged) : "";
  // a broken sneak: yellow /fbd/fe3 (live sneakdrag.json)
  const line = wasSneakingThisHop
    ? `${SNEAK_NOTICE}${from === 8 ? dllLine("1118:f97", givenName(ctx.player), drag)
      : from === 9 ? dllLine("1118:fbd", givenName(ctx.player), drag)
      : dllLine("1118:fe3", givenName(ctx.player), DIRECTION_NAMES[from], drag)}`
    : moveLine(ctx.player, from === 8 ? dllf("1118:108d", drag)
      : from === 9 ? dllf("1118:10b0", drag)
      : dllf("1118:10d3", DIRECTION_NAMES[from], drag));
  if (dragged) tellRoomBut(ctx, line, dragged);
  else ctx.sendToRoom(line, true);
}
