import type { ShopItem, ShopTemplate } from "../types/templates.js";

/**
 * F-086 + ADR-0033 rule 8 — a shop's live stock (`ShopNow`) is world state, not template data.
 *
 * Vanilla keeps ShopNow in the shop record itself (WCCSHOPS): the record IS the live stock, there is no template/instance
 * split, so a shop bought out stays bought out until a restock fires. The engine splits the two: `gameData.shops` holds the
 * shipped lines (the seed), and this class holds each shop's LIVE lines, copied from the template the first time a shop is
 * read. BUY, SELL, the boot top-up, the 10.5-minute drain and the nightly deed put-back all change the live lines; the
 * template never changes. That lets a content publish replace a template without losing what players bought (`reseed`), and
 * lets every world (each harness run, each test) start from the shipped stock with no reset step.
 *
 * Persistence (F-086): F-058 made stock correct within a run; this gives it a lifetime across restarts. A saved line is keyed
 * (shop, item id, copy), where `copy` counts earlier lines of the same item in that shop (0 = the first). The old key was the
 * slot index in the compacted `shop.items`, so a shop edit that added or removed a line shifted every later saved quantity
 * onto the wrong item. `copy` is there because a shop may list one item twice (vanilla shop 150 lists item 1436 at lines 4
 * and 7, owner s561); only another copy of the same item inserted ahead of it can shift a saved line now.
 *
 * Same seam as F-085's monster kill stamp: a narrow store interface rather than a `PlayerDatabase` dependency, because the
 * harness and every unit test build their world with no database. `PlayerDatabase` satisfies `ShopStockStore` structurally.
 *
 * ORDERING IS PART OF THE MECHANIC. Hydration (`attach`) must run BEFORE `initShopStock`: vanilla's
 * `_CHECK_INITIATE_RESTOCKING` operates on the persisted ShopNow, so the boot top-up tops up what was left, not what the DAT
 * says. Hydrating afterwards would restore the saved value and then never apply the boot restock to it.
 *
 * Gang house shops (type 11) keep their own player-stocked record in `gangShops.ts`; their lines here are never read.
 */

export interface PersistedShopStock {
  shopId: number;
  itemId: number;
  /** Which line of this item in the shop: 0 = the first line that lists it, 1 = the second, ... */
  copy: number;
  quantity: number;
}

/** A row saved under the old key, the slot index in the compacted `shop.items` (schema before shop_stock was re-keyed). */
export interface LegacyShopStock {
  shopId: number;
  slot: number;
  quantity: number;
}

export interface ShopStockStore {
  loadShopStock(): Iterable<PersistedShopStock>;
  saveShopStock(row: PersistedShopStock): void;
  /** Old slot-keyed rows still waiting to be converted; `attach` converts them once against the loaded shops. */
  loadLegacyShopStock?(): Iterable<LegacyShopStock>;
  clearLegacyShopStock?(): void;
}

/** A shop's line key: (item id, copy). */
function lineKey(itemId: number, copy: number): string {
  return `${itemId}#${copy}`;
}

/** Each line's (item, copy) key, in line order; empty lines (item 0) get none. */
export function lineKeys(lines: readonly ShopItem[]): (string | null)[] {
  const seen = new Map<number, number>();
  return lines.map((l) => {
    if (l.itemId <= 0) return null;
    const copy = seen.get(l.itemId) ?? 0;
    seen.set(l.itemId, copy + 1);
    return lineKey(l.itemId, copy);
  });
}

function copyOf(lines: readonly ShopItem[], index: number): number {
  const itemId = lines[index]!.itemId;
  let copy = 0;
  for (let i = 0; i < index; i++) if (lines[i]!.itemId === itemId) copy++;
  return copy;
}

export class ShopStock {
  private store: ShopStockStore | null = null;
  private readonly live = new Map<number, ShopItem[]>();

  /**
   * The shop's live lines, in the template's order (the same compacted order `shop.items` has). Seeded from the template the
   * first time a shop is read; the same array (and the same line objects) for the rest of the run, so a line reference held
   * across a command or a restock entry's index stays valid.
   */
  lines(shop: ShopTemplate): ShopItem[] {
    let lines = this.live.get(shop.id);
    if (!lines) {
      lines = shop.items.map((si) => ({ ...si }));
      this.live.set(shop.id, lines);
    }
    return lines;
  }

  /** The shop as a player meets it: the template with its live lines. */
  view(shop: ShopTemplate): ShopTemplate {
    return { ...shop, items: this.lines(shop) };
  }

  /**
   * Wire persistence in and apply what is already recorded to the live lines. Call once at boot, BEFORE `initShopStock`.
   *
   * A saved line that no longer exists (its shop or its item line was removed by a content edit) is skipped rather than
   * treated as an error: losing that one saved value is the right outcome. Old slot-keyed rows are converted against the
   * shops as loaded now (the same data that wrote them, on any server that has not edited its shops since) and re-saved under
   * the new key; then the old rows are cleared, so the conversion runs once.
   */
  attach(store: ShopStockStore, shops: Map<number, ShopTemplate>): void {
    this.store = store;
    for (const row of store.loadShopStock()) {
      const shop = shops.get(row.shopId);
      if (!shop) continue;
      const lines = this.lines(shop);
      const at = lineKeys(lines).indexOf(lineKey(row.itemId, row.copy));
      if (at >= 0) lines[at]!.quantity = row.quantity;
    }
    const legacy = store.loadLegacyShopStock ? [...store.loadLegacyShopStock()] : [];
    if (legacy.length === 0) return;
    for (const row of legacy) {
      const shop = shops.get(row.shopId);
      const line = shop ? this.lines(shop)[row.slot] : undefined;
      if (!shop || !line || line.itemId <= 0) continue;
      line.quantity = row.quantity;
      this.record(shop.id, line);
    }
    store.clearLegacyShopStock?.();
  }

  /** Write-through after any change to a live line's quantity. No-op without a store, or for a line this shop does not hold. */
  record(shopId: number, line: ShopItem): void {
    if (!this.store) return;
    const lines = this.live.get(shopId);
    const index = lines ? lines.indexOf(line) : -1;
    if (!lines || index < 0 || line.itemId <= 0) return;
    this.store.saveShopStock({ shopId, itemId: line.itemId, copy: copyOf(lines, index), quantity: line.quantity });
  }

  /**
   * A shop's template was replaced (a content publish, ADR-0034): rebuild its live lines from the new template, keeping the
   * quantity of every line whose (item, copy) key survives. A new line starts at its template quantity. The caller rebuilds
   * any restock entries for this shop, since line indexes may have moved.
   */
  reseed(shop: ShopTemplate): void {
    const old = this.live.get(shop.id);
    if (!old) return;
    const kept = new Map<string, number>();
    lineKeys(old).forEach((k, i) => { if (k) kept.set(k, old[i]!.quantity); });
    const lines = shop.items.map((si) => ({ ...si }));
    lineKeys(lines).forEach((k, i) => {
      const q = k ? kept.get(k) : undefined;
      if (q !== undefined) lines[i]!.quantity = q;
    });
    this.live.set(shop.id, lines);
  }

  /** The shop's live lines if it has been read (a publish's restock rebuild reads them before `reseed`). */
  peek(shopId: number): readonly ShopItem[] | undefined {
    return this.live.get(shopId);
  }

  /** A content publish deleted the shop: its live lines go (ADR-0034). */
  forget(shopId: number): void {
    this.live.delete(shopId);
  }

  /** True once persistence is wired. */
  get enabled(): boolean {
    return this.store !== null;
  }
}
