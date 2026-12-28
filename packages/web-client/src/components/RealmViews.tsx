import { parseAnsi } from "../ansi.js";

/**
 * The text of a realm-list reply (Top ten, Top gangs, Who) with its colour codes dropped: an empty list's one line (e.g.)
 * shown by the character list as a page sentence (pages/LobbyRealm.tsx), and the Help page's topics (pages/helpText.ts).
 * The terminal-styled list panel that lived here (mono face, column colours, a dark box) is retired: owner s802, the lobby is
 * web-native in every state.
 */
export function plainText(text: string): string {
  return parseAnsi(text)
    .map((r) => r.text)
    .join("")
    .replace(/^\n+|\n+$/g, "");
}
