import type { Player, ItemInstance } from "../types/player.js";
import type { GameData } from "../types/templates.js";
import { updateEncumbrance } from "./encumbrance.js";

const NO_CHARGES = -1;

/**
 * The use-count repair of `update_weight_carried`, run by `load_player` and on a
 * surviving `check_kill_user` / `commit_suicide`. Per carried item and key, the first
 * test that applies:
 * 1. the item has charges but the count is below 0: full (`deduct_item_charge` takes a kept 0-use item to -1 on an item
 *    exit or key use, unlimited until this repair);
 * 2. the item has no charges but a count: none;
 * 3. more uses than a new copy: cut back;
 * 4. 0 uses on an item with charges that is not kept: 1.
 * Worn and wielded items are carry slots in the DLL (the engine reserves the slot), so they are repaired too. The
 * weight half of the function is `carriedItemWeight`, which the engine re-sums on every read. An item missing from the
 * item file (corrupt data) is the load validation's (no-finding: no player path leaves a carried id the item file lacks).
 */
export function repairUseCounts(player: Player, gameData: GameData): void {
  const repair = (it: ItemInstance | null | undefined) => {
    if (!it) return;
    const t = gameData.items.get(it.templateId);
    if (!t) return;
    const charges = t.uses ?? NO_CHARGES;
    if (charges !== NO_CHARGES && it.charges < 0) it.charges = charges;
    else if (charges === NO_CHARGES && it.charges !== NO_CHARGES) it.charges = NO_CHARGES;
    else if (it.charges > charges) it.charges = charges;
    else if (charges !== NO_CHARGES && it.charges === 0 && !t.retainAfterUses) it.charges = 1;
  };
  for (const it of player.inventory) repair(it);
  repair(player.weapon);
  for (const it of player.equipment) repair(it);
  for (const it of player.keyRing ?? []) repair(it);
  updateEncumbrance(player, gameData); // its closing `get_encumbrance_percent`
}
