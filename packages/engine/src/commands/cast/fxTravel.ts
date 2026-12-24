/** The effects loop's summon, travel and world family: Summon, the doors, the teleports, Clear Item, Text Block and the cast-on-ending pair. Moved whole from commands/castNoTarget.ts (SYS-platform-beta/file-splits); that file's header holds the sources. */
import { genrnd } from "../../combat/resolve.js";
import { dllLine } from "../../originals/text.js";
import { s16 } from "../../util/int16.js";
import type { CastRun, CastFx } from "./shared.js";
import { sillySpell, DARK_CYAN } from "./shared.js";
import { displaySpellSuccess } from "./display.js";

// Summon Creature (ABL_SUMMON): self + instant = the caster's "everyone" display (told is NOT set), then monster `amount` appears in
// the room as the caster's charmed, friendly follower (`generate_monster(room, map, -1, amount, 0, ANYGENIDX, -1, 0, 1)`);
// lasting, or any area type: silly
export function fxSummon(c: CastRun, fx: CastFx, local70: number, iVar6: number): void {
  const { h, spell, told, group, area } = c;
  if (spell.duration !== 0 || group || area) {
    sillySpell(h);
    return;
  }
  if (!fx.doneDisplay) displaySpellSuccess(h, told, spell, false, local70, "everyone");
  h.summonFollower?.(local70);
}

// Open Door (ABL_OPENDOOR): instant = every door / gate of the room is tried at (spellcasting - difficulty) / 2 percent (capped at
// 110) plus the exit's para2; the display runs when one gave way. A lasting spell is silly (any target type)
export function fxOpenDoor(c: CastRun, fx: CastFx, local70: number, iVar6: number): void {
  const { h, spell, p, told } = c;
  if (spell.duration !== 0) {
    sillySpell(h);
    return;
  }
  let chance = Math.trunc(s16(p.spellcasting - spell.difficulty) / 2);
  if (chance > 110) chance = 110;
  let bashed = 0;
  for (let d = 0; d < 10; d++) {
    const ex = h.roomExits?.().find((e) => e.direction === d);
    if (!ex || ex.destination === 0 || (ex.type !== 7 && ex.type !== 11)) continue; // EXIT_DOOR, EXIT_GATE
    if (genrnd(h.rng, 0, 100) < chance + s16(ex.para2)) {
      bashed++;
      h.openByForce?.(d);
    } else h.send(`${DARK_CYAN}${dllLine("1170:323")}`); // ANSI_CYAN (DS:0x180, 0;36) - not the resist line's light cyan
  }
  if (bashed > 0 && !fx.doneDisplay) displaySpellSuccess(h, told, spell, true, local70);
  fx.doneDisplay = true;
}

// Teleport Room (140): the room the tail moves to
export function fxTeleRoom(c: CastRun, fx: CastFx, local70: number, iVar6: number): void {
  fx.teleRoom = local70;
}

// Teleport Map (141): the map the tail moves to
export function fxTeleMap(c: CastRun, fx: CastFx, local70: number, iVar6: number): void {
  fx.teleMap = local70;
}

// Clear Item (143): the room item it names goes
export function fxClearRoomItem(c: CastRun, fx: CastFx, local70: number, iVar6: number): void {
  const { h } = c;
  h.clearRoomItem(local70);
}

// Text Block (148): the block runs, then the display
export function fxTextBlock(c: CastRun, fx: CastFx, local70: number, iVar6: number): void {
  const { h, spell, told } = c;
  h.runTextBlock(local70);
  if (!fx.doneDisplay) displaySpellSuccess(h, told, spell, true, local70);
  fx.doneDisplay = true;
}

// Cast On Ending (151): an instant spell's follow-up cast, rolled in the tail
export function fxOnEnding(c: CastRun, fx: CastFx, local70: number, iVar6: number): void {
  const { spell } = c;
  if (spell.duration === 0) fx.onEnding = local70;
}

// Cast Chance (164): the percent the 151 cast rolls against
export function fxOnEndingChance(c: CastRun, fx: CastFx, local70: number, iVar6: number): void {
  fx.onEndingChance = local70;
}
