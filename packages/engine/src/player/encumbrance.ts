/**
 * The carried weight and the encumbrance percent (`_UPDATE_WEIGHT_CARRIED`, `_GET_COIN_WEIGHT`, `get_encumbrance_percent`).
 * A leaf, so every verb that refreshes encumbrance need not import commands/move.ts
 * (SYS-platform-beta/engine-runtime-import-cycles).
 */
import type { Player } from "../types/player.js";
import type { GameData } from "../types/templates.js";
import { RING_HIT } from "../commands/items.js";
import { encumbrancePercent } from "./formulas.js";

/**
 * F-082: coins weigh `floor(count / 3)` PER DENOMINATION — the engine had the division
 * inverted (`count * 3`), over-charging a purse by 9x and inflating encumbrance, which
 * feeds dodge (F-081), swing energy, accuracy, move delay and the carry gates.
 *
 * DLL `_GET_COIN_WEIGHT` is a chain of `_LUDIV_(…, 3, 0, …)` —
 * an unsigned DIVIDE by 3 — applied to each of the five currency fields (0x603/0x607/
 * 0x60b/0x60f/0x613) and summed. ORACLE (`_coinweight.probe.ts`, 2026-07-24, gold dropped
 * in steps with the `line <weight>/<max>` line read after each; item weight held
 * constant at a 750 tunic): 3000g -> 1000, 1500g -> 500, 700g -> 233, 100g -> 33, 10g -> 3,
 * 4g -> 1, 2g -> 0, with 2 silver present throughout contributing 0. All seven match
 * `floor(gold/3)` exactly. The 4-gold + 2-silver sample is the one that separates
 * per-denomination flooring (1) from flooring the pooled count (2): the oracle reads 1.
 */
export function coinWeight(player: Player): number {
  // uint32 words, uint32 sum (the LUDIV chain adds DX:AX with carry and wraps at 2^32).
  // Driver-confirmed over 32,768 wallets incl. 0..2 per denomination, 3-multiples and
  // 0xFFFFFFFF: currency-coin-weight.csv (encumbranceWeight.truthTable.test.ts).
  return (
    Math.floor((player.copper >>> 0) / 3) +
    Math.floor((player.silver >>> 0) / 3) +
    Math.floor((player.gold >>> 0) / 3) +
    Math.floor((player.platinum >>> 0) / 3) +
    Math.floor((player.runic >>> 0) / 3)
  ) >>> 0;
}

// DLL _UPDATE_WEIGHT_CARRIED + _GET_ENCUMBRANCE_PERCENT:
// sum item weights from inventory + equipment + weapon + coins,
// store percentage at player.encumbrance
/** A command path that returns before its verb's closing `get_encumbrance_percent` refresh (cmd_get / cmd_drop). */
export const NO_REFRESH = Symbol("no-refresh");

// The only writer of encumpct (+0x6f5) is `get_encumbrance_percent`; its callers are the refresh points
// (SYS-currency-encumbrance-floor/encumpct-cached-readers). Every other reader sees the last refresh's value.
export function updateEncumbrance(player: Player, gameData: GameData): void {
  const coins = coinWeight(player);
  const maxW = player.maxEncumbrance || 1;
  player.encumbrance = encumbrancePercent(carriedItemWeight(player, gameData), coins, maxW);
}

/** Item weight carried (inventory + worn + weapon) — the DLL's player+0xb4, excluding coins. */
export function carriedItemWeight(player: Player, gameData: GameData): number {
  let itemWeight = 0;
  for (const item of player.inventory) {
    if (!item) continue;
    const t = gameData.items.get(item.templateId);
    if (t) itemWeight += t.weight;
  }
  for (const item of player.equipment) {
    if (!item || item.slot === RING_HIT) continue; // a worn key-ring item weighs in on the ring (fixtures/key-ring-wear.json)
    const t = gameData.items.get(item.templateId);
    if (t) itemWeight += t.weight;
  }
  if (player.weapon) {
    const t = gameData.items.get(player.weapon.templateId);
    if (t) itemWeight += t.weight;
  }
  // the key ring weighs in like any item (`_UPDATE_WEIGHT_CARRIED`, SYS-inventory/key-ring)
  for (const item of player.keyRing ?? []) {
    if (!item) continue;
    const t = gameData.items.get(item.templateId);
    if (t) itemWeight += t.weight;
  }
  return itemWeight;
}
