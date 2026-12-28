import type { CommandContext, CommandHandler } from "./dispatch.js";
import { carriedItemWeight, coinWeight } from "../player/encumbrance.js";
import { runRoomSpecialCommand } from "../quests/host.js";
import type { ShopTemplate } from "../types/templates.js";
import { ambiguityLines, dllInventorySlots, findItemInInventory, FIND_ANY, freeInventorySlot, isInWornSlots, ljnsame, removeItemById, hasSlotFor, placeItem } from "./items.js";
import { givenName } from "../player/names.js";
import { properCurrencyName } from "./get.js";
import type { ShopRow } from "@lazarus/protocol/messages";
import { costInCopper, currencyPluralName, deductCopper, deductCopperTaken, formatCoinsTaken, addCopper, canAfford, formatCurrency, listPriceParts, shopBuyPrice, shopSellPrice } from "./currency.js";
import { userCanUse } from "./equip.js";
import { holdDynamicSources, refreshMaxWeight } from "../player/stats.js";
import { dropResidue, C } from "./colors.js";
import { terminatePlayerSpell } from "../world/timedEffects.js";
import { defaultRng } from "../util/rng.js";
import { sameTo } from "./topten.js";
import { trainLevel } from "./train.js";
import { shopSays } from "./shopSays.js";
import { admitItem, releaseItem } from "../world/itemLimits.js";
import { GF_OVERFLOW } from "../world/gangs.js";
import { sysopOptions } from "../data/sysopOptions.js";
import { CUR_UNDEFINED } from "../world/gangShops.js";
import { dll, dllf, dllLine } from "../originals/text.js";
import { ABL_GANGDEED } from "@lazarus/game-model";
import { s16, u16 } from "../util/int16.js";

/**
 * The shop a LIST / BUY / SELL acts on: the DLL tests `room.roomType == 1` (`*(int*)(room+0x43c)`) in
 * `_CMD_LIST`, `_CMD_BUY` and `_CMD_SELL` and only then reads the shop number
 * (`room+0x43e`). A room that merely NAMES a shop but is another room type (the Temple Healer is roomType 3
 * with shop 4) is not a shop: live healer.json 2026-10-12, `list` there is line
 * . (bank.ts / train.ts already gate on roomType 1.)
 */
export function getShop(ctx: Parameters<CommandHandler["execute"]>[0]): ShopTemplate | null {
  const room = ctx.world.getRoom(ctx.player.room);
  if (!room || room.template.roomType !== 1 || room.template.shopNum <= 0) return null;
  const shop = ctx.gameData.shops.get(room.template.shopNum);
  return shop ? ctx.world.shopStock.view(shop) : null; // the live lines (ADR-0033 rule 8: stock is world state)
}

/**
 * `_CMD_APPRAISE` is the exception: it tests only that the shop number (`room+0x43e`) is non-zero
 * with NO roomType test, before calling `_SELL_ITEM(shop, appraise=1)`.
 */
function getShopByNumber(ctx: Parameters<CommandHandler["execute"]>[0]): ShopTemplate | null {
  const room = ctx.world.getRoom(ctx.player.room);
  if (!room || room.template.shopNum <= 0) return null;
  const shop = ctx.gameData.shops.get(room.template.shopNum);
  return shop ? ctx.world.shopStock.view(shop) : null;
}

/**
 * F-020(2): a shop buys/appraises an item only if that item is in its STOCK
 * list — matched by item number, not by broad type. DLL `_SELL_ITEM`
 *  loops the shop's 20 item entries and matches the player's item by
 * identity; selling reuses the same "does the shop carry this?" check as buying
 * (`_SHOP_SELLS_ITEM`). Oracle-supported: the Newhaven Weapons Shop bought a
 * `club` (stocked) but refused a `waterskin` (line).
 * (The same-type-but-not-stocked case — e.g. a dagger at that shop — is
 * DLL-clear but not separately oracle-captured.)
 */
function shopBuysItem(shop: ShopTemplate, templateId: number): boolean {
  return shop.items.some((si) => si.itemId === templateId);
}

/**
 * One `list` row's columns, `_DISPLAY_SHOP_ITEMS`, SYS-status-displays/column-layout
 *   priced DS `%s%-29.29s %s%-8d %5d %-8s` (the `%5u` twin is the shop-type-11 branch)
 *   free DS `line `
 * (`%s` = the green / cyan colour escapes). The name is cut at 29 and followed by one space; the quantity is `%-8d`;
 * the price is `%5d` then a space and the denomination name `%-8s` (every denomination name is longer than 8, so no
 * pad). The header `Item` + 26 spaces + `line ` and the 54-dash rule are in `listCommand`.
 */
export function shopListNameCell(name: string): string {
  return `${name.slice(0, 29).padEnd(29)} `;
}
export function shopListTail(quantity: number, price: { price: number; currency: string } | null): string {
  // the quantity is an unsigned word printed with `%-8d`, so above 32767 it reads negative (driven shop-list-gang.json gang-qty-big)
  const qty = String(s16(quantity)).padEnd(8);
  return price ? `${qty} ${String(price.price).padStart(5)} ${price.currency.padEnd(8)}` : `${qty}     Free`;
}

/** Shop type 11, a gang house shop: STOCKed by its gang, never restocked (world/shopRestock.ts) or sold to. */
const GANG_SHOP = 11;

/**
 * A gang shop's first 10 slots are its stock, and they are the shop's LIVE record (STOCK / UNSTOCK
 * MARKUP write it: world/gangShops.ts); other shops use their live lines as `getShop` returned them (world/shopStock.ts). `shop` as
 * returned is the shop to read `items` and `markup` from.
 */
function liveShop(ctx: CommandContext, shop: ShopTemplate): ShopTemplate {
  if (shop.shopType !== GANG_SHOP) return shop;
  const st = ctx.world.gangShops.get(shop);
  return { ...shop, items: st.slots, markup: st.markup };
}
function shopSlots(shop: ShopTemplate): ShopTemplate["items"] {
  return shop.shopType === GANG_SHOP ? shop.items.slice(0, 10) : shop.items;
}

/**
 * A gang shop slot's asking price: the price its gang set (`regentime`, extracted as `restockRate`) in
 * the slot's currency (`regennum`, `restockAmount`), marked up but not converted, always the plural name; 0 is "Free".
 * Driven gang-shop-list.
 */
function gangListPrice(si: ShopTemplate["items"][number], markup: number): { price: number; currency: string } | null {
  if (si.restockRate === 0) return null;
  return { price: u16(Math.floor((si.restockRate * (markup + 100)) / 100)), currency: currencyPluralName(si.restockAmount) };
}

/**
 * What `list` shows in this room, built once for the typed command and the client's silent `query` (client-data-silent):
 * null = no shop here (the typed command's refusal); a bank = the banking block, no rows; else the printed lines (4 = header
 * only: nothing in stock, which prints nothing) and the same rows as data.
 */
export function shopListOf(ctx: CommandContext): { bank: boolean; lines: string[]; rows: ShopRow[] } | null {
  const shop = getShop(ctx);
  if (!shop) return null;

  // `_DISPLAY_SHOP_ITEMS` : a shop of type 7 (a bank) prints the banking-services block (white on black
  // no item rows). Driven: shop-gate.json `S-bank-*` (the five bank rooms).
  if (shop.shopType === 7) {
    return { bank: true, lines: [`${C.white}${dllLine("1160:1e01")}\n${dllLine("1160:1e14")}\n${dllLine("1160:1e26")}`], rows: [] };
  }

  // Color (oracle shop-weapons / shop-armour `list`): the intro line is white
  // on black (`37;40`); the "Item" column label is green on black (`32;40`); the
  // line header AND the dashes rule are cyan on black (`36;40`); each
  // row is a green name (`32;40`) followed by a cyan quantity+price (`36;40`).
  const lines: string[] = [];
  lines.push(`${C.white}${dllLine("1160:1e35").slice(0, -1)}`); // ends CR CR: the second CR is the blank line
  lines.push("");
  lines.push(dllLine("1160:1e5e", C.green, C.cyan));
  lines.push(`${C.cyan}------------------------------------------------------`);

  const view = liveShop(ctx, shop);
  const rows: ShopRow[] = [];
  for (const si of shopSlots(view)) {
    const template = ctx.gameData.items.get(si.itemId);
    if (!template) continue;
    if (si.quantity <= 0) continue; // #8 (F-058, oracle): depleted slots are HIDDEN from `list`
    const price = shop.shopType === GANG_SHOP ? gangListPrice(si, view.markup) : listPriceParts(template.cost, template.costType, shop.markup);
    // `_DISPLAY_SHOP_ITEMS`: `_USER_CAN_USE` false -> set (a scroll above the user's level: the spell
    // gate's level prefix, which the CLRPRF drops) picks, else. Driven: shop-gate.json.
    const gate = userCanUse(ctx.player, template, ctx.gameData);
    const suffix = gate.ok ? "" : gate.tooPowerful ? dllLine("1160:1f88") : dllLine("1160:1f99");
    lines.push(`${C.green}${shopListNameCell(template.name)}${C.cyan}${shopListTail(si.quantity, price)}${suffix}`);
    rows.push({
      name: template.name.slice(0, 29).trimEnd(),
      quantity: s16(si.quantity),
      price: price ? price.price : null,
      currency: price ? price.currency : null,
      mark: gate.ok ? null : gate.tooPowerful ? "tooPowerful" : "cantUse",
    });
  }
  return { bank: false, lines, rows };
}

export const listCommand: CommandHandler = {
  name: "list",
  priority: 10,
  execute(ctx) {
    const list = shopListOf(ctx);
    if (!list) {
      ctx.send(`${C.bRed}${dllLine("11b8:b4b")}`); // oracle (F-020, dispatch-entrance: 1;31;40)
      return;
    }
    if (list.bank) {
      ctx.send(list.lines[0]);
      ctx.shopShown?.({ type: "shop", bank: true, rows: [] });
      return;
    }
    // SYS-platform-beta/v15-shop-frame: the rows just built, as data (empty = the silent no-stock case below).
    ctx.shopShown?.({ type: "shop", bank: false, rows: list.rows });

    // `_DISPLAY_SHOP_ITEMS` prints the header only when it reaches the FIRST stocked
    // slot, so a shop with nothing to show prints nothing at all (the engine's "  Nothing for sale." was an
    // invention). Live healer.json 2026-10-12: `list` in the Newhaven healer (roomType 1, shop 4, no items) is
    // silent. The Temple Healer's not-in-a-shop reply (F-058) was its roomType 3 (getShop), not its shop type.
    if (list.lines.length === 4) return;

    ctx.send(list.lines.join("\n"));
  },
};

export const buyCommand: CommandHandler = {
  name: "buy",
  priority: 10,
  execute(ctx) {
    // `_CMD_BUY` tests `_MARGC == 1` BEFORE the shop, so a bare BUY/ORDER is the
    // syntax line in or out of a shop (live n4d-order-*; the old in-shop "Buy what?" was invented).
    const name = ctx.args.trim();
    if (name.length === 0) {
      ctx.send(`${C.bRed}${dllLine("11b8:b76")}`);
      return;
    }

    const shop = getShop(ctx);
    if (!shop) {
      // `_CMD_BUY` in a room that is not roomType 1: first `BUY ROOM` (gang house text)
      // then the room's SPECIAL COMMAND (`room+0x5ab`, a text block run through `_PERFORM_SPECIAL_COMMAND`) which, when it
      // does not consume the line, makes BUY unrecognised so the text is SPOKEN (live healer.json 2026-10-12: `buy healing`
      // in the Temple Healer, room 527 with special 159, is `You say "buy healing"`); only a room with no special command
      // prints the line below (the Village Entrance).
      // `sameas(margv[1],"room")`: whole first word, case-blind, ahead of the special command; outside a shop it is only
      // this line, no lease (cmd_buy; driven buy-room*, SYS-gangs/buy-room). In a shop it is an item name.
      // A consumed line gets `_CMD_BUY`'s own prompt and returns 1 (-2e4x), so the input loop prompts
      // again: the `_CMD_USE` shape, two prompts (live for USE; BUY driven, quests/host.test.ts "BUY vs driven _CMD_BUY").
      if (name.split(/\s+/)[0].toLowerCase() === "room") {
        ctx.send(`\x1b[0;37;40m${dllLine("11b8:b8f")}`); // ANSI_NORMAL
        return;
      }
      if (roomSpecialCommand(ctx)) return consumedBySpecialCommand(ctx, name) ? undefined : { fallthrough: true };
      ctx.send(`${C.bRed}${dllLine("11b8:bc5")}`); // oracle (F-020, dispatch-entrance: 1;31;40)
      return;
    }

    // "buying gives the player away": cmd_buy, in a ROOM_SHOP room with a word typed, before the item lookup
    // (driven valid-arg-clears.json T-shop-buy_*: an unknown item clears too; a bare BUY and a non-shop room do not)
    ctx.player.sneaking = false;
    ctx.player.hidden = false;
    shopSays(ctx, (said) => buyInShop(said, shop, name));
    // In a shop room `_CMD_BUY` runs the special command AFTER `_BUY_ITEM`; a line it does not
    // consume makes BUY unrecognised, so the input is ALSO spoken after the purchase lines (5 shipped shop rooms).
    if (roomSpecialCommand(ctx) && !consumedBySpecialCommand(ctx, name)) return { fallthrough: true };
  },
};

/** The room special command over the BUY line; consumed = `_CMD_BUY`'s `_PRF_PROMPT`, then 1. */
function consumedBySpecialCommand(ctx: CommandContext, name: string): boolean {
  if (!runRoomSpecialCommand(ctx, ctx.rawInput ?? `buy ${name}`)) return false;
  ctx.sendPrompt?.();
  return true;
}

/** The room's `room+0x5ab` special-command block (0 = none). */
function roomSpecialCommand(ctx: CommandContext): number {
  return ctx.world.getRoom(ctx.player.room)?.template.specialCommand ?? 0;
}

/** `_BUY_ITEM` in a shop room. */
function buyInShop(ctx: CommandContext, shop: NonNullable<ReturnType<typeof getShop>>, name: string): void {
  // `_BUY_ITEM` tests the shop TYPE first: a healer (type 5) answers three typed prefixes itself and
  // everything else goes on to the ordinary goods lookup below (an empty stock: line).
  if (shop.shopType === 5) {
    const service = healerService(name);
    if (service) {
      buyHealerService(ctx, service);
      return;
    }
  }

  // The training hall sells the next level: `buy t[raining]` is `train_level` (`sameto(name, "training")`
  // SYS-xp-leveling/buy-training).
  if (shop.shopType === 8 && sameTo(name, "training")) {
    trainLevel(ctx, shop);
    return;
  }

  const live = liveShop(ctx, shop); // a gang shop sells what its gang STOCKed (cmd_stock), at the price it set
  const lookup = shopItemFromName(ctx, live, name);
  if (!lookup.found) {
    if (lookup.options.length) ctx.send(ambiguityLines(lookup.options).join("\n"));
    else ctx.send(`${C.white}${dllLine("1118:15a7", name)}`); // live 2026-10-02: 37;40
    return;
  }
  const { found, template: foundTemplate } = lookup.found;

  // A deed shop (type 12) gates the buyer before the stock or the purse (buy_item; driven
  // deed-shop-leader-buy, SYS-gangs/deed-shop-leader). Past the gate the deed is an ordinary purchase: no gang or house state
  // changes here (the deed's carrier becomes the holder at the nightly cleanup, SYS-gangs/ganghouse-cleanup).
  if (shop.shopType === 12) {
    const refusal = deedShopRefusal(ctx);
    if (refusal) {
      ctx.send(refusal);
      return;
    }
  }

  // #8: the shop record IS the live stock. A depleted slot is not buyable — DLL
  // `_BUY_ITEM` leaves the buy flag unset when ShopNow==0 and falls through to
  // . (Decompile-sourced; live-unverified.)
  if (found.quantity <= 0) {
    ctx.send(dllLine("1118:15c0", foundTemplate.name));
    return;
  }

  // A gang shop charges its slot's own price and currency, then the usual markup and charm (driven
  // gang-shop-buy gang-rich: a torch at 1 copper).
  const total = shop.shopType === GANG_SHOP
    ? shopBuyPrice(costInCopper(found.restockRate, found.restockAmount), live.markup, ctx.player.stats.chr)
    : buyPrice(foundTemplate, shop.markup, ctx.player.stats.chr);

  // `_BUY_ITEM` takes the item's shop-room row out of the world count as soon as a stocked slot matches
  // (`_REMOVE_LOGICAL_FROM_ROOM`, a limited item only), BEFORE the afford test, and puts it back only when the player
  // cannot pay. The shop's stock carries no rows of its own, so each purchase lowers a limited item's count by one more
  // than the copy it hands over. The drifted count persists across a restart as the DLL's item record does
  // (world/itemLimits.ts `flushItemCounts`, SYS-inventory/limited-items-shops).
  releaseItem(ctx.world, ctx.gameData, foundTemplate.id);

  // F-105: DLL `_BUY_ITEM` order is AFFORD -> ADD -> DEDUCT, and the engine had it
  // backwards (slot -> deduct -> add) with two invented strings. Decompile
  // `_CHECK_CURRENCY(price)` runs FIRST and, on failure, sets refusal
  // code 2 whose switch arm prints `line ` WITH the item
  // name; only then is `_ADD_ITEM_TO_INVENTORY` attempted; `_DEDUCT_CURRENCY` fires
  // AFTER a successful add, so a refused add never charges the player. So when a
  // purchase fails BOTH tests, vanilla reports the affordability one.
  // BF-003: a price past the uint32 currency word cannot be charged; refuse it as unaffordable.
  if (!canAfford(ctx.player, total)) {
    admitItem(ctx.world, ctx.gameData, foundTemplate.id); // the `_ADD_LOGICAL_TO_ROOM` put-back
    ctx.send(dllLine("1118:15d9", foundTemplate.name)); // (decompile-sourced; live-unverified)
    return;
  }

  // `_ADD_ITEM_TO_INVENTORY` gates on TWO separate conditions with two
  // DIFFERENT strings — the engine collapsed both into one invented line:
  //   (a) the game limit (`_ADD_LOGICAL_TO_USER`, SYS-inventory/limited-items) ->, tested first
  //   (b) over capacity, or no free slot -> (F-182: the slot case was read as 12d1)
  if (!admitItem(ctx.world, ctx.gameData, foundTemplate.id)) {
    ctx.send(dllLine("1118:12d1"));
    return;
  }
  if (!hasSlotFor(ctx.player, foundTemplate)) { // a key needs a key-ring slot (SYS-inventory/key-ring)
    releaseItem(ctx.world, ctx.gameData, foundTemplate.id); // the add's own rollback
    ctx.send(dllLine("1118:1304")); // (F-182)
    return;
  }

  // Weight test mirrors the DLL's operand order and is evaluated BEFORE payment, so
  // it uses the pre-purchase coin weight (coins are part of the load — F-082).
  // `(itm->weight + plr->wgt) + get_coin_weight > get_max_weight`: the raw weights, never the stored
  // percent (stale after give / sell / rob, and floored: SYS-currency-encumbrance-floor/encumpct-cached-readers)
  if (foundTemplate.weight + carriedItemWeight(ctx.player, ctx.gameData) + coinWeight(ctx.player) > ctx.player.maxEncumbrance) {
    releaseItem(ctx.world, ctx.gameData, foundTemplate.id); // the add's own rollback
    ctx.send(dllLine("1118:1304"));
    return;
  }

  // DLL deducts only after the add succeeds: every gate of the add is behind us here, so the coins go first and the item is
  // handed over only when they were taken (SYS-banking/wallet-two-totals).
  // `deduct_currency(..., cost, 1)` prints what it TOOK, not the price: " nothing" at 0, else each
  // denomination taken (copper first, then a coin broken for change). The price's fewest-coin form agrees only when no coin is
  // broken (driven deed-shop-leader-buy leader-rich: 100000 copper + 1 runic broken -> "30 platinum, 100000 copper"
  // for a 40-platinum price; SYS-shops/buy-coins-taken-text).
  const taken = deductCopperTaken(ctx.player, total);
  if (taken === null) {
    ctx.send(dllLine("1118:15d9", foundTemplate.name));
    return;
  }
  placeItem(ctx.player, { templateId: foundTemplate.id, charges: foundTemplate.uses }, foundTemplate);
  ctx.player.dirty = true;
  found.quantity -= 1; // #8: DLL `_BUY_ITEM` decrements ShopNow after payment; buy does NOT restock
  if (shop.shopType === GANG_SHOP) {
    // the last copy of a gang shop slot clears it: item 0, price 0, currency CUR_UNDEFINED (buy_item); the owner stays
    if (found.quantity === 0) Object.assign(found, { itemId: 0, restockRate: 0, restockAmount: CUR_UNDEFINED });
    ctx.world.gangShops.save(shop);
    // The takings go to the stocker's bank-8 book (deposit_gangleaders_account, SYS-gangs/shops-funds).
    ctx.world.gangShops.deposit(shop, total);
  } else {
    // F-086: ShopNow lives in the shop record in vanilla, so the decrement has to
    // outlive the process — otherwise a restart is a free full restock.
    ctx.world.shopStock.record(shop.id, found);
  }
  // Oracle (shop-buy-sell): a zero-cost BUY renders "for nothing." — distinct from
  // SELL, which renders the zero with the coin name even at zero (asymmetric in the
  // DLL: buy uses a price formatter with a 'nothing' zero-case, sell does not).
  const priceText = formatCoinsTaken(taken).slice(1);
  // `_BUY_ITEM`: (the DLL's line clear) + to the room BEFORE the buyer's line, so the
  // room line is the command's first flush and carries its PRF residue; the buyer's reads bare (live 2026-10-19
  // a `buy` of item 42, Skali's; SYS-host-services/prf-residue-room).
  ctx.sendToRoom(dllLine("1118:171c", givenName(ctx.player), foundTemplate.name), true);
  const bought = `${dllf("1118:1732", foundTemplate.name)} ${priceText}.`;
  ctx.send(bought);
}


export const sellCommand: CommandHandler = {
  name: "sell",
  priority: 10,
  execute(ctx) {
    // `_CMD_SELL` tests MARGC == 1 BEFORE the room (cmd_sell, as BUY): a bare SELL is the syntax line in or out of a shop
    // (driven valid-arg-clears.json T-out-sell_bare: at Town Gates)
    const name = ctx.args.trim();
    if (name.length === 0) {
      ctx.send(`${C.bRed}${dllLine("11b8:bef")}`); // (live n4b-sell-appraise: 1;31;40)
      return;
    }

    const shop = getShop(ctx);
    if (!shop) {
      ctx.send(`${C.bRed}${dllLine("11b8:c04")}`); // oracle (F-020 family; LIST/BUY captured 1;31;40)
      return;
    }

    // "selling gives the player away": cmd_sell, in a ROOM_SHOP room with a word typed, before the item lookup
    // (driven valid-arg-clears.json T-shop-sell_*: an item not carried clears too)
    ctx.player.sneaking = false;
    ctx.player.hidden = false;
    shopSays(ctx, (said) => sellInShop(said, shop, name));
  },
};

/** The in-shop part of `sell`: everything it prints to the player is framed by `shopSays`. */
function sellInShop(ctx: CommandContext, shop: NonNullable<ReturnType<typeof getShop>>, name: string): void {
  if (refusesSale(ctx, shop)) return;
  const match = sellLookup(ctx, name);
  if (!match) return;

  // F-020(2): the shop only buys items it stocks.
  if (!shopBuysItem(shop, match.template.id)) {
    ctx.send(dllLine("1118:17ec", match.template.name));
    return;
  }

  const sellValue = sellPrice(match.template, ctx.player.stats.chr);
  const deedBack = deedShopTakesBack(ctx, shop, match.template.id);

  // `_REMOVE_ITEM_FROM_INVENTORY` by id: a worn sole copy comes off as it is sold (live
  // 2026-10-02, match-shop-armour-worn) — SYS-shops/sell-worn.
  // sell_item never recalcs: the cached skills and the dynamic fields keep the sold item (SYS-rest-meditate/secondary-recalc-give-sell-rob)
  holdDynamicSources(ctx.player);
  removeItemById(ctx.player, match.template.id, ctx.gameData);
  releaseItem(ctx.world, ctx.gameData, match.template.id); // `_REMOVE_ITEM_FROM_INVENTORY`
  addCopper(ctx.player, sellValue);
  refreshMaxWeight(ctx.player, ctx.gameData);
  ctx.player.dirty = true;
  // #8: DLL `_SELL_ITEM` adds the sold item back to the shop's stock (ShopNow += 1)
  // when below max and not a gang shop (0xc) — so buy-then-sell is stock-neutral.
  // (Appraise does NOT: the DLL gates this on the sell-vs-appraise flag.)
  const stockSlot = shop.items.find((si) => si.itemId === match.template.id);
  // A restocked copy goes into the shop room through `_ADD_LOGICAL_TO_ROOM`, gated by the item's game limit
  // refused, the stock slot is not raised. A copy the shop does not restock is destroyed (its count was given back
  // above). SYS-inventory/limited-items.
  if (stockSlot && shop.shopType !== 0xc && stockSlot.quantity < stockSlot.maxQuantity &&
      admitItem(ctx.world, ctx.gameData, match.template.id)) {
    stockSlot.quantity += 1;
    ctx.world.shopStock.record(shop.id, stockSlot); // F-086
  }
  // A deed taken back is recorded in the shop room (`_ADD_LOGICAL_TO_ROOM`); refused, the first stocked slot of it loses one
  if (deedBack && !admitItem(ctx.world, ctx.gameData, match.template.id)) {
    const stocked = shop.items.find((si) => si.itemId === match.template.id && si.quantity > 0);
    if (stocked) {
      stocked.quantity -= 1;
      ctx.world.shopStock.record(shop.id, stocked);
    }
  }
  // to the room, then — the price is credited
  // as copper (player+0x613) and printed as one copper count via _PROPER_CURRENCY_NAME(n, 0)
  // (live 2026-10-02: lantern → line).
  ctx.sendToRoom(dllLine("1118:17bd", givenName(ctx.player), match.template.name), true);
  ctx.send(dllLine("1118:17d4", match.template.name, sellValue, properCurrencyName(sellValue, 0)));
}

export const appraiseCommand: CommandHandler = {
  name: "appraise",
  priority: 10,
  execute(ctx) {
    // F-019/F-020 (oracle hverbone, Newhaven Weapons Shop): APPRAISE is shop-gated.
    //   outside a shop / no arg       -> speech (`You say "appraise ..."`)
    //   `appraise <not held>` -> line
    //   `appraise <held, not stocked>`-> line (F-020)
    //   `appraise <held, stocked>` -> line
    const shop = getShopByNumber(ctx);
    if (!shop) {
      return { fallthrough: true } as const;
    }

    const name = ctx.args.trim();
    if (name.length === 0) {
      return { fallthrough: true } as const;
    }

    shopSays(ctx, (said) => appraiseInShop(said, shop, name));
  },
};

/** The in-shop part of `appraise`: everything it prints to the player is framed by `shopSays`. */
function appraiseInShop(ctx: CommandContext, shop: NonNullable<ReturnType<typeof getShopByNumber>>, name: string): void {
  if (refusesSale(ctx, shop)) return;
  const match = sellLookup(ctx, name);
  if (!match) return;

  // F-020(2): the shop only appraises/buys items it stocks.
  if (!shopBuysItem(shop, match.template.id)) {
    ctx.send(dllLine("1118:17ec", match.template.name));
    return;
  }

  const value = sellPrice(match.template, ctx.player.stats.chr);
  deedShopTakesBack(ctx, shop, match.template.id); // PF_SOLDDEED on APPRAISE too (sic)
  const currency = properCurrencyName(value, 0);
  ctx.send(dllLine("1118:1797", value, currency, match.template.name)); // same copper form as SELL
  ctx.shopShown?.({ type: "appraise", item: match.template.name, value, currency }); // SYS-platform-beta/v15-shop-frame
}

/**
 * The deed shop's buyer gate (buy_item), in source order
 *  - reason 6: no gang record for `Player.gang`, or the record's leader is not the given name (sameas: whole, case-blind; a
 *    disbanded gang's leader passes, driven gang-disbanded);
 *  - a deed (ability 181, any house) in the 100 carry slots is reason 4, which the experience test then turns into reason 5
 *    (sic: never prints; driven deed-in-pack, deed-in-pack-overflow)
 *  - reason 5: the gang's exp (unsigned) below GANGEXP*10000; GF_OVERFLOW counts as enough (driven exp-*);
 *  - reason 7: PF_SOLDDEED, over 4 and 5 (driven sold-deed*).
 * The DLL's sysop-debug lines (line, "GANG EXP :...") are not sent: no-finding: sysop-only diagnostics, not
 * game content (ADR-0021).
 */
function deedShopRefusal(ctx: CommandContext): string | null {
  const p = ctx.player;
  const g = p.gang ? ctx.world.gangs.get(p.gang) : undefined;
  if (!g || g.leader.toLowerCase() !== givenName(p).toLowerCase()) return dllLine("1118:166d");
  const hasDeed = p.inventory.some((it) => (it ? ctx.gameData.items.get(it.templateId)?.abilities.some((a) => a.id === ABL_GANGDEED) : false) ?? false);
  const need = sysopOptions.GANGEXP * 10000;
  const have = g.flags & GF_OVERFLOW && !hasDeed ? need : g.exp >>> 0;
  let refusal: string | null = null;
  if (need > have || hasDeed) refusal = dllLine("1118:161c");
  if (p.soldDeed) refusal = dll("1118:16a7").replace(/\r\n?/g, "\n"); // two lines, CR-broken in the DLL
  return refusal;
}

/**
 * A deed sold or appraised at the deed shop (sell_item): every slot of that deed below its max sets
 * PF_SOLDDEED, on APPRAISE too (sic). The deed is not put back on the shelf. Returns whether the sold copy is recorded in the
 * shop room (`restocked`: then `add_logical_to_room`). Driven deed-shop-leader-sell / -appraise.
 */
function deedShopTakesBack(ctx: CommandContext, shop: ShopTemplate, itemId: number): boolean {
  if (shop.shopType !== 12) return false;
  const below = shop.items.some((si) => si.itemId === itemId && si.quantity < si.maxQuantity);
  if (below) {
    ctx.player.soldDeed = true;
    ctx.player.dirty = true;
  }
  return below;
}

/** `sell_item`, SELL and APPRAISE alike: a gang shop is stocked only by STOCK, before any item lookup
 *  (driven gang-shop-sell). */
function refusesSale(ctx: import("./dispatch.js").CommandContext, shop: ShopTemplate): boolean {
  if (shop.shopType !== GANG_SHOP) return false;
  ctx.send(dllLine("1118:1752"));
  return true;
}

/**
 * DLL `_SELL_ITEM` lookup, shared by SELL and APPRAISE: any-item
 * `_FIND_ITEM_IN_INVENTORY` (worn included); several candidates print the ambiguity list; a
 * miss is (whole typed text); a worn SOLE copy of a
 * cursed item (ability 0x52/0x53) is.
 */
function sellLookup(ctx: import("./dispatch.js").CommandContext, name: string) {
  const found = findItemInInventory(ctx.player, name, FIND_ANY, ctx.gameData);
  if (found.ambiguous) {
    ctx.send(ambiguityLines(found.options).join("\n"));
    return null;
  }
  dropResidue(ctx); // after the ambiguity list (printed with the residue): `_TERMINATE_MULTIPLE_MATCHES(1)` CLRPRFs (prf-residue census)
  const match = found.match;
  if (!match) {
    ctx.send(dllLine("1118:1806", name));
    return null;
  }
  const t = match.template;
  if (t.abilities.some((a) => a.id === 82 || a.id === 83) && isInWornSlots(ctx.player, t.id) &&
      dllInventorySlots(ctx.player).filter((it) => it?.templateId === t.id).length < 2) {
    ctx.send(`${C.bRed}${dllLine("1118:177a")}`); // ANSI_CLRLINE ANSI_LTREDBLK, (driven: strings/equip-curse.json)
    return null;
  }
  return match;
}

/**
 * DLL `_GET_SHOP_ITEM_FROM_NAME`: `_LJNSAME(typed, name)` over the 20
 * shop slots, no strip-last-word retry. The first hit returns at once if its name `SAMEAS` the
 * typed text; a later exact hit also wins (clearing any list). Otherwise one hit is the item and
 * two or more print the options — the second hit is added before the first, then the rest in
 * slot order (the 2nd-hit branch adds itself, then re-fetches and adds the first).
 */
export function shopItemFromName(ctx: import("./dispatch.js").CommandContext, shop: ShopTemplate, typed: string) {
  type Hit = { found: ShopTemplate["items"][number]; template: import("../types/templates.js").ItemTemplate };
  const same = (t: Hit["template"]) => t.name.toLowerCase() === typed.toLowerCase();
  let first: Hit | null = null;
  let count = 0;
  const options: string[] = [];
  for (const si of shop.items.slice(0, 20)) {
    const template = ctx.gameData.items.get(si.itemId);
    if (!template || !ljnsame(typed, template.name)) continue;
    count++;
    const hit = { found: si, template };
    if (count === 1) {
      if (same(template)) return { found: hit, options: [] };
      first = hit;
      continue;
    }
    if (same(template)) return { found: hit, options: [] };
    options.push(template.name);
    if (count === 2) options.push(first!.template.name);
  }
  return count === 1 ? { found: first, options: [] } : { found: null, options };
}

// DLL `_BUY_ITEM` price arithmetic, transcribed as exact unsigned-32 math in
// currency.ts shopBuyPriceVanilla; the engine charges shopBuyPrice = the same formula without
// the 2^32 product wrap (BF-003): markup then charm (110 - CHR/5)%, with bases over 100,000 copper
// divided by 100 first and multiplied back after (low two digits truncated). Oracle points:
// CHR 40 and CHR 63 (F-104); full CHR x base x markup surface in currencyPrice.test.ts.
function buyPrice(item: import("../types/templates.js").ItemTemplate, shopMarkup: number, chr: number): number {
  return shopBuyPrice(costInCopper(item.cost, item.costType), shopMarkup, chr);
}

// #8 (F-058, oracle byte-exact at hwarriorc CHR 40: 15-gold kite shield sold for 675
// copper = floor(45 * 1500 / 100)). SELL uses its OWN charm term, NOT the buy discount:
// DLL `_SELL_ITEM`: charm_mod = floor(CHR/2)+25; sell = lo32(charm_mod *
// base_copper) / 100 — no >100k divide on this path. Vanilla's unsigned-32 product wrap
// (laen longsword + deathcoil at any CHR, white parchment deed at CHR >= 122) is FIXED, not
// reproduced: operator ruled it a bug 2026-09-30 (BF-003, vanilla-bug-fixes.md).
function sellPrice(item: import("../types/templates.js").ItemTemplate, chr: number): number {
  return shopSellPrice(costInCopper(item.cost, item.costType), chr);
}

type HealerService = "healing" | "curing";

/**
 * `_BUY_ITEM` shop type 5: `SAMETO(typed, "healing")`, then `SAMETO(typed, "curing")`
 * (1418), then `SAMETO(typed, "cure poison")` (141f) — SAMETO is "the typed text is a case-insensitive PREFIX of the
 * literal" (MBBSEmu `sameto`), so `h`, `heal` heal; `c`, `cur`, `curing` and `cure poison` cure; `cure` alone
 * matches only the third; `healing please` and `line line 1` match none. The last two tests share one body.
 * Live healer.json 2026-10-12: `buy heal`, `BUY H`, `buy cure`, `buy cure` plus a longer word (not a known item).
 */
function healerService(typed: string): HealerService | null {
  if (sameTo(typed, "healing")) return "healing";
  if (sameTo(typed, "curing") || sameTo(typed, dll("1118:141f"))) return "curing";
  return null;
}

// The healer's lines sit on the command's own 0;37;40 base (the oracle stream opens every BUY reply with it) and
// then switch to bright blue (paid) or bright red (refused): live healer.json actorRaw `\x1b[1;34m` / `\x1b[1;31m`.
const HEALER_PAID = "\x1b[1;34;40m";
const HEALER_REFUSED = C.bRed;


/**
 * DLL healer services. The price is fixed, with no charm or markup term (F-148):
 *   healing — `(maxHp - hp) * 2` copper, evaluated in 16-bit `int` arithmetic and passed as a signed long (a
 *             player above max HP would owe 2^32 - n and so can never pay: kept negative here, which no purse affords);
 *   curing  — 15 silver while the poison word (player+0xbe) is 0, 25 silver while it is not.
 * `_CHECK_CURRENCY` first; on success `line ` + the `_DEDUCT_CURRENCY` coins-taken print (flag 1, the same
 * coin-by-coin payment with change as training and tolls) + the tail; on failure the red refusal.
 * Poisoned cure: poison word cleared, then every active spell slot holding a spell with ability 19 is zeroed and
 * run through `_PERFORM_SPELL_TERMINATION_PLAYER(.., 1)` after the paid line is out.
 */
function buyHealerService(ctx: import("./dispatch.js").CommandContext, service: HealerService): void {
  const p = ctx.player;
  const poisoned = (p.poison ?? 0) !== 0;
  const price = service === "healing" ? s16((p.maxHp - p.hp) * 2) : (poisoned ? 25 : 15) * 10;

  const taken = deductCopperTaken(p, price);
  if (taken === null) {
    ctx.send(`${HEALER_REFUSED}${dllLine(service === "healing" ? "1118:13e1" : "1118:1452")}`);
    return;
  }
  p.dirty = true;
  const paid = `${HEALER_PAID}${dll("1118:1387")}${formatCoinsTaken(taken)}`; // + _DEDUCT_CURRENCY print

  if (service === "healing") {
    p.hp = p.maxHp;
    ctx.send(`${paid}${dllLine("1118:1395")}`);
    return;
  }
  if (!poisoned) {
    ctx.send(`${paid}${dllLine("1118:142b")}`);
    return;
  }
  ctx.send(`${paid}${dllLine("1118:1483")}`);
  p.poison = 0;
  for (let i = 0; i < Math.min(10, p.activeSpells.length); i++) {
    const slot = p.activeSpells[i];
    if (slot == null) continue;
    const spell = ctx.gameData.spells.get(slot.spellId);
    if (!spell) {
      p.activeSpells[i] = null; // the DLL zeroes a slot whose spell record is gone, without a termination
      continue;
    }
    if (!spell.abilities.some((a) => a.id === 19)) continue;
    p.activeSpells[i] = null;
    // A 151 recast that passes its GENRDN draw would run `_CAST_NO_TARGET` here: SYS-status-effects/termination-recast.
    const t = terminatePlayerSpell(ctx.gameData, p, slot, { recast: true, rng: ctx.rng ?? defaultRng });
    if (t.wearOff) {
      ctx.send(t.wearOff);
      ctx.sendPrompt?.(); // the termination prints its wear-off text and then the prompt (timedEffects.ts)
    }
  }
}
