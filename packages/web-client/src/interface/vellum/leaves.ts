import type { GameState } from "@lazarus/automation/model/stream/game-state";
import { isCurrencyName } from "@lazarus/automation/model/currency";
import { slotArea } from "../PackScreen.js";

/**
 * SYS-platform-beta/vellum-character-wares-leaves: what the Character and Shop leaves draw, as plain data (the leaves only lay it
 * out). Every figure is one the game printed: the `pack` frame (`i`), the `statSheet` frame (`st`) and the `shop` frame (`list`).
 * Owner copy picks (s766): 5A the coin heading is "Coins"; 7A the Shop's "To buy" note is cut; 8A the tabs are Place, Character.
 */
type PackFrame = NonNullable<GameState["pack"]>;
type PackItem = PackFrame["items"][number];
type ShopFrame = NonNullable<GameState["shopList"]>;

/** Equipped, top to bottom (owner 2026-12-15): what you fight and see with, then head to feet. Slot areas of PackScreen.tsx `DOLL_AREAS`. */
const WORN_ORDER = ["wpn", "off", "ready", "head", "ears", "neck", "torso", "back", "arms", "wrist", "hands", "fing", "waist", "legs", "feet"];

/** Equipped: `i`'s items with a bracket tag, in `WORN_ORDER` (any other slot last, in `i`'s order), each with the tag as printed ("Readied/80" kept whole). */
export const wornItems = (pack: PackFrame): (PackItem & { slot: string })[] => {
  const place = (i: PackItem) => { const at = WORN_ORDER.indexOf(slotArea(i) ?? ""); return at < 0 ? WORN_ORDER.length : at; };
  return pack.items.filter((i): i is PackItem & { slot: string } => i.slot !== null).sort((a, b) => place(a) - place(b));
};

/** Carried: `i`'s items with no tag, in `i`'s order. */
export const carriedItems = (pack: PackFrame): PackItem[] => pack.items.filter((i) => i.slot === null);

/** Whether a carried row may be dragged onto a key (coins never make a Use key, as on the Pack screen). */
export const fillable = (item: PackItem): boolean => !isCurrencyName(item.name);

/** The shop list that counts here: only one `list` printed in this room. */
export const shopHere = (shop: ShopFrame | null, roomId: string | null): ShopFrame | null => (shop && shop.roomId === roomId ? shop : null);
/** A training hall that also sells (lazarus-training-panel): this room's list has rows, so For Sale stays under the Training part. */
export const hallSells = (shop: ShopFrame | null, roomId: string | null): boolean => {
  const here = shopHere(shop, roomId);
  return !!here && !here.bank && !here.none && here.rows.length > 0;
};
