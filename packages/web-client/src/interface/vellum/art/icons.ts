import type { LeafId } from "../vellum.js";
import { publicUrl } from "../../../publicUrl.js";

/**
 * SYS-platform-beta/vellum-art-plates: the painted tile on each book tab. Two sets of the same drawings (owner s768): pewter
 * rims on the standard page, chalk rims on Slate and Dark. Files: `public/vellum/icons/<set>/tab-<leaf>.webp`, built by
 * `scripts/vellum-art.ts` from the stream's PNGs. Credits: public/vellum/CREDITS.md (game-icons.net, CC BY 3.0, repainted).
 */
export type IconSet = "pewter" | "chalk";

/** A tab a tile can sit on: one of the book's leaves, or Chat (a tab on the phone: `phoneBook.ts` PhoneLeafId). */
export type TabLeaf = LeafId | "chat";

/** The tabs a tile is drawn for. */
export const TAB_ICON_LEAVES = ["place", "character", "shop", "spells", "map", "party", "chat"] as const satisfies readonly TabLeaf[];

export const ICON_DIR = publicUrl("/vellum/icons");
/** The tile's drawn size; the tab shows it smaller. */
export const ICON_PX = 144;

export const iconSet = (dark: boolean): IconSet => (dark ? "chalk" : "pewter");

/** The tile for a tab, or null for a leaf with no drawing. */
export function tabIcon(leaf: TabLeaf, dark: boolean): string | null {
  return (TAB_ICON_LEAVES as readonly TabLeaf[]).includes(leaf) ? `${ICON_DIR}/${iconSet(dark)}/tab-${leaf}.webp` : null;
}
