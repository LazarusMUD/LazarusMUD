import { createContext, useContext } from "react";
import type { Skin } from "./types.js";
import { ironbound } from "./ironbound/skin.js";
import { ansi } from "./ansi/skin.js";
import { hud } from "./hud/skin.js";
import { SKIN_IDS } from "./ids.js";
import "@lazarus/themes/tokens.css"; // the three themes' tokens, shared with the editor (O49)
import "./ironbound/skin.css";
import "./ansi/skin.css";
import "./hud/skin.css";
import "./vellum/surfaces.css"; // the book's look on every surface opened from it (BOOK_SKIN)
import "./vellum/travel.css"; // Travel in the book (vellum-travel)
import "./vellum/automation.css"; // the Automation window in the book (vellum-travel)
import "./vellum/character.css"; // the book's Character leaf (vellum-character-tab-look, owner pick D)
import "./vellum/popovers.css"; // the Menu, Death Log, Notices, Buffs and bar key card in the book (vellum-popover-menus)
import "./vellum/help.css"; // Help and the Manual opened from the book (vellum-help-sheet)
import "./vellum/characters.css"; // the Characters panel and leave dialogs in the book (vellum-characters-panel)
import "./vellum/bigmap.css"; // the large map opened from the book (vellum-large-map, owner pick C)

/** Launch skins (client-ui-spec §5.1), in picker order. */
export const SKINS: readonly Skin[] = [ironbound, ansi, hud];
export const DEFAULT_SKIN = ironbound;
if (SKINS.map((s) => s.id).join() !== SKIN_IDS.join()) throw new Error("skins/ids.ts is out of date");

export function skinById(id: string | null | undefined): Skin {
  return SKINS.find((s) => s.id === id) ?? DEFAULT_SKIN;
}

/**
 * The look `<html data-skin>` names. While the Lazarus book is open (`data-vellum`, VellumProvider `useVellumBook`) it is
 * `vellum`, whatever skin the account picked: every surface reachable from the book, the ones portalled to `<body>` included
 * (Travel, Settings, dialogs, menus), wears the book's tokens and frames (skins/vellum/surfaces.css; style guide §7.1 rule 6,
 * owner s803). Ironbound, ANSI Revival and Modern HUD style the Original interface only.
 */
export const BOOK_SKIN = "vellum";
let accountSkin: string = DEFAULT_SKIN.id;

/** Sets `data-skin` from the account's skin and whether the book is open. */
export function syncSkinAttr(): void {
  const root = document.documentElement;
  root.dataset.skin = root.dataset.vellum ? BOOK_SKIN : accountSkin;
}

/** Sets `data-skin` on `<html>` and loads that skin's fonts. Switching is instant (§5.1). */
export function applySkin(skin: Skin): Promise<unknown> {
  accountSkin = skin.id;
  syncSkinAttr();
  return skin.loadFonts().catch(() => undefined);
}

export const SkinContext = createContext<Skin>(DEFAULT_SKIN);
export const useSkin = () => useContext(SkinContext);

/** Switches the skin and saves it for the account (`SkinProvider`); a no-op outside one. */
export const SkinPickerContext = createContext<(id: string) => void>(() => {});
export const usePickSkin = () => useContext(SkinPickerContext);
