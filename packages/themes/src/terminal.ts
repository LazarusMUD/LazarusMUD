// The game terminal's colours per theme (moved from the client skins' xtermTheme, O119: the editor's "As the game shows
// it" preview wears the same palette, owner pick i). Values unchanged by the move; a change is a look change (CLAUDE.md).
import type { ThemeId } from "./index.js";

/** Background, foreground, cursor, selection and all 16 ANSI colours (client-ui-spec §5.4). */
export interface TerminalColours {
  background: string; foreground: string; cursor: string; selectionBackground: string;
  black: string; red: string; green: string; yellow: string; blue: string; magenta: string; cyan: string; white: string;
  brightBlack: string; brightRed: string; brightGreen: string; brightYellow: string;
  brightBlue: string; brightMagenta: string; brightCyan: string; brightWhite: string;
}

const ironbound: TerminalColours = {
  background: "#050403",
  foreground: "#c8c8c8",
  cursor: "#c9a35a",
  selectionBackground: "#6b553680",
  black: "#000000",
  red: "#e05a4a",
  green: "#55d16b",
  yellow: "#d9a441",
  blue: "#7795dc",
  magenta: "#d070d0",
  cyan: "#3fc6d0",
  white: "#c8c8c8",
  brightBlack: "#8a8070",
  brightRed: "#ff7b6b",
  brightGreen: "#6dff7f",
  brightYellow: "#ffd86b",
  brightBlue: "#a3bcff",
  brightMagenta: "#ff6bff",
  brightCyan: "#6ff4ff",
  brightWhite: "#ffffff",
};

const ansi: TerminalColours = {
  background: "#000000",
  foreground: "#a8a8a8",
  cursor: "#fcfcfc",
  selectionBackground: "#00a8a880",
  black: "#000000",
  red: "#da4040",
  green: "#00a800",
  yellow: "#c87814",
  blue: "#4c64ff",
  magenta: "#c040c0",
  cyan: "#00a8a8",
  white: "#a8a8a8",
  brightBlack: "#7c7c7c",
  brightRed: "#fc5454",
  brightGreen: "#54fc54",
  brightYellow: "#fcfc54",
  brightBlue: "#8a8aff",
  brightMagenta: "#fc54fc",
  brightCyan: "#54fcfc",
  brightWhite: "#fcfcfc",
};

const hud: TerminalColours = {
  background: "#070a0e",
  foreground: "#c4ccd6",
  cursor: "#f0a43a",
  selectionBackground: "#3a527280",
  black: "#000000",
  red: "#e3574a",
  green: "#4fcf73",
  yellow: "#e0a33a",
  blue: "#5d95e6",
  magenta: "#c86fd8",
  cyan: "#3fbfd0",
  white: "#c4ccd6",
  brightBlack: "#75849a",
  brightRed: "#ff8a7d",
  brightGreen: "#7dff9c",
  brightYellow: "#ffd47a",
  brightBlue: "#9cc2ff",
  brightMagenta: "#ff78f0",
  brightCyan: "#7debf7",
  brightWhite: "#ffffff",
};

/** Each theme's game-terminal palette: the client's terminal and the editor's printed preview read this one source. */
export const TERMINAL_COLOURS: Readonly<Record<ThemeId, TerminalColours>> = { ironbound, ansi, hud };
