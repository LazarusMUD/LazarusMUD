import type { Player } from "../types/player.js";
import type { GameData, ItemTemplate } from "../types/templates.js";
import { substituteMessage } from "../data/messages.js";
import { givenName } from "../player/names.js";
import { dllLine } from "../originals/text.js";

/**
 * `_DEDUCT_ITEM_CHARGE`'s used-up lines (v2.c, after `_REMOVE_LOGICAL_FROM_USER`): no destruct message
 * (item +0x410) prints; otherwise the message's line1 (%s = item name, bare) to the user and, if
 * non-empty, line2 (%s = player, item) to the room. Live 2026-10-11 (fixtures/multisession/keyunlock.json):
 * a used-up key prints msg 1398 `line line 1`, not the generic line.
 */
export function destroyedItemLines(
  player: Player,
  template: ItemTemplate,
  gameData: GameData,
): { text: string; toRoom: boolean }[] {
  const msg = template.destructMsg ? gameData.messages.get(template.destructMsg) : undefined;
  if (!template.destructMsg) return [{ text: dllLine("1118:1321", template.name), toRoom: false }];
  if (!msg) return []; // record absent: the DLL prints nothing
  const lines = [{ text: substituteMessage(msg.line1, [template.name]), toRoom: false }];
  if (msg.line2) lines.push({ text: substituteMessage(msg.line2, [givenName(player), template.name]), toRoom: true });
  return lines;
}
