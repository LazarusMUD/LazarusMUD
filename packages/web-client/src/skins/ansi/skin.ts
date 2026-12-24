import { TERMINAL_COLOURS, THEME_FONTS, loadThemeFonts } from "@lazarus/themes";
import type { Skin } from "../types.js";
import { TERMINAL_FONTS } from "../ids.js";
import { ansiIcons } from "./icons.js";

/**
 * ANSI Revival: VGA text mode, as the BBS saw it (mockup v2). The terminal keeps the VGA palette
 * except where §5.4's 4.5:1 floor against black rules it out: red, brown, blue, magenta, dark grey
 * and bright blue are lifted the least amount that passes, keeping their hue.
 */
export const ansi: Skin = {
  id: "ansi",
  name: "ANSI Revival",
  description: "VGA text mode, as the BBS saw it.",
  xtermTheme: TERMINAL_COLOURS.ansi,
  xtermFont: { family: '"VT323", "Courier New", monospace', ...TERMINAL_FONTS.ansi },
  icons: ansiIcons,
  fonts: THEME_FONTS.ansi,
  brandMark: "text",
  loadFonts: () => loadThemeFonts("ansi"),
};
