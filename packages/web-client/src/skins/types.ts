import type { ITheme } from "@xterm/xterm";
import type { ReactElement } from "react";

/** A skin's icon set: one SVG per catalog `icon` id, plus the frame and sigil glyphs. */
export type IconSet = Readonly<Record<string, ReactElement>>;

/** A skin (client-ui-spec §5.1). It restyles; it never moves anything (§5.2). */
export interface Skin {
  id: string;
  name: string;
  description: string;
  /** Background, foreground, cursor, selection and all 16 ANSI colours (§5.4). */
  xtermTheme: Required<
    Pick<
      ITheme,
      | "background" | "foreground" | "cursor" | "selectionBackground"
      | "black" | "red" | "green" | "yellow" | "blue" | "magenta" | "cyan" | "white"
      | "brightBlack" | "brightRed" | "brightGreen" | "brightYellow"
      | "brightBlue" | "brightMagenta" | "brightCyan" | "brightWhite"
    >
  >;
  xtermFont: {
    family: string;
    size: number;
    /** One terminal cell's width per px of font size, measured in chromium s320 (sizes the terminal box). */
    cellEm: number;
    /** The smallest size the sideways-phone fit shrinks to before the text re-wraps to fewer columns (absent: Terminal.tsx MIN_FONT). */
    floor?: number;
  };
  icons: IconSet;
  /** Font families the skin uses, for the record (§5.6). */
  fonts: readonly string[];
  /** Loads the bundled fonts (§5.6); only the active skin's run. */
  loadFonts(): Promise<unknown>;
  /**
   * The top bar's brand when no system name is set (`TopBarBrand`): the glyph-art mark (default), or the product name as text
   * in the skin's own `.brand` style. Owner s375: ANSI Revival takes text, since the glowing art washes out on its grey bar.
   */
  brandMark?: "art" | "text";
  /**
   * How a desktop opens Settings from the top bar's menu: inside the menu's popover (default), or as a centred dialog
   * with a Done button (SYS-platform-beta/ux-settings-centred-dialog, canvas Modern-Settings: HUD). A phone keeps its panel.
   */
  settingsAs?: "popover" | "dialog";
}
