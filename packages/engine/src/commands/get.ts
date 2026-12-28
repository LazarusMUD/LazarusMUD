import type { CommandHandler, CommandContext } from "./dispatch.js";
import { playCounts } from "../platform/playCounts.js";
import type { Currency, Room } from "../types/world.js";
import { matchGroundItemByName, freeInventorySlot, ljnsame, hasSlotFor, placeItem } from "./items.js";
import { updateEncumbrance, carriedItemWeight, coinWeight, NO_REFRESH } from "../player/encumbrance.js";
import { recalcStats } from "./equip.js";
import { C } from "./colors.js";
import { currencyPluralName, matchCurrencyName as matchCurrency, properCurrencyName } from "./currency.js";
import { givenName } from "../player/names.js";
import { ROOM_LEVEL_LOW } from "../player/prefs.js";
import { admitItem, releaseItem } from "../world/itemLimits.js";
import { addFloorItem, addHiddenItem, hiddenSlots, removeFloorItemAt } from "../world/roomContents.js";
import { foundBit, takeFoundHiddenItem } from "../world/hiddenSearch.js";
import type { ItemInstance } from "../types/player.js";
import type { ItemTemplate } from "../types/templates.js";
import { dllLine } from "../originals/text.js";


const DENOM_KEYS: (keyof Currency)[] = ["copper", "silver", "gold", "platinum", "runic"];

/** The coin name lookups live with the name tables (`commands/currency.ts`, which follows the USRCURNM option). */
export { matchCurrencyName as matchCurrency, properCurrencyName } from "./currency.js";

/** C `atol` (one copy, `shared/scriptText.ts`): `5x` -> 5, `x` -> 0, wraps mod 2^32. */
import { atol } from "../shared/scriptText.js";
export { atol };

/** `amount word` split: MARGV[1] and the rest of the line (MARGV[2..], RSTRIN-restored). */
export function splitAmount(args: string): { amount: string; rest: string } | null {
  const m = args.match(/^(\S+)\s+(.+)$/);
  return m ? { amount: m[1], rest: m[2] } : null;
}

/**
 * Coins pickable before the over-weight put-back
 * (_GET_MAX_WEIGHT - carried(+0xb4) - _GET_COIN_WEIGHT) * 3, floored at 0. Live: L1 elf
 * warrior, max 1680, nothing carried -> `get 99998 copper` answers 5040.
 */
function coinCapacity(ctx: CommandContext): number {
  const cap = (ctx.player.maxEncumbrance - carriedItemWeight(ctx.player, ctx.gameData) - coinWeight(ctx.player)) * 3;
  return cap < 0 ? 0 : cap;
}

/**
 * Move `amount` coins of one denomination from the room, then hand coins back one at a
 * time while over-weight (max 500 iterations), as the DLL's put-back loop does
 * . Returns the amount actually kept.
 */
function takeCoins(ctx: CommandContext, room: Room, d: number, amount: number, pile: Currency = room.groundCurrency): number {
  const key = DENOM_KEYS[d];
  // `_CMD_GET` adds to the denomination's own uint32 word and never calls
  // `_CLEANUP_CURRENCY` — picked-up coins are not re-denominated.
  ctx.player[key] = (ctx.player[key] + amount) >>> 0;
  pile[key] -= amount;
  const carried = carriedItemWeight(ctx.player, ctx.gameData);
  for (let n = 0; n <= 499 && amount >= 1 && ctx.player[key] !== 0; n++) {
    if (carried + coinWeight(ctx.player) <= ctx.player.maxEncumbrance) break;
    ctx.player[key] -= 1;
    pile[key] += 1; // back onto the pile it came from (cmd_get: the hidden pile too)
    amount -= 1;
  }
  ctx.player.dirty = true;
  ctx.send(`${C.white}${dllLine("11e8:43b", `${amount}`, properCurrencyName(amount, d))}`);
  ctx.sendToRoom(`${C.brown}${dllLine("11e8:454", givenName(ctx.player), currencyPluralName(d))}`, true, ROOM_LEVEL_LOW, false, undefined, undefined, [ctx.player.id]); // `_TELL_ROOM` level 20: only High listeners
  return amount;
}

/** The template of the hidden slot GET would take (`takeFoundHiddenItem`'s test), without taking it. */
function peekFoundHidden(room: Room, name: string, ctx: CommandContext): ItemTemplate | undefined {
  for (const [i, s] of hiddenSlots(room).entries()) {
    const t = s ? ctx.gameData.items.get(s.id) : undefined;
    if (t && ljnsame(name, t.name) && t.gettable && ((room.foundMask ?? 0) & foundBit(i)) !== 0) return t;
  }
  return undefined;
}

export const getCommand: CommandHandler = {
  name: "get",
  priority: 10,
  // DLL `_CMD_GET`. Order: no-arg syntax
  // whole-line room-item match -> on a miss, branch on word count into the currency paths.
  // Every refusal below is live-diffed (fixtures/invrefuse-get.json, 2026-10-02). Colour
  // prefixes: PRF 0x17 = bright red (refusals), 0x421 = white (coin lines).
  execute(ctx) {
    if (runGet(ctx) === NO_REFRESH) return;
    // every GET, the bare-word syntax line and each refusal too, ends in `get_encumbrance_percent` + `calculate_secondary_stats(usrnum, 2)`
    // (cmd_get); only a missing room returns first (SYS-currency-encumbrance-floor/encumpct-cached-readers)
    updateEncumbrance(ctx.player, ctx.gameData);
    recalcStats(ctx.player, ctx.gameData);
  },
};

/** The verb's own paths; {@link NO_REFRESH} = one that returns before the DLL's closing refresh. */
function runGet(ctx: CommandContext): void | typeof NO_REFRESH {
  const name = ctx.args.trim();
  if (name.length === 0) {
    ctx.send(`${C.bRed}${dllLine("11e8:3b2")}`);
    return;
  }

  const room = ctx.world.getRoom(ctx.player.room);
  if (!room) return NO_REFRESH;

  const ground = matchGroundItemByName(name, room.groundItems, ctx.gameData);
  // `remove_item_from_room`: the visible slots, then a hidden slot a SEARCH has found (world/hiddenSearch.ts); a failed add puts
  // the copy back where it came from, hidden or not.
  const hiddenHit = ground ? undefined : peekFoundHidden(room, name, ctx);
  const match = ground
    ? {
        template: ground.template,
        remove: (): ItemInstance => (removeFloorItemAt(room, ground.index), ground.item),
        addBack: (it: ItemInstance) => void addFloorItem(room, it),
      }
    : hiddenHit && {
        template: hiddenHit,
        remove: (): ItemInstance => takeFoundHiddenItem(room, ctx.gameData, (n) => ljnsame(name, n))!,
        addBack: (it: ItemInstance) => void addHiddenItem(room, it),
      };
  if (match) {
    // `_REMOVE_ITEM_FROM_ROOM` gives the floor copy's world count back; then `_ADD_ITEM_TO_INVENTORY`
    // the item's game limit FIRST (SYS-inventory/limited-items), then the slot gate and the
    // weight gate (coins count, F-105). A failed add puts the copy back through `_ADD_ITEM_TO_ROOM`
    // which is gated again: a copy that gate refuses is gone, silently.
    const itemId = match.template.id;
    releaseItem(ctx.world, ctx.gameData, itemId);
    const putBack = (text: string): void => {
      // the copy left its slot and comes back through `_ADD_ITEM_TO_ROOM`: the first empty slot, maybe a lower one
      const it = match.remove();
      if (admitItem(ctx.world, ctx.gameData, itemId)) match.addBack(it);
      ctx.send(text);
    };
    if (!admitItem(ctx.world, ctx.gameData, itemId)) {
      putBack(dllLine("1118:12d1")); // the limit refusal
      return;
    }
    // a key needs a key-ring slot, anything else a carry slot (SYS-inventory/key-ring)
    if (!hasSlotFor(ctx.player, match.template)) {
      releaseItem(ctx.world, ctx.gameData, itemId); // the add's own rollback
      putBack(dllLine("1118:1304")); // no free slot (F-182)
      return;
    }
    const load = carriedItemWeight(ctx.player, ctx.gameData) + coinWeight(ctx.player);
    if (match.template.weight + load > ctx.player.maxEncumbrance) {
      releaseItem(ctx.world, ctx.gameData, itemId); // the add's own rollback
      putBack(dllLine("1118:1304"));
      return;
    }
    placeItem(ctx.player, match.remove(), match.template);
    ctx.player.dirty = true;
    if (!ctx.player.bot) playCounts.pickup(itemId, ctx.player.room); // SYS-platform-beta/editor-telemetry-map (design §19.1)
    // the closing `_CALCULATE_SECONDARY_STATS(_USRNUM, 2)` counts a carried item's abilities at once (F-132)
    ctx.send(`${C.white}${dllLine("11e8:3cb", match.template.name)}`);
    ctx.sendToRoom(`${C.brown}${dllLine("11e8:403", givenName(ctx.player), match.template.name)}`, true, ROOM_LEVEL_LOW, false, undefined, undefined, [ctx.player.id]); // level 20
    return;
  }

  const cap = coinCapacity(ctx);
  const split = splitAmount(name);
  if (!split) {
    // One word: a bare currency name takes as much as is there and fits.
    const d = matchCurrency(name);
    if (d < 0) {
      ctx.send(`${C.bRed}${dllLine("11e8:4d1", name)}`);
      return;
    }
    const take = Math.min(room.groundCurrency[DENOM_KEYS[d]], cap);
    if (take <= 0) {
      ctx.send(`${C.white}${dllLine("11e8:4bb", currencyPluralName(d))}`);
      return;
    }
    takeCoins(ctx, room, d, take);
    return;
  }

  // Two or more words: `line `. The amount is capped BEFORE the currency
  // word is matched, so the syntax echo shows the capped value (`GET 5040 {Currency}`).
  let amount = atol(split.amount);
  if (amount < 1 || amount > 99998) {
    ctx.send(`${C.bRed}${dllLine("11e8:49a")}`);
    return;
  }
  if (amount > cap) amount = cap;
  const d = matchCurrency(split.rest);
  if (d < 0) {
    ctx.send(`${C.bRed}${dllLine("11e8:47f", `${amount}`)}`);
    return;
  }
  // The pile in plain sight, else the hidden pile (+0x540..+0x550, the STASH), whichever holds the whole amount; the two are
  // never combined (cmd_get). Only this amount form reaches the hidden pile.
  const key = DENOM_KEYS[d];
  if (room.groundCurrency[key] >= amount) takeCoins(ctx, room, d, amount);
  else if (room.hiddenCurrency && room.hiddenCurrency[key] >= amount) takeCoins(ctx, room, d, amount, room.hiddenCurrency);
  else ctx.send(`${C.white}${dllLine("11e8:46a", `${amount}`, properCurrencyName(amount, d))}`);
}
