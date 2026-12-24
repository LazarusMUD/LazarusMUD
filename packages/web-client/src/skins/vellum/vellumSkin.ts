import type { Pages } from "../../interface/vellum/vellum.js";
import { PHONE_TEXT_PX, SIDEWAYS_TEXT_FLOOR_PX } from "../../interface/vellum/phoneBook.js";
import type { Skin } from "../types.js";
import { ironboundIcons } from "../ironbound/icons.js";

/**
 * SYS-platform-beta/vellum-shell: the terminal on the book's left page (U s765 renderer note, accepted by main s766): xterm.js
 * with its own theme, no custom renderer. The game's 16 colours map one for one to the mockup's inks (vellum.css in the ui-study
 * mockup, its `.c3x` table): normal and bright share an ink, as the mockup draws bright as the same ink in bold. Vellum does not
 * join the skin list (owner s765: skins stay with the 1.0 interface); Slate and Dark are its darkened palettes.
 */
type Theme = Skin["xtermTheme"];

const INK = { ink: "#231407", ink3: "#6b5130", dark: "#120a03", verm: "#861808", lapis: "#1b3780", verd: "#0f4a34", murrey: "#5e1a45", ochre: "#643800", teal: "#0c4452" };
/** Slate, "Slate and chalk" (owner s767, stream V): the --dk-* inks of vellum.css; keep the two in step. */
const NIGHT = { ink: "#eceff2", ink3: "#aab4bf", dark: "#ffffff", verm: "#ffa198", lapis: "#b3c8ff", verd: "#95e0b0", murrey: "#f0b4e4", ochre: "#ece08e", teal: "#8fdcea" };

const theme = (c: typeof INK, ground: string, selection: string): Theme => ({
  background: ground,
  foreground: c.ink,
  cursor: c.verm,
  selectionBackground: selection,
  black: c.ink3,
  red: c.verm,
  green: c.verd,
  yellow: c.ochre,
  blue: c.lapis,
  magenta: c.murrey,
  cyan: c.teal,
  white: c.ink,
  brightBlack: c.ink3,
  brightRed: c.verm,
  brightGreen: c.verd,
  brightYellow: c.ochre,
  brightBlue: c.lapis,
  brightMagenta: c.murrey,
  brightCyan: c.lapis,
  brightWhite: c.dark,
});

/** The left page's ground: solid, so xterm keeps subpixel text; the paper grain is a CSS layer over it (vellum.css). */
export const VELLUM_GROUND = "#f1e6ca";
export const SLATE_GROUND = "#252d37"; // Slate's --dk-page
export const DARK_GROUND = "#111317"; // Dark's --dk-page

export const VELLUM_THEME: Theme = theme(INK, VELLUM_GROUND, "rgba(134,24,8,0.22)");
export const SLATE_THEME: Theme = theme(NIGHT, SLATE_GROUND, "rgba(169,208,242,0.28)"); // Slate's --dk-accent
/** Dark (lazarus-dark-looks): the same inks on the near-black page; the game text's colours do not change between Slate and Dark. */
export const DARK_THEME: Theme = theme(NIGHT, DARK_GROUND, "rgba(208,212,218,0.28)"); // Dark's --dk-accent
const THEMES: Record<Pages, Theme> = { light: VELLUM_THEME, slate: SLATE_THEME, dark: DARK_THEME };

/**
 * The game's explicit black background (SGR 40, and bright black 100) as the page's own ground (SGR 49). The game sets 40 as
 * its base on many lines, drawn on a black screen as no background at all; the book's ANSI black is an ink (ink3), so 40 painted
 * brown blocks on the paper and on Slate and Dark. Rewrites only the background parameter of SGR sequences; a 38/48 extended colour's
 * own parameters (`38;5;40`, `48;2;r;g;b`) are left as they are.
 */
export function blackAsGround(text: string): string {
  return text.replace(/\x1b\[([0-9;]*)m/g, (seq, params: string) => {
    if (!/(^|;)(40|100)(;|$)/.test(params)) return seq;
    const out = params.split(";");
    for (let i = 0; i < out.length; i++) {
      if (out[i] === "38" || out[i] === "48") {
        i += out[i + 1] === "5" ? 2 : out[i + 1] === "2" ? 4 : 0;
        continue;
      }
      if (out[i] === "40" || out[i] === "100") out[i] = "49";
    }
    return `\x1b[${out.join(";")}m`;
  });
}

/**
 * The terminal's look under the book: the active skin's icons (its chips), Vellum's inks and IBM Plex Mono; black is the page.
 * `phone`: the book on a phone upright (vellum-phone-layout) takes the upright-phone text size, so the text re-wraps to the width.
 */
export function vellumTerminalSkin(base: Pick<Skin, "icons">, pages: Pages, phone = false): Pick<Skin, "xtermTheme" | "xtermFont" | "icons"> & { paint: (text: string) => string } {
  return {
    paint: blackAsGround,
    icons: base.icons,
    xtermTheme: THEMES[pages],
    xtermFont: { family: '"Vellum Plex Mono", "IBM Plex Mono", ui-monospace, monospace', size: phone ? PHONE_TEXT_PX : 18, cellEm: 0.6017, floor: SIDEWAYS_TEXT_FLOOR_PX },
  };
}

/**
 * The Skin every surface opened from the book reads (style guide §7.1 rule 6, owner s803): the book's inks, its terminal font and
 * the line icons (an ANSI account's pixel icons are not the book's), and the product name as text in the book's type (a sysop's
 * system name still wins). Only the look changes: how Settings opens stays the account skin's. `<html data-skin>` names it while the book is open (skins/index.ts BOOK_SKIN).
 */
export function bookSkin(base: Skin, pages: Pages, phone = false): Skin {
  const t = vellumTerminalSkin({ icons: ironboundIcons }, pages, phone);
  return { ...base, id: "vellum", name: "Vellum", description: "The open book.", icons: ironboundIcons, xtermTheme: t.xtermTheme, xtermFont: t.xtermFont,
    brandMark: "text" }; // the product name in the book's type (vellum.css .vl-brand), not the Original's wordmark art
}
