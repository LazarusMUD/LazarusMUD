import type { GameData } from "../types/templates.js";
import type { GameLoop } from "../loop.js";
import type { Rng } from "../util/rng.js";
import { bootFillRooms } from "./bootFill.js";
import { bootResetExits } from "./exitRelock.js";
import { flushItemCounts, type ItemCountStore } from "./itemLimits.js";
import type { MonsterGenerator } from "./generate.js";
import { putBackPlaced, restoreHiddenFixtures } from "./roomState.js";
import { initShopStock, type RestockEntry } from "./shopRestock.js";
import type { WorldState } from "./state.js";

export interface NightlyWorldResetDeps {
  world: WorldState;
  gameData: GameData;
  loop: Pick<GameLoop, "cancelKicks">;
  generator: MonsterGenerator;
  rng: Rng;
  /** The live restock list the shop subsystem drains (replaced in place). */
  restockQueue: RestockEntry[];
  /** The world snapshot store; written once the reset is done, as the restart's final save would. */
  store?: ItemCountStore;
}

/**
 * ADR-0026 (D-030) census rows 13-16: the module restart's world steps, run on the live world by the stay-online nightly cleanup
 * (index.ts boot() runs the same functions on a fresh world). The saved room records and active monsters ARE the live ones, so the
 * reload itself is skipped (rows 12, 17); `shuffle_mappings` and the cycle phases are host pacing (row 18, ADR-0015).
 * 13: the pending timed-exit relocks are dropped, then the boot exit pass (doors relocked, found hidden exits re-hidden, traps and
 *     timed exits re-armed). 14: the placed-item put-back and the hidden fixtures. 15: the boot fill (lairs, shops, permanent NPCs;
 *     the room regen minute cleared). 16: `_CHECK_INITIATE_RESTOCKING` and a fresh restock list.
 * Silent, as at boot.
 */
export function nightlyWorldReset(d: NightlyWorldResetDeps): void {
  d.loop.cancelKicks("relock");
  d.world.exitRelock.clear();
  bootResetExits(d.world);
  putBackPlaced(d.world, d.gameData);
  restoreHiddenFixtures(d.world, d.gameData);
  bootFillRooms(d.world, d.generator, d.rng);
  d.restockQueue.splice(0, d.restockQueue.length, ...initShopStock(d.gameData.shops, d.world.shopStock, d.rng));
  if (d.store) flushItemCounts(d.world, d.gameData, d.store, true);
}
