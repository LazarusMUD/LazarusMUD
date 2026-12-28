import type { CommandContext, CommandHandler } from "./dispatch.js";
import type { Currency } from "../types/world.js";
import { ambiguityLines, findItemInInventory, FIND_ANY, isInWornSlots, removeItemById, dllInventorySlots, placeItem } from "./items.js";
import { getAbilityValue, recalcStats } from "./equip.js";
import { updateEncumbrance, NO_REFRESH } from "../player/encumbrance.js";
import { hasVisibleSlot } from "../world/groundSlots.js";

/**
 * DROP / HIDE of the readied light: `remove_armour(usrnum, margv[1], 0)` puts it out with the room line and the extinguished line.
 * Not forced, so a cursed light (abilities 82 / 83; not "worn", so the commands' curse test let it through) is refused with its own line and no room
 * line: it stays lit until the command's own remove_item_from_inventory puts it out silently, so a gift refused after this keeps it lit. Driven s225: hide-cmd item-torch-readied-cursed*
 * drop-limit torch-readied-cursed.
 */
export function readiedLightOff(ctx: CommandContext, t: { name: string; abilities: { id: number; value: number }[] }): void {
  const p = ctx.player;
  if (t.abilities.some((a) => a.id === 82 || a.id === 83)) {
    ctx.send(dllLine("1118:1992", t.name));
    return;
  }
  p.activeLightSlot = null;
  p.equippedLightValue -= getAbilityValue(t as Parameters<typeof getAbilityValue>[0], 54);
  ctx.sendToRoom(`${C.brown}${givenName(p)} removes ${t.name}!`, true, 0, false, undefined, undefined, [p.id]);
  ctx.send(dllLine("1118:19a9", t.name));
}

import { givenName } from "../player/names.js";
import { ROOM_LEVEL_LOW } from "../player/prefs.js";

import { dropResidue, C } from "./colors.js";
import { atol, matchCurrency, properCurrencyName, splitAmount } from "./get.js";
import { admitItem, releaseItem } from "../world/itemLimits.js";
import { addFloorItem } from "../world/roomContents.js";
import { dllLine } from "../originals/text.js";

const DENOM_KEYS: (keyof Currency)[] = ["copper", "silver", "gold", "platinum", "runic"];

// DLL `_CMD_DROP`. Order: no-arg syntax
// whole-line inventory match -> on a miss with 2+ words, the `line ` path
// (no upper cap, unlike GET; no one-word currency drop). Refusals live-diffed
// (fixtures/invrefuse-drop.json, invrefuse-undroppable.json, 2026-10-02).
export const dropCommand: CommandHandler = {
  name: "drop",
  priority: 10,
  execute(ctx) {
    if (runDrop(ctx) === NO_REFRESH) return;
    // every DROP but the which-one list and the no-drop refusals ends in `get_encumbrance_percent` + `calculate_secondary_stats(usrnum, 2)`
    // (cmd_drop; SYS-currency-encumbrance-floor/encumpct-cached-readers)
    updateEncumbrance(ctx.player, ctx.gameData);
    recalcStats(ctx.player, ctx.gameData);
  },
};

/** The verb's own paths; {@link NO_REFRESH} = one that returns before the DLL's closing refresh. */
function runDrop(ctx: CommandContext): void | typeof NO_REFRESH {
  const name = ctx.args.trim();
  if (name.length === 0) {
    ctx.send(`${C.bRed}${dllLine("11e8:1bd1")}`);
    return;
  }

  const found = findItemInInventory(ctx.player, name, FIND_ANY, ctx.gameData);
  if (found.ambiguous) {
    ctx.send(ambiguityLines(found.options).join("\n"));
    return NO_REFRESH; // `terminate_multiple_matches(0)` returns(1) before the refresh
  }
  dropResidue(ctx); // after the ambiguity list (printed with the residue): `_TERMINATE_MULTIPLE_MATCHES(1)` CLRPRFs (prf-residue census)
  const match = found.match;
  if (!match) {
    const split = splitAmount(name);
    if (!split) {
      ctx.send(`${C.bRed}${dllLine("11e8:1d3e", name)}`);
      return;
    }
    const amount = atol(split.amount);
    if (amount < 1) {
      ctx.send(`${C.bRed}${dllLine("11e8:1d1c")}`);
      return;
    }
    const d = matchCurrency(split.rest);
    if (d < 0) {
      ctx.send(`${C.bRed}${dllLine("11e8:1d00", `${amount}`)}`);
      return;
    }
    const key = DENOM_KEYS[d];
    if (ctx.player[key] < amount) {
      ctx.send(`${C.bRed}${dllLine("11e8:1ce1", `${amount}`, properCurrencyName(amount, d))}`);
      return;
    }
    const room = ctx.world.getRoom(ctx.player.room);
    if (!room) return NO_REFRESH;
    // Success strings / 1ccc: the self line's colour is live-verified 37;40 (n4a-coin-verbs); the room line (brown, the plural
    // name whatever the amount) is driven, remove-cmd.json D-coin-*.
    ctx.player[key] -= amount;
    room.groundCurrency[key] += amount;
    ctx.player.dirty = true;
    ctx.send(`${C.white}${dllLine("11e8:1cb8", `${amount}`, properCurrencyName(amount, d))}`);
    ctx.sendToRoom(`${C.brown}${dllLine("11e8:1ccc", givenName(ctx.player), properCurrencyName(2, d))}`, true, ROOM_LEVEL_LOW, false, undefined, undefined, [ctx.player.id]); // (driven: remove-cmd.json D-coin-*), `_TELL_ROOM` level 20: only High listeners
    return;
  }

  // item+0x420 (DAT NotDroppable), or a worn sole copy with item ability 0x52/0x53
  // . The lit-light `_REMOVE_ARMOUR` first is SYS-light/readied-marker.
  const t = match.template;
  const copies = dllInventorySlots(ctx.player).filter((it) => it?.templateId === t.id).length;
  const cursed = t.abilities.some((a) => a.id === 82 || a.id === 83);
  if (t.notDroppable || (cursed && isInWornSlots(ctx.player, t.id) && copies < 2)) {
    ctx.send(`${C.bRed}${dllLine("11e8:1c1a")}`);
    return NO_REFRESH; // 3471 return before the refresh
  }

  const room = ctx.world.getRoom(ctx.player.room);
  if (!room) return NO_REFRESH;

  // The lit light comes off first through `_REMOVE_ARMOUR` (: slot == player+0x6ab), before the floor is tried
  // (cmd_drop; driven: strings/inventory.json F-drop-floorfull-readied).
  if (ctx.player.activeLightSlot === match.index) readiedLightOff(ctx, t);

  // remove_item_from_inventory, then add_item_to_room (cmd_drop; add_item_to_room): the game-limit
  // gate first, then a free visible slot. Either refusal sends the copy back through add_item_to_inventory and prints the no-room line.
  const fits = hasVisibleSlot(room, match.item);
  const dropped = removeItemById(ctx.player, t.id, ctx.gameData)!;
  releaseItem(ctx.world, ctx.gameData, t.id); // remove_logical_from_user
  ctx.player.dirty = true;
  if (!admitItem(ctx.world, ctx.gameData, t.id)) {
    // add_logical_to_room refused on the item's game limit: add_item_to_inventory's gate reads the same count and refuses too, so the
    // copy is gone, with its own line first (as HIDE, hide.ts). Reachable only when the stored count already exceeds the limit.
    ctx.send(dllLine("1118:12d1")); // add_item_to_inventory
    ctx.send(`${C.bRed}${dllLine("11e8:1c58", t.name)}`);
    return;
  }
  if (!fits) {
    // no slot: remove_logical_from_room, then add_item_to_inventory takes the first free slot, maybe a lower one
    releaseItem(ctx.world, ctx.gameData, t.id);
    admitItem(ctx.world, ctx.gameData, t.id);
    placeItem(ctx.player, dropped, t);
    ctx.send(`${C.bRed}${dllLine("11e8:1c58", t.name)}`); // (live: 1;31;40)
    return;
  }
  addFloorItem(room, dropped); // the slot was checked above (hasVisibleSlot)
  ctx.send(dllLine("11e8:1c37", match.template.name));
  ctx.sendToRoom(`${C.brown}${givenName(ctx.player)} dropped ${match.template.name}.`, true, ROOM_LEVEL_LOW, false, undefined, undefined, [ctx.player.id]); // level 20 (driven: remove-cmd.json H-drop-*)
}
