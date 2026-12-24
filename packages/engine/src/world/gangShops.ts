import type { ShopItem, ShopTemplate } from "../types/templates.js";
import { bookBalance } from "../commands/bank.js";

/**
 * SYS-gangs/controller-key-stock — the live state of a gang house shop (shop type 11).
 *
 * A gang shop's record IS its stock (struct shop): ten fixed slots {item number, quantity, asking price, currency}, the
 * markup, and the stocker's user-id string at +0x127 (the engine: the character slot, `char_slots.id`, ADR-0024 §7) (read as `maxqty`, deposit_gangleaders_account). STOCK / UNSTOCK
 * MARKUP (cmd_stock, cmd_unstock :1882, cmd_markup :2108) write these in place; LIST and BUY (display_shop_items
 * buy_item) read them. The shipped template only seeds the record: template items fill slots 0..n-1
 * in order, `restockRate` is the price (`regentime`) and `restockAmount` the currency (`regennum`) for a type-11 shop.
 *
 * Slots reuse the `ShopItem` shape the shop code already walks (`shopItemFromName`, `gangListPrice`): `restockRate` = price,
 * `restockAmount` = currency, `itemId` 0 = empty. Persistence is write-through (the DLL's dirty-flag cache is host pacing, ADR-0015),
 * behind a narrow store so the harness and unit tests keep building a world with no database.
 */

/** GANGSLOTS: the slots a gang shop uses of the record's 20. */
export const GANG_SLOTS = 10;
/** GANGMAXQTY: the most copies one slot holds (cmd_stock). */
export const GANG_MAX_QTY = 20;
/** CUR_UNDEFINED, the value an emptied slot's currency takes on a BUY of its last copy. */
export const CUR_UNDEFINED = 5;

export interface GangShopState {
  slots: ShopItem[];
  markup: number;
  /** The stocker: the character slot id, the engine's BBS user-id (the DLL's +0x127 string); null = no one has stocked. */
  owner: number | null;
}

export interface PersistedGangShop {
  shopId: number;
  markup: number;
  owner: number | null;
  slots: { slot: number; itemId: number; quantity: number; price: number; currency: number }[];
}

export interface GangShopStore {
  loadGangShops(): Iterable<PersistedGangShop>;
  saveGangShop(shop: PersistedGangShop): void;
  /**
   * The user-id's bankbooks the takings go to (PlayerDatabase `getUserBook`: the slot's character's book, or the one held for its
   * next character; a missing book reads 0 and the write creates it).
   */
  getUserBook?(userId: number, shopId: number): number;
  setUserBook?(userId: number, shopId: number, balance: number): void;
}

/** GANGBANK: the bank number a gang shop's takings are paid into (deposit_gangleaders_account). */
export const GANG_BANK = 8;

const emptySlot = (): ShopItem => ({ itemId: 0, quantity: 0, maxQuantity: GANG_MAX_QTY, restockRate: 0, restockAmount: 0, restockChance: 0 });

export class GangShops {
  private store: GangShopStore | null = null;
  private readonly states = new Map<number, GangShopState>();
  /** Shops whose record was loaded or written: the record is the stock from then on (a seed alone is not a record). */
  private readonly recorded = new Set<number>();

  /** Wire persistence in and apply what is recorded. Call once at boot. */
  attach(store: GangShopStore): void {
    this.store = store;
    for (const row of store.loadGangShops()) {
      const slots = Array.from({ length: GANG_SLOTS }, emptySlot);
      for (const s of row.slots) {
        if (s.slot < 0 || s.slot >= GANG_SLOTS) continue;
        slots[s.slot] = { ...emptySlot(), itemId: s.itemId, quantity: s.quantity, restockRate: s.price, restockAmount: s.currency };
      }
      this.states.set(row.shopId, { slots, markup: row.markup, owner: row.owner });
      this.recorded.add(row.shopId);
    }
  }

  /** The shops that have a live record, with their slots (read-only; seeds nothing). For the content editor's live-use check. */
  *entries(): IterableIterator<[number, readonly ShopItem[]]> {
    for (const [id, st] of this.states) yield [id, st.slots];
  }

  /** The shop's live record, seeded from the template the first time it is read. */
  get(shop: ShopTemplate): GangShopState {
    let st = this.states.get(shop.id);
    if (!st) {
      const slots = Array.from({ length: GANG_SLOTS }, emptySlot);
      shop.items.slice(0, GANG_SLOTS).forEach((si, k) => {
        slots[k] = { ...si, maxQuantity: GANG_MAX_QTY };
      });
      st = { slots, markup: shop.markup, owner: null };
      this.states.set(shop.id, st);
    }
    return st;
  }

  /**
   * A content publish changed or deleted the shop: a seed never written as a record goes, so the next read seeds from the
   * published template, as a restart would (it loads only records). A record keeps its slots: it is the stock
   * (SYS-platform-beta/editor-live-reload-residuals).
   */
  dropSeed(shopId: number): void {
    if (!this.recorded.has(shopId)) this.states.delete(shopId);
  }

  /** Write-through after any change to the record. No-op without a store. */
  save(shop: ShopTemplate): void {
    const st = this.states.get(shop.id);
    if (!st) return;
    this.recorded.add(shop.id);
    if (!this.store) return;
    this.store.saveGangShop({
      shopId: shop.id,
      markup: st.markup,
      owner: st.owner,
      slots: st.slots.map((s, slot) => ({ slot, itemId: s.itemId, quantity: s.quantity, price: s.restockRate, currency: s.restockAmount })),
    });
  }

  /**
   * deposit_gangleaders_account, SYS-gangs/shops-funds: a BUY's price (copper) goes to the stocker's bank-8 book.
   * get_bankbook_data makes the book when there is none (driven gang-shop-funds book9-only: a new bank-8 book holding the price),
   * and caps a loaded book at MAXBANKBAL; the deposit is dropped when the 32-bit sum would wrap (`balance + amount > balance`, unsigned).
   * No stocker (an unstocked or template-seeded shop) or no money: nothing. The DLL then writes a book for whatever its +0x127 bytes
   * spell (the shipped shop 123: user "\x14"), which no character owns, so no one is paid either way.
   * The book is the user-id's, not the character's (SYS-gangs/shop-stocker-account-key): a stocker who died for good and remade on the
   * same account is paid (permadeath removes the old books, and this creates a new one); paid while the account has no
   * character, the book waits for its next one (nothing in load_player or creation clears it).
   */
  deposit(shop: ShopTemplate, amount: number): void {
    const owner = this.states.get(shop.id)?.owner ?? null;
    if (owner === null || amount === 0 || !this.store?.getUserBook || !this.store.setUserBook) return;
    const balance = bookBalance(this.store.getUserBook(owner, GANG_BANK)) >>> 0;
    const sum = (balance + amount) >>> 0;
    if (sum > balance) this.store.setUserBook(owner, GANG_BANK, sum);
  }
}
