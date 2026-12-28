import type { GameState } from "@lazarus/automation/model/stream/game-state";
import type { ShopRow } from "@lazarus/protocol/messages";
import { gameLine } from "../copy/gameText.js";
import type { OpenScreen } from "./screen.js";

/**
 * SYS-platform-beta/v15-shop-screen (A3; owner s698/s699: L3 A the game's list columns + Buy, D2 A Sell is a tab inside the Shop,
 * D1 C the Shop sends `list` as it opens). Buy is drawn from the `shop` frame (what `list` printed in this room, marks included);
 * Sell lists your pack from the `pack` frame, and shows a price only once `appraise` printed one here. Every button sends the line a
 * player would type, so it prints in the terminal as typed and the game answers (and refuses) as it always does. Nothing is worked
 * out: no greying of what you can't afford, no guess at a sale price.
 */
type PackFrame = NonNullable<GameState["pack"]>;
type Appraisal = GameState["appraisals"][number];
export type ShopTab = "buy" | "sell";

/** The game's own tail for a marked row (`list` prints it after the name; originals roles `shopCantUse` / `shopTooPowerful`), or our words. */
export const markText = (mark: NonNullable<ShopRow["mark"]>): string =>
  mark === "cantUse" ? gameLine("shopCantUse", "(not for you)").trim() : gameLine("shopTooPowerful", "(level too low)").trim();

/** The price cell as `list` prints it: the number and its coin name, or "Free". */
export const priceText = (row: Pick<ShopRow, "price" | "currency">): string => (row.price === null ? "Free" : `${row.price} ${row.currency}`);

export const buyLine = (name: string): string => `buy ${name}`;
export const sellLine = (name: string): string => `sell ${name}`;
export const appraiseLine = (name: string): string => `appraise ${name}`;

/** What Sell lists: every item `i` printed, worn ones too (the game sells a worn sole copy, SYS-shops/sell-worn), once each. */
export function sellItems(pack: PackFrame): { name: string; count: number; slot: string | null }[] {
  return pack.items.map((i) => ({ name: i.name, count: i.count, slot: i.slot }));
}

/** The price `appraise` printed for this item in this room, if it did. */
export const appraisalOf = (appraisals: readonly Appraisal[], roomId: string | null, item: string): Appraisal | null =>
  appraisals.find((a) => a.roomId === roomId && a.item === item) ?? null;

/**
 * The Shop key's screen (glossary: Shop): no drawing of its own, the book opens its Shop tab (`leaf`), so the key and the tab are one
 * view on every device (SYS-platform-beta/lazarus-buy-sell-parity gap 5, main s903).
 */
export const SHOP_SCREEN: OpenScreen = { id: "shop", title: "Shop", leaf: "shop", body: null };
