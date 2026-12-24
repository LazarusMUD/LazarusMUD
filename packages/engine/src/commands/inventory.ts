import type { CommandHandler } from "./dispatch.js";
import type { GameData } from "../types/templates.js";
import type { Player } from "../types/player.js";
import { properCurrencyName, runicName, totalCopperOnHand } from "./currency.js";
import { carriedItemWeight, coinWeight, updateEncumbrance } from "../player/encumbrance.js";
import { dllInventoryRefs, keyEntries, keysLine } from "./items.js";
import { encumbrancePercent } from "../player/formulas.js";
import { C } from "./colors.js";
import { dll, dllLine } from "../originals/text.js";
import { s16, u16 } from "../util/int16.js";

// Worn-slot labels — ALL oracle-confirmed via an equipped-Warrior capture (the
// inventory-display audit). 13 matched; 3 were corrected: 12 "Off-Hand" (hyphen,
// was "Off Hand"), 15 "Ears" (was "Face"), 16 "Worn" (was "Ear").
// SYS-platform-beta/world-worn-slot-names: the words are `wornlocs`, read at use from the world's text so a
// world renames them on the editor's Names page. The compiler stores each string once, so slots 4/13 (Finger), 1/16 (Worn) and
// 14/17 (Wrist) share one line: renaming it renames both.
export const WORNLOC_IDS = [
  "1138:b3c", "1138:b44", "1138:b49", "1138:b4e", "1138:b54", "1138:b5b", "1138:b60", "1138:b65", "1138:b6a", "1138:b6f",
  "1138:b74", "1138:b7a", "1138:b80", "1138:b54", "1138:b89", "1138:b8f", "1138:b44", "1138:b89", "1138:b94", "1138:b99",
] as const;
/** The slots `i` and look tag with their word (an item worn on another slot shows no tag, as before). */
const TAGGED_SLOTS: ReadonlySet<number> = new Set([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
/** `wornlocs[slot]`: the world's word for a worn slot, or "" for a slot `i` tags with nothing. */
export function wornSlotWord(slot: number): string {
  return TAGGED_SLOTS.has(slot) ? dll(WORNLOC_IDS[slot]!) : "";
}

function weaponSlotLabel(weaponType: number): string {
  return (weaponType === 1 || weaponType === 3) ? "Two handed" : "Weapon Hand";
}

// Encumbrance tier thresholds (F-049) — from the DLL _DISPLAY_INVENTORY_ITEMS branch
// on _GET_ENCUMBRANCE_PERCENT: pct<0x11(17)→None, <0x22(34)→Light, <0x43(67)→Medium,
// else Heavy. (The engine previously used 19/40/70 — wrong; the move-delay code
// already used the correct >66 Heavy boundary.) Oracle-diffed at the boundaries:
// 18%→Light, 37%→Medium, 68%→Heavy (encumber-{light,medium,heavy}).
function encumbranceTier(pct: number): string {
  if (pct >= 67) return "Heavy";
  if (pct >= 34) return "Medium";
  if (pct >= 17) return "Light";
  return "None";
}

/**
 * The encumbrance descriptor's colour: 's tier argument, the DLL's own bytes — None
 * `ESC[37m`, Light 2de `ESC[32m`, Medium 30b `ESC[33m`, Heavy 2c8 `ESC[31m`, no background code: the line opens with
 * `ESC[0;32m`, so the background is the terminal's default (live healer.json step 15, F-048/F-049).
 */
function encumbranceColor(tier: string): string {
  switch (tier) {
    case "None": return C.whiteNb;
    case "Light": return C.greenNb;
    case "Medium": return C.yellowNb;
    default: return "\x1b[31m"; // "Heavy"
  }
}

/** One entry of `i`'s list: a worn/readied/wielded item carries the slot tag `i` prints in brackets; a carried one its count. */
export interface InventoryEntry {
  name: string;
  slot: string | null;
  count: number;
  /** A worn item's slot number (item wornOn, wornlocs[] index), so a reader maps by number, not by the world's word. */
  wornOn?: number;
}

/**
 * What `i` lists, as data (SYS-platform-beta/v15-pack-frame): the coins held and the items, in the DLL's order. `i` prints these
 * (buildItemList) and the Pack frame sends them, so the two cannot drift.
 */
export function inventoryEntries(player: Player, gameData: GameData): { coins: { count: number; name: string }[]; items: InventoryEntry[] } {
  const coins: { count: number; name: string }[] = [];
  const items: InventoryEntry[] = [];

  // `_DISPLAY_INVENTORY_ITEMS`: each denomination HELD, as held (no rebalancing), runic
  // copper: SPR "%lu" + PRF 3c3 "%s %s" with `_PROPER_CURRENCY_NAME(n, tier)`; runic takes the CNF name as it is
  // ("1 runic coins"). Live healer.json step 15: 13 line held -> line.
  for (const [n, tier] of [[player.runic, 4], [player.platinum, 3], [player.gold, 2], [player.silver, 1], [player.copper, 0]] as const) {
    if (n) coins.push({ count: n >>> 0, name: tier === 4 ? runicName() : properCurrencyName(n, tier) });
  }

  // DLL _DISPLAY_INVENTORY_ITEMS order (oracle-confirmed): currency, then WORN
  // armour (in wear order, with slot labels), then the WEAPON, then carried
  // items. The engine previously rendered the weapon BEFORE the armour — vanilla
  // shows it after (e.g. line).
  for (const item of player.equipment) {
    if (!item) continue;
    const t = gameData.items.get(item.templateId);
    if (!t) continue;
    const label = wornSlotWord(t.wornOn);
    items.push(label ? { name: t.name, slot: label, count: 1, wornOn: t.wornOn } : { name: t.name, slot: null, count: 1 });
  }

  // The readied (lit) light, after the worn armour and before the weapon, with its uses / 10, e.g. "torch (Readied/80)"
  // (display_inventory). It takes one copy off the carried tally; the DLL prints it only while the
  // tally still holds a copy, so a light whose id was taken off by a worn copy is not shown here.
  let readiedId: number | null = null;
  if (player.activeLightSlot !== null) {
    const ref = dllInventoryRefs(player)[player.activeLightSlot];
    const rt = ref?.kind === "inventory" ? gameData.items.get(ref.item.templateId) : undefined;
    if (ref && rt) {
      items.push({ name: rt.name, slot: `Readied/${Math.trunc(ref.item.charges / 10)}`, count: 1 });
      readiedId = ref.item.templateId;
    }
  }

  if (player.weapon) {
    const wt = gameData.items.get(player.weapon.templateId);
    if (wt) {
      items.push({ name: wt.name, slot: weaponSlotLabel(wt.weaponType), count: 1 });
    }
  }

  // DLL _DISPLAY_INVENTORY_ITEMS (38385): carried (unequipped) items are
  // deduped by template and shown with a count — "N name" (count + singular
  // name) when >1, else just the name. Oracle-confirmed: "2 scroll of detect
  // magic, <item 1340>" (F-015). Order is FORWARD first-occurrence
  // (the dedup table fills lowest-empty-slot first — unlike ground items, which
  // fill highest-first and render reversed).
  const order: number[] = [];
  const counts = new Map<number, number>();
  const names = new Map<number, string>();
  for (const item of player.inventory) {
    if (!item) continue;
    const t = gameData.items.get(item.templateId);
    if (!t) continue;
    if (counts.has(item.templateId)) {
      counts.set(item.templateId, counts.get(item.templateId)! + 1);
    } else {
      counts.set(item.templateId, 1);
      names.set(item.templateId, t.name);
      order.push(item.templateId);
    }
  }
  if (readiedId !== null) counts.set(readiedId, counts.get(readiedId)! - 1);
  for (const id of order) {
    const count = counts.get(id)!;
    if (count === 0) continue;
    items.push({ name: names.get(id)!, slot: null, count });
  }

  return { coins, items };
}

function buildItemList(player: Player, gameData: GameData): string[] {
  const { coins, items } = inventoryEntries(player, gameData);
  return [
    ...coins.map((c) => `${c.count} ${c.name}`),
    ...items.map((e) => (e.slot ? `${e.name} (${e.slot})` : e.count > 1 ? `${e.count} ${e.name}` : e.name)),
  ];
}

/** `i`'s weight line as data: carried over capacity as printed, the tier word and the percent. */
export interface InventoryBurden {
  carried: number;
  max: number;
  tier: string;
  percent: number;
}

/**
 * `i`'s weight line without `i`'s refresh of the stored percent (the frame must not change the player): the same sums, the
 * percent worked out as updateEncumbrance would store it.
 */
export function inventoryBurden(p: Player, gameData: GameData, percent = encumbrancePercent(carriedItemWeight(p, gameData), coinWeight(p), p.maxEncumbrance || 1)): InventoryBurden {
  // `(long)plr->wgt + (unsigned)get_coin_weight()` over `(int)get_max_weight()`: the 16-bit carried word plus the coin weight's
  // low word, over the capacity printed signed (display_inventory_items; driven: I-coins-big, 30000+ capacities)
  const carried = u16(carriedItemWeight(p, gameData)) + u16(coinWeight(p));
  const max = s16(p.maxEncumbrance);
  return { carried, max, tier: encumbranceTier(percent), percent };
}

/** Everything `i` / `eq` print, as the Pack frame sends it (SYS-platform-beta/v15-pack-frame). */
export function inventoryView(p: Player, gameData: GameData) {
  return { ...inventoryEntries(p, gameData), keys: keyEntries(p, gameData), wealth: totalCopperOnHand(p), burden: inventoryBurden(p, gameData) };
}

export const inventoryCommand: CommandHandler = {
  name: "inventory",
  // Oracle (F-017): vanilla recognises `i` (single-char jump), `inve`+ (unique
  // prefix), `inventory`, and `eq`/`equip` for the carry list — but NOT `inv`
  // (ambiguous: INVENTORY/INVITE/INVOKE → spoken as speech). The full
  // abbreviation model is tracked under F-018. `eq` resolves through the command table to EQUIP (0x5b), whose bare form
  // lists the inventory (cmd_equip; driven: strings/inventory.json W-eq*), so only `i` is kept here.
  priority: 10,
  execute(ctx) {
    // `handle_commands` CMD_INVENTORY: anything after the word returns 0, so the line is speech (driven: strings/inventory.json W-i-arg)
    if (ctx.args.trim().length > 0) return { fallthrough: true };
    const p = ctx.player;
    const lines: string[] = [];

    const parts = buildItemList(p, ctx.gameData);

    // Vanilla bases gameplay content in white-on-black; later lines inherit this
    // state (no reset) until a label/value switches the foreground.
    if (parts.length === 0) {
      lines.push(`${C.white}${dll("1160:1d59")}${dllLine("1160:1d96")}`);
    } else {
      lines.push(`${C.white}${dll("1160:1d59")}${parts.join(", ")}`);
    }

    lines.push(keysLine(p, ctx.gameData)); // `_DISPLAY_USERS_KEYS` (SYS-inventory/key-ring)

    const totalCopper = totalCopperOnHand(p);
    // '%sWealth: %s%s %s': the whole purse as one copper count (live 2026-10-02
    // 10 platinum → line), always the plural name `currnames[CUR_COPPER]` (
    // display_inventory_items; driven: 1 copper -> line).
    lines.push(dllLine("1160:1da0", C.greenReset, C.cyanNb, totalCopper, properCurrencyName(2, 0)));

    updateEncumbrance(p, ctx.gameData); // `pct=get_encumbrance_percent(-1,plr)` refreshes the stored percent
    const { carried: carriedWeight, max: maxShown, tier, percent: pct } = inventoryBurden(p, ctx.gameData, p.encumbrance);
    lines.push(dllLine("1160:1db3", C.greenReset, C.cyanNb, carriedWeight, maxShown, encumbranceColor(tier), tier, pct, C.reset)); // 37c

    ctx.send(lines.join("\n"));
  },
};
