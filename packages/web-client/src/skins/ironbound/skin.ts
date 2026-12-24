import { TERMINAL_COLOURS, THEME_FONTS, loadThemeFonts } from "@lazarus/themes";
import type { Skin } from "../types.js";
import { TERMINAL_FONTS } from "../ids.js";
import { ironboundIcons } from "./icons.js";

/** Ironbound: forged iron, tallow light, brass (mockup v2). The default skin (owner, 2026-10-11). */
export const ironbound: Skin = {
  id: "ironbound",
  name: "Ironbound",
  description: "Forged iron, tallow light, and brass.",
  xtermTheme: TERMINAL_COLOURS.ironbound,
  xtermFont: { family: '"IBM Plex Mono", ui-monospace, monospace', ...TERMINAL_FONTS.ironbound },
  icons: ironboundIcons,
  fonts: THEME_FONTS.ironbound,
  loadFonts: () => loadThemeFonts("ironbound"),
};
