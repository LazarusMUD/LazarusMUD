import type { Player } from "../types/player.js";
import { sysopOptions } from "../data/sysopOptions.js";
import { ljnsame } from "./items.js";
import { dll } from "../originals/text.js";
import { s16, u16 } from "../util/int16.js";

// The currency name tables, `currnames` (plural) and `currname1` (singular), CUR_COPPER 0.. CUR_RUNIC 4.
// The fifth entry of both is one buffer the module's reload overwrites with the sysop's USRCURNM option (
// default "runic coins"), so one runic coin reads "1 runic coins" (live 2026-10-19 bank conversion rates, "== 1 runic coins").
// The engine reads the option at each use, so a console change applies at once.
// Read at use (the text installs at boot): currname1, currnames.
const FIXED_SINGULAR_IDS = ["1138:ce8", "1138:cf8", "1138:d05", "1138:d10"] as const;
const FIXED_PLURAL_IDS = ["1138:c8d", "1138:c9e", "1138:cac", "1138:cb8"] as const;
/** The ids as written here (the text census reads them from this source); game-model COIN_TEXT_IDS is the editor's copy, held equal by a test. */
export const COIN_IDS = { one: FIXED_SINGULAR_IDS, many: FIXED_PLURAL_IDS } as const;
/** `usrcurnm`: the sysop's name for the fifth currency (WCCMMUD.MSG USRCURNM), printed as is by inventory, wealth, give and the room's coins. */
export function runicName(): string {
  return sysopOptions.USRCURNM;
}
/** `currnames[currency]` (CUR_COPPER 0 .. CUR_RUNIC 4): the plural name, whatever the amount (a gang shop's LIST). */
export function currencyPluralName(currency: number): string {
  return currency === 4 ? runicName() : (FIXED_PLURAL_IDS[currency] ? dll(FIXED_PLURAL_IDS[currency]) : "");
}
/** `currname1[currency]`: the singular name (the fifth is the same USRCURNM text). */
export function currencySingularName(currency: number): string {
  return currency === 4 ? runicName() : (FIXED_SINGULAR_IDS[currency] ? dll(FIXED_SINGULAR_IDS[currency]) : "");
}
/** DLL `_PROPER_CURRENCY_NAME(n, idx)`: singular for exactly 1. */
export function properCurrencyName(n: number, idx: number): string {
  return n === 1 ? currencySingularName(idx) : currencyPluralName(idx);
}
/**
 * `match_string(word, currnames, 0)`: the first currency whose plural name `text` word-prefix-matches
 * (`ljnsame`), else -1. Every coin verb looks the word up here: get, drop, hide, give, share, look (
 * 4378). Live: `get coins` -> runic, `get crowns` -> gold, `get co` -> copper (first wins)
 * `get 5 copper extra` -> no match (fixtures/invrefuse-get.json). A sysop name that shares a word with an earlier currency
 * ("gold bars") loses that word to it.
 */
export function matchCurrencyName(text: string): number {
  for (let i = 0; i <= 4; i++) if (ljnsame(text, currencyPluralName(i))) return i;
  return -1;
}

// Copper value of one coin of each denomination (copper, silver, gold, platinum, runic).
// DLL `_CONVERT_CURRENCY` cascades runic->platinum->gold->silver->copper through the
// data-segment ratio words /48/4a/4c, which the driven module reads back as
// 100 / 100 / 10 / 10 (truth table convert-currency.csv) — so 1 platinum = 10,000 copper and
// 1 runic = 1,000,000 copper (economy.md "Copper equivalents"). The engine previously used
// 1,000 / 10,000 for platinum / runic (10x / 100x too cheap).
export const MULTIPLIERS = [1, 10, 100, 10_000, 1_000_000] as const;

// ---- DLL 32-bit arithmetic helpers (Borland LXMUL@ = MAJORBBS.659, LUDIV@ = MAJORBBS.656) ----
/** Low 32 bits of an unsigned 32x32 product (LXMUL@ keeps DX:AX only). */
function lxmul(a: number, b: number): number {
  return Math.imul(a | 0, b | 0) >>> 0;
}
/** Unsigned 32-bit divide (LUDIV@). */
function ludiv(a: number, b: number): number {
  return Math.floor((a >>> 0) / (b >>> 0)) >>> 0;
}

/**
 * DLL `_CONVERT_CURRENCY(runic, platinum, gold, silver, copper)` -> total copper (unsigned 32).
 * Each step: t = lo32(higher * ratio); if t < higher then t = higher; lower += t unless that
 * add carries out of 32 bits (then the lower tier is left unchanged). Byte-for-byte per the
 * disassembly at; diffed against the driven truth table in currencyPrice.truthTable.test.ts.
 */
export function convertCurrency(runic: number, platinum: number, gold: number, silver: number, copper: number): number {
  const tiers = [runic >>> 0, platinum >>> 0, gold >>> 0, silver >>> 0, copper >>> 0];
  const ratios = [100, 100, 10, 10]; // 48/4a/4c (runic->plat, plat->gold, gold->silver, silver->copper)
  for (let i = 0; i < 4; i++) {
    let t = lxmul(tiers[i], ratios[i]);
    if (t < tiers[i]) t = tiers[i];
    const sum = (tiers[i + 1] + t) >>> 0;
    if (sum >= tiers[i + 1]) tiers[i + 1] = sum;
  }
  return tiers[4];
}

/** Item base value in copper: DLL feeds the word cost (item+0x322, zero-extended) into the
 *  `_CONVERT_CURRENCY` slot selected by the coin type (item+0x421, 0=copper..4=runic). */
export function costInCopper(cost: number, costType: number): number {
  if (costType < 0 || costType >= MULTIPLIERS.length) return cost;
  const slots = [0, 0, 0, 0, 0];
  slots[4 - costType] = u16(cost);
  return convertCurrency(slots[0], slots[1], slots[2], slots[3], slots[4]);
}

/**
 * Shop BUY price in copper — DLL `_BUY_ITEM`, instructions..94b3
 *   over  = base > 100000              (hi>1 || hi==1 && lo>0x86a0)
 *   if over: base = base / 100
 *   a     = lo32(base * (markup + 100)) / 100          (markup = shop+0xd1, unsigned word)
 *   p     = lo32(a * lo32(110 - CHR/5)) / 100           (CHR = player+0xac, unsigned word)
 *   if over: p = lo32(p * 100)
 * All unsigned 32-bit with LXMUL@ wrap. The >100k divide-by-100 means an item worth more than
 * 100,000 copper is priced in whole 100-copper steps (the low two digits are truncated, not rounded).
 */
export function shopBuyPriceVanilla(baseCopper: number, markup: number, chr: number): number {
  let base = baseCopper >>> 0;
  const over = base > 100_000;
  if (over) base = ludiv(base, 100);
  const a = ludiv(lxmul(base, (u16(markup) + 100) >>> 0), 100);
  const charm = (110 - ludiv(u16(chr), 5)) >>> 0;
  let p = ludiv(lxmul(a, charm), 100);
  if (over) p = lxmul(p, 100);
  return p;
}

/**
 * Shop SELL (appraise) value in copper — DLL `_SELL_ITEM`,..9a93
 *   p = lo32(base * (CHR/2 + 25)) / 100     (unsigned 32; NO >100k divide on this path)
 */
export function shopSellPriceVanilla(baseCopper: number, chr: number): number {
  const charmMod = ((u16(chr) >>> 1) + 25) >>> 0;
  return ludiv(lxmul(baseCopper >>> 0, charmMod), 100);
}

/** Largest value a DLL currency word (uint32) can hold. */
export const U32_MAX = 0xffffffff;

/**
 * Engine BUY price — {@link shopBuyPriceVanilla} with the two LXMUL@ product wraps removed
 * (BF-003, vanilla-bug-fixes.md): products are exact, so a price never wraps down to a bargain.
 * Everything else is the vanilla formula, incl. the >100k divide and the unsigned CHR term.
 * The result can exceed {@link U32_MAX}; the buy path refuses such a price as unaffordable.
 */
export function shopBuyPrice(baseCopper: number, markup: number, chr: number): number {
  let base = BigInt(baseCopper >>> 0);
  const over = base > 100_000n;
  if (over) base /= 100n;
  const a = (base * BigInt(u16(markup) + 100)) / 100n;
  const charm = BigInt((110 - ludiv(u16(chr), 5)) >>> 0);
  let p = (a * charm) / 100n;
  if (over) p *= 100n;
  return Number(p);
}

/**
 * Engine SELL/appraise value — {@link shopSellPriceVanilla} with the LXMUL@ product wrap removed
 * (BF-003): exact product, capped at {@link U32_MAX} so it still fits the currency word it is paid into.
 */
export function shopSellPrice(baseCopper: number, chr: number): number {
  const charmMod = BigInt((u16(chr) >>> 1) + 25);
  return Math.min(Number((BigInt(baseCopper >>> 0) * charmMod) / 100n), U32_MAX);
}

/**
 * The value of the coins carried, in copper: the ONE total a price is tested against and taken from (BF-003). The original
 * uses one total for both too (check_currency / deduct_currency), but a 32-bit one that wraps: 4,295
 * runic count as 429,500,000 copper. Ours is exact; below 2^32 the two are equal ({@link convertCurrency}).
 */
export function totalCopperOnHand(player: Wallet): number {
  return (
    player.copper +
    player.silver * MULTIPLIERS[1] +
    player.gold * MULTIPLIERS[2] +
    player.platinum * MULTIPLIERS[3] +
    player.runic * MULTIPLIERS[4]
  );
}

type Wallet = Pick<Player, "copper" | "silver" | "gold" | "platinum" | "runic">;

/**
 * check_currency: can these coins pay this price? {@link deductCopperTaken} asks the same function, so a
 * price that passes here is always taken. A price no uint32 currency word can hold (negative, or past 2^32-1) is never
 * affordable: the original reads a negative as about 2^32 copper.
 */
export function canAfford(player: Wallet, price: number): boolean {
  return price >= 0 && price <= U32_MAX && totalCopperOnHand(player) >= price;
}

/**
 * DLL `_CLEANUP_CURRENCY(usrnum)` — the wallet normalizer run after a SELL
 * (`_SELL_ITEM`) and the bank verbs (`_DEPOSIT_GOLD`/`_WITHDRAW_GOLD`/`_BORROW_GOLD`/`_REPAY_GOLD`);
 * nothing else calls it (function-xref), so ground-coin pickup, buying, training and tolls
 * leave the wallet un-normalized. Seven carry loops over the uint32 denomination words, in
 * this exact order, EACH capped at 5000 iterations (`cmp cx,0x1388`):
 *   copper -> runic (1,000,000)   copper -> platinum (10,000)   copper -> gold (100)
 *   copper -> silver (10)         silver -> gold (10)           gold -> platinum (100)
 *   platinum -> runic (100)
 * The cap is observable: 100,000 silver moves only 5,000 gold's worth (silver 50,000 left over),
 * and a destination word wraps at 2^32 (`add/adc`). Ghidra drops the platinum->runic loop as
 * "unreachable"; the disassembly and the driven table both show it runs.
 * Diffed byte-exact against currency-cleanup.csv (currencyCleanup.truthTable.test.ts).
 */
export function cleanupCurrency(w: Wallet): void {
  const CAP = 5000;
  const carry = (src: number, dst: number, unit: number): [number, number] => {
    const n = Math.min(Math.floor(src / unit), CAP);
    return [src - n * unit, (dst + n) >>> 0];
  };
  let r = w.runic >>> 0, p = w.platinum >>> 0, g = w.gold >>> 0, s = w.silver >>> 0, c = w.copper;
  [c, r] = carry(c, r, MULTIPLIERS[4]);
  [c, p] = carry(c, p, MULTIPLIERS[3]);
  [c, g] = carry(c, g, MULTIPLIERS[2]);
  [c, s] = carry(c, s, MULTIPLIERS[1]);
  [s, g] = carry(s, g, 10);
  [g, p] = carry(g, p, 100);
  [p, r] = carry(p, r, 100);
  w.runic = r; w.platinum = p; w.gold = g; w.silver = s; w.copper = c;
}

/**
 * DLL `_DEDUCT_CURRENCY(usrnum, <price as runic,plat,gold,silver,copper longs>, tell)`
 * for a copper-denominated price. Refuses (returns false, wallet untouched)
 * unless `_CHECK_CURRENCY` ({@link canAfford}). Otherwise it PAYS COIN BY
 * COIN AND MAKES CHANGE — it does NOT rebalance the wallet:
 *   repeat {
 *     pay runics while amt >= 1,000,000; platinum while amt >= 10,000; gold while amt >= 100;
 *     silver while amt >= 10; copper while amt > 0 (each only while that coin is held);
 *     if amt still owed: break ONE coin of the lowest held denomination above copper
 *       (silver -> 10 copper, else gold -> 10 silver, else platinum -> 100 gold,
 *        else runic -> 100 platinum; none held -> amt = 0)
 *   } until amt == 0
 * e.g. 150 silver paying 1 copper leaves 149 silver + 9 copper (the old engine rebalanced
 * to 14 gold 9 silver 9 copper). Callers that normalize afterwards (bank deposit/repay)
 * call {@link cleanupCurrency} themselves, as the DLL does.
 * Diffed byte-exact against currency-deduct.csv (currencyCleanup.truthTable.test.ts).
 */
export function deductCopper(player: Wallet, amount: number): boolean {
  return deductCopperTaken(player, amount) !== null;
}

/**
 * {@link deductCopper}, returning the coins the take loops removed per denomination
 * (copper..runic), or null when unaffordable. `_DEDUCT_CURRENCY` counts only coins taken
 * directly (locals 0x1a/0x1e/0x22/0x26/0x2a); coins broken into change are not counted.
 */
export function deductCopperTaken(player: Wallet, amount: number): number[] | null {
  if (!canAfford(player, amount)) return null;
  const coins = [player.copper >>> 0, player.silver >>> 0, player.gold >>> 0, player.platinum >>> 0, player.runic >>> 0];
  const taken = [0, 0, 0, 0, 0];
  let amt = amount;
  while (amt !== 0) {
    for (let d = 4; d >= 0; d--) {
      const n = Math.min(Math.floor(amt / MULTIPLIERS[d]), coins[d]);
      amt -= n * MULTIPLIERS[d];
      coins[d] -= n;
      taken[d] += n;
    }
    if (amt === 0) break;
    const d = [1, 2, 3, 4].find((i) => coins[i] > 0);
    if (d === undefined) {
      amt = 0;
    } else {
      coins[d] -= 1;
      coins[d - 1] += MULTIPLIERS[d] / MULTIPLIERS[d - 1];
    }
  }
  [player.copper, player.silver, player.gold, player.platinum, player.runic] = coins;
  return taken;
}

/**
 * The `_DEDUCT_CURRENCY` print (flag set): for each denomination taken
 * runic first, ` %s %s` (count, `_PROPER_CURRENCY_NAME`), `,`-joined; ` nothing` when none.
 * Returned with its leading space. The runic name comes from rather than the
 * name table and has NO singular: a toll that took one runic prints `1 runic coins` (driven,
 * exit-refusals.csv, SYS-doors/exit-refusals: `line 1 runic coins line `).
 */
export function formatCoinsTaken(taken: number[]): string {
  const parts: string[] = [];
  for (let d = 4; d >= 0; d--) {
    if (taken[d] > 0) parts.push(` ${taken[d]} ${properCurrencyName(taken[d], d)}`);
  }
  return parts.length > 0 ? parts.join(",") : dll("1118:21cd");
}

/**
 * Coins received as a copper amount — the DLL's `SELL` / `WITHDRAW` / `BORROW` idiom:
 * `player.copper += amount` (uint32 add/adc) then `_CLEANUP_CURRENCY`. Not for picking up
 * ground coins: `_CMD_GET` adds to the picked denomination's own word with no cleanup.
 */
export function addCopper(player: Wallet, amount: number): void {
  player.copper += amount; // exact, not uint32: the sum may pass 2^32 here, and the cleanup below carries the excess up (BF-024)
  cleanupCurrency(player);
}

export function charmModifier(chr: number): number {
  return 1 - ((Math.floor(chr / 5) - 10) / 100);
}

export function formatCurrency(copperAmount: number): string {
  const parts: string[] = [];
  let remaining = copperAmount;

  for (let i = 4; i >= 0; i--) {
    const value = Math.floor(remaining / MULTIPLIERS[i]);
    if (value > 0) {
      const name = properCurrencyName(value, i);
      parts.push(`${value} ${name}`);
      remaining %= MULTIPLIERS[i];
    }
  }

  return parts.length > 0 ? parts.join(", ") : `0 ${dll("1138:c8d")}`;
}

// DLL shop listing price (`display_shop_items`): `(int)(cost*(markup+100)/100)` in the item's own currency, printed `%5d`
// (a 16-bit int, so it wraps above 32767), then `currnames[currency]`, always the plural (driven shop-list-shipped.json: line).
// Returns the price number and the name for the listing's `%5d %-8s` tail (shop.ts shopListRow), or null for the `Free` row (cost 0).
export function listPriceParts(cost: number, costType: number, shopMarkup: number): { price: number; currency: string } | null {
  if (cost === 0) return null;
  const displayPrice = s16(Math.floor((cost * (shopMarkup + 100)) / 100));
  return { price: displayPrice, currency: currencyPluralName(costType) };
}
