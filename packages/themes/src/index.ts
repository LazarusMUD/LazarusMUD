/**
 * @lazarus/themes (O49, editor-workbench-shell; owner pick Q7 A): the three themes' shared tokens and bundled fonts, read by
 * the game client (`web-client/src/skins`) and the content editor. Tokens are CSS (`@lazarus/themes/tokens.css`, one
 * `:root[data-skin="<id>"]` block per theme); each app keeps its own component styles on top.
 */

/** The theme ids, in picker order. `ironbound` is the default and the parity reference (client-ui-spec §8.2). */
export const THEME_IDS = ["ironbound", "ansi", "hud"] as const;
export type ThemeId = (typeof THEME_IDS)[number];
export const DEFAULT_THEME: ThemeId = "ironbound";

/** The names a player sees (client style guide §8). */
export const THEME_NAMES: Readonly<Record<ThemeId, string>> = { ironbound: "Ironbound", ansi: "ANSI Revival", hud: "Modern HUD" };

/** Every theme sets each of these on `:root[data-skin="<id>"]` (client-ui-spec §5.3). */
export const REQUIRED_TOKENS = [
  "--bg",
  "--surface",
  "--surface-2",
  "--border",
  "--border-strong",
  "--text",
  "--text-mute",
  "--accent",
  "--accent-text",
  "--hp",
  "--hp-track",
  "--pool",
  "--xp",
  "--danger",
  /** Caution yellow: the HP bar's rest band (nav-settings-redesign). */
  "--warn",
  "--ok",
  "--exit",
  "--npc",
  /** The heal-in-a-fight line on the HP bar and its row (automation-healing-redesign). */
  "--heal-line",
  /** v15-spell-icons (owner pick M): the Action Bar tiles' effect colours; `act` is the neutral tile. */
  "--fx-heal", "--fx-guard", "--fx-harm", "--fx-cold", "--fx-cure", "--fx-bind", "--fx-song", "--fx-kai", "--fx-sight", "--fx-act",
  "--focus",
  /** The animated banner effect's two accent colours (sysop-banner-animated-effects). */
  "--fx1",
  "--fx2",
  "--font-display",
  "--font-ui",
  "--font-mono",
] as const;

/** Font families each theme uses, for the record (§5.6); each is named in that theme's tokens. */
export const THEME_FONTS: Readonly<Record<ThemeId, readonly string[]>> = {
  ironbound: ["IM Fell English SC", "Alegreya Sans", "IBM Plex Mono"],
  ansi: ["VT323"],
  hud: ["Saira Condensed", "Saira", "JetBrains Mono"],
};

/** Loads a theme's bundled fonts (§5.6; no third-party font requests). Only the active theme's run. */
export function loadThemeFonts(id: ThemeId): Promise<unknown> {
  switch (id) {
    case "ironbound":
      return Promise.all([
        import("@fontsource/im-fell-english-sc/400.css"),
        import("@fontsource/alegreya-sans/400.css"),
        import("@fontsource/alegreya-sans/500.css"),
        import("@fontsource/alegreya-sans/700.css"),
        import("@fontsource/ibm-plex-mono/400.css"),
        import("@fontsource/ibm-plex-mono/600.css"),
      ]);
    case "ansi":
      return import("@fontsource/vt323/400.css");
    case "hud":
      return Promise.all([
        import("@fontsource/saira-condensed/500.css"),
        import("@fontsource/saira-condensed/600.css"),
        import("@fontsource/saira-condensed/700.css"),
        import("@fontsource/saira/400.css"),
        import("@fontsource/saira/500.css"),
        import("@fontsource/saira/600.css"),
        import("@fontsource/jetbrains-mono/400.css"),
        import("@fontsource/jetbrains-mono/700.css"),
      ]);
  }
}

export const isThemeId = (v: unknown): v is ThemeId => typeof v === "string" && (THEME_IDS as readonly string[]).includes(v);

export { TERMINAL_COLOURS, type TerminalColours } from "./terminal.js";
