import type { CommandContext, CommandHandler } from "./dispatch.js";
import type { ShopTemplate } from "../types/templates.js";
import { C, dropResidue } from "./colors.js";
import { ambiguityLines, findItemInInventory, FIND_ANY, hasSlotFor, isInWornSlots, dllInventorySlots, placeItem, removeItemById } from "./items.js";
import { carriedItemWeight, coinWeight } from "../player/encumbrance.js";
import { currencyPluralName } from "./currency.js";
import { shopItemFromName } from "./shop.js";
import { atoi16, sameTo } from "./topten.js";
import { atol } from "../shared/scriptText.js";
import { givenName } from "../player/names.js";
import { admitItem, releaseItem } from "../world/itemLimits.js";
import { addFloorItem } from "../world/roomContents.js";
import { GANG_MAX_QTY, type GangShopState } from "../world/gangShops.js";
import { userKey } from "../world/retainedExp.js";
import { dllLine, type DllId } from "../originals/text.js";
import { ABL_CURSED, ABL_GANGSHOPITEM, ABL_LOYAL, ABL_MAJORCURSE } from "@lazarus/game-model";
import { u16 } from "../util/int16.js";

/**
 * STOCK / UNSTOCK / MARKUP in a gang house shop (SYS-gangs/controller-key-stock): cmd_stock, cmd_unstock (:1882) and
 * cmd_markup (:2108), driven as REAL DLL bytes (gangShopManage.drivenTrace.test.ts, 30 + 11 + 10 rows; the full-pack / weight / limit / ring / ambiguity / worn-copy residuals in gangShopResiduals.drivenTrace.test.ts, 11 + 17). The shop's live record is
 * world/gangShops.ts. The gate, in the DLL's order: rest and meditation end, a bare verb is its syntax line, outside a shop room the
 * line, in a shop that is not type 11 the not-a-gang-shop line, and without this gang house's
 * controller item (ability 184 = the room's house number) in a carry slot the no-item line: the key ring is not scanned, so the
 * house's red key never counts (driven gang_shop_*, gangShopStock.drivenTrace.test.ts); the house's deed is the controller.
 */

const NORMAL = "\x1b[0;37;40m"; // ANSI_NORMAL
const GANGMAXPRICE = 9999;
const MAXMARKUP = 1000;
/**
 * The currency a STOCK line's last word names: each `currnames[i]` cut to its first word (`strtok`) and
 * compared whole, case-blind (`sameas`); the loop does not stop, so the LAST match wins (a USRCURNM of "gold bars" takes "gold").
 * -1 when none.
 */
export function stockCurrencyWord(word: string): number {
  let currency = -1;
  for (let i = 0; i <= 4; i++) if ((currencyPluralName(i).split(" ")[0] ?? "").toLowerCase() === word) currency = i;
  return currency;
}

interface Gate {
  shop: ShopTemplate;
  state: GangShopState;
}

function gangShopGate(ctx: CommandContext, notHereId: DllId, noItem: string): Gate | null {
  const p = ctx.player;
  const room = ctx.world.getRoom(p.room);
  if (!room || room.template.roomType !== 1) {
    ctx.send(`${C.bRed}${dllLine(notHereId)}`); // per verb
    return null;
  }
  const shop = ctx.gameData.shops.get(room.template.shopNum);
  if (shop?.shopType !== 11) {
    ctx.send(`${NORMAL}${dllLine("11b8:6d5")}`);
    return null;
  }
  const house = room.template.gangHouse ?? 0;
  const hasKey = p.inventory.some((it) => {
    const t = it ? ctx.gameData.items.get(it.templateId) : undefined;
    return t?.abilities.some((a) => a.id === ABL_GANGSHOPITEM && a.value === house) ?? false;
  });
  if (!hasKey) {
    ctx.send(`${NORMAL}${noItem}`);
    return null;
  }
  // handing goods over, taking them back or changing prices gives the player away (:1936, :2152)
  p.sneaking = false;
  p.hidden = false;
  return { shop, state: ctx.world.gangShops.get(shop) };
}

/** C `atol` kept to its low 16 bits as an `unsigned`/`int` (16-bit in the DLL): optional sign, leading digits, 0 when none. */
function atol16(s: string): number {
  return u16(atol(s));
}

export const stockCommand: CommandHandler = {
  name: "stock",
  priority: 10,
  execute(ctx) {
    ctx.player.resting = false; // cmd_stock clears rest and meditation before the MARGC test
    ctx.player.meditating = false;
    const rest = ctx.args.trim();
    if (rest === "") return void ctx.send(`${C.bRed}${dllLine("11b8:84e")}`); // _CMD_STOCK MARGC < 2
    const gate = gangShopGate(ctx, "11b8:819", dllLine("11b8:7e3"));
    if (!gate) return;
    const { shop, state } = gate;
    const p = ctx.player;

    // which carried item does the player mean? (margv[1] after rstrin = the rest of the line; find_item_in_inventory cuts words off
    // the end until something matches). terminate_multiple_matches(1) throws a which-one list away: the first candidate stands.
    const found = findItemInInventory(p, rest, FIND_ANY, ctx.gameData);
    dropResidue(ctx);
    const itm = found.match?.template;
    if (!itm) return; // nothing is sent (driven stock-unknown)

    const refuse = (text: string): void => void ctx.send(`${C.bRed}${text}`); // ANSI_CLRLINE ANSI_LTREDBLK
    // limited items stay in the players' hands (item +0x... "limit"; gameLimit != 0)
    if (itm.gameLimit !== 0) return refuse(dllLine("11b8:6f5"));
    // a worn cursed item is stockable only with a second copy carried
    const copies = dllInventorySlots(p).filter((it) => it?.templateId === itm.id).length;
    if (itm.abilities.some((a) => a.id === ABL_CURSED || a.id === ABL_MAJORCURSE) && isInWornSlots(p, itm.id) && copies < 2) {
      return refuse(dllLine("11b8:717"));
    }
    if (itm.abilities.some((a) => a.id === ABL_LOYAL) || itm.notDroppable) return refuse(dllLine("11b8:717"));

    // first choice a slot already selling this item below GANGMAXQTY, else the first empty one
    let slot = state.slots.findIndex((s) => s.itemId === itm.id && s.quantity < GANG_MAX_QTY);
    if (slot !== -1) state.slots[slot]!.quantity++;
    else {
      slot = state.slots.findIndex((s) => s.itemId === 0);
      if (slot !== -1) Object.assign(state.slots[slot]!, { itemId: itm.id, quantity: 1 });
    }
    if (slot === -1) {
      ctx.send(`${NORMAL}${dllLine("11b8:7b3")}`);
      return;
    }

    // The asking price. A last word that is a currency name (whole, case-blind) names the currency and the price
    // is the word before it; otherwise the last word is the price. A 0 price counts only when the LAST word is "free" or "0" (driven:
    // `0 silver` is unpriced, `stock longsword 0` and `... free` are priced 0). The word before a lone argument is the verb itself. The value is a 16-bit `unsigned` (driven 65541 -> 5, 70000 -> 4464); past GANGMAXPRICE it clamps.
    const words = ["stock", ...rest.split(/\s+/)];
    const last = words[words.length - 1]!.toLowerCase();
    const named = stockCurrencyWord(last);
    const priceWord = words[words.length - (named === -1 ? 1 : 2)]!;
    const price = Math.min(atol16(priceWord), GANGMAXPRICE);
    const priced = price !== 0 || last === "free" || last === "0";
    const target = state.slots[slot]!;
    target.restockRate = priced ? price : u16(itm.cost); // unpriced: the item's own cost
    target.restockAmount = named !== -1 ? named : itm.costType; // and currency
    state.owner = userKey(p); // the shop now belongs to the stocker (strcpy of the user-id into shop +0x127; the character slot here)
    ctx.world.gangShops.save(shop);

    ctx.send(`${NORMAL}${dllLine("11b8:765", itm.name)}`);
    removeItemById(p, itm.id, ctx.gameData);
    p.dirty = true;
    ctx.sendToRoom(dllLine("11b8:78a", givenName(p), itm.name), true);
  },
};

export const unstockCommand: CommandHandler = {
  name: "unstock",
  priority: 10,
  execute(ctx) {
    ctx.player.resting = false; // before the MARGC test, as cmd_stock
    ctx.player.meditating = false;
    const rest = ctx.args.trim();
    if (rest === "") return void ctx.send(`${C.bRed}${dllLine("11b8:a62")}`);
    const gate = gangShopGate(ctx, "11b8:a2b", dllLine("11b8:9f3"));
    if (!gate) return;
    const { shop, state } = gate;
    const p = ctx.player;

    if (sameTo(rest, "all")) {
      // every copy of every slot to the floor, one at a time (add_item_to_room(room, map, item, hidden 0, charges 1)); a copy the
      // floor cannot take is lost (sic, the -1 result is ignored); the slot's item and price clear, its currency stays
      const room = ctx.world.getRoom(p.room);
      let emptied = false;
      for (const s of state.slots) {
        const id = s.itemId;
        while (s.quantity > 0) {
          s.quantity--;
          if (id !== 0 && room && admitItem(ctx.world, ctx.gameData, id) && !addFloorItem(room, { templateId: id, charges: 1 })) {
            releaseItem(ctx.world, ctx.gameData, id); // add_item_to_room takes the logical copy back when no slot is free
          }
          emptied = true;
        }
        s.itemId = 0;
        s.restockRate = 0;
      }
      ctx.world.gangShops.save(shop);
      if (!emptied) return void ctx.send(dllLine("11b8:90e"));
      ctx.send(dllLine("11b8:87b"));
      ctx.sendToRoom(dllLine("11b8:8c1", givenName(p)), true);
      return;
    }

    // UNSTOCK {item}: get_shop_item_from_name over the record's slots; a which-one list is sent, then the not-in-stock line
    const lookup = shopItemFromName(ctx, { ...shop, items: state.slots }, rest);
    let removed = false;
    if (lookup.found) {
      const itm = lookup.found.template;
      // the slot with the fewest copies left (the last of equals)
      let slot = -1;
      let low = GANG_MAX_QTY;
      state.slots.forEach((s, i) => {
        if (s.itemId === itm.id && s.quantity > 0 && s.quantity <= low) [slot, low] = [i, s.quantity];
      });
      if (slot !== -1) {
        // add_item_to_inventory: game limit, then weight, then a free slot; each refusal leaves its own line in the buffer
        let refusal: string | null = null;
        if (!admitItem(ctx.world, ctx.gameData, itm.id)) refusal = dllLine("1118:12d1");
        else if (itm.weight + carriedItemWeight(p, ctx.gameData) + coinWeight(p) > p.maxEncumbrance || !hasSlotFor(p, itm)) {
          releaseItem(ctx.world, ctx.gameData, itm.id);
          refusal = dllLine("1118:1304");
        }
        // the refusal stays in the output buffer and goes out in one flush with the not-in-stock line (driven unstock-heavy)
        if (refusal) return void ctx.send(`${refusal}\n${NORMAL}${dllLine("11b8:9cd")}`);
        else {
          placeItem(p, { templateId: itm.id, charges: itm.uses }, itm);
          p.dirty = true;
          removed = true;
          ctx.sendToRoom(dllLine("11b8:95a", givenName(p), itm.name), true); // the room first
          ctx.send(`${NORMAL}${dllLine("11b8:988", itm.name)}`);
          const s = state.slots[slot]!;
          if (--s.quantity === 0) Object.assign(s, { itemId: 0, restockRate: 0 }); // the emptied slot is freed, its currency kept
          ctx.world.gangShops.save(shop);
        }
      }
    } else if (lookup.options.length) ctx.send(ambiguityLines(lookup.options).join("\n"));
    if (!removed) ctx.send(`${NORMAL}${dllLine("11b8:9cd")}`);
  },
};

export const markupCommand: CommandHandler = {
  name: "markup",
  priority: 10,
  execute(ctx) {
    ctx.player.resting = false; // before the MARGC test, as cmd_stock
    ctx.player.meditating = false;
    const rest = ctx.args.trim();
    if (rest === "") return void ctx.send(`${C.bRed}${dllLine("11b8:b28")}`);
    const gate = gangShopGate(ctx, "11b8:af2", dllLine("11b8:aa9"));
    if (!gate) return;
    // atol of the first word as a 16-bit int, kept within 0..MAXMARKUP (driven: 65537 is 1, -5 and "abc" are 0)
    const n = atoi16(rest.split(/\s+/)[0]!);
    gate.state.markup = n < 0 ? 0 : n >= MAXMARKUP ? MAXMARKUP : n;
    ctx.world.gangShops.save(gate.shop);
    ctx.send(`${NORMAL}${dllLine("11b8:a7a", gate.state.markup)}`);
  },
};
