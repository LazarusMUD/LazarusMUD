import { TERMINAL_COLOURS, THEME_FONTS, loadThemeFonts } from "@lazarus/themes";
import type { Skin } from "../types.js";
import { TERMINAL_FONTS } from "../ids.js";
import { hudIcons } from "./icons.js";

/** Modern HUD: unit frames and a hotbar around the log (mockup v2). */
export const hud: Skin = {
  id: "hud",
  name: "Modern HUD",
  description: "Unit frames and a hotbar around the log.",
  xtermTheme: TERMINAL_COLOURS.hud,
  xtermFont: { family: '"JetBrains Mono", ui-monospace, monospace', ...TERMINAL_FONTS.hud },
  icons: hudIcons,
  fonts: THEME_FONTS.hud,
  loadFonts: () => loadThemeFonts("hud"),
  settingsAs: "dialog",
};
