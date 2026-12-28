/**
 * SYS-quit-reroll-disconnect/main-menu-after-quit (D-021, ADR-0024): the vanilla `[MAJORMUD]:` main menu (MENUTEXT, WCCTEXT.MSG;
 * input in ljngame_sttrou's SUBST_MAIN_MENU case) is the web picker. Its entries map as follows
 *
 * - E / P (enter the realm): the picker's Enter on a character, or Create character on an empty slot (the wizard, D-002).
 * - X (exit the game): Sign out.
 * - T, G, W / S: the picker's realm views, the texts below (`display_only_topten`, `display_top_gangs(10)`,
 *   `display_scan_of_users(0)`). Live capture s271: fixtures/main-menu/main-menu-screens.json.
 * - H (help, then the help-topic sub-menu, prompt, SUBST_HELP, -4057): `menuHelpText`
 *   the in-game HELP with no character loaded (SYS-quit-reroll-disconnect/picker-help). The picker's Help panel is the prompt.
 * - A, C, I, R: the 1992-2001 product screens (credits, the 1.1 release's counts, information, WCCMMUD.NOT release notes). They are
 *   about the DOS product and change nothing a character can do, earn or risk: left out (ADR-0021).
 * - V: offered only on the developers' own systems (`init_vacation_module`, : devmode), and its actions are empty stubs.
 * - SYSOP: the admin console (D-016). CHANGERACE: SYS-character-creation/one-time-race-change (parked).
 * - Add-on menu lines (`call_addon_menu_hooks`): only add-on DLLs that register hooks print them; the engine has none.
 */
import type { PlayerDatabase } from "../data/database.js";
import { sysopOptions } from "../data/sysopOptions.js";
import type { GameData } from "../types/templates.js";
import type { WorldState } from "../world/state.js";
import { menuTopten, menuToptenRows } from "../commands/topten.js";
import { topGangRows, topGangsText } from "../commands/toptenGangs.js";
import { helpText } from "../commands/help.js";
import { ljnsame } from "../commands/items.js";
import { dllf } from "../originals/text.js";
import { currentFactTables } from "../originals/factTables.js";
import { kindNamesOf } from "../originals/worldNames.js";
import { classTitleOf, whoEntries, whoLines, whoNameWidth } from "../commands/who.js";
import type { HelpIndexRow, MenuRows, MenuView } from "@lazarus/protocol/messages";

/** The views a `menu` request may name: the main menu's four, plus the Help search's index (client-help-unified, not a menu entry). */
export const MENU_VIEWS: readonly MenuView[] = ["topten", "gangs", "who", "help", "helpindex"];

/**
 * `display_scan_of_users(0)` from the menu: the in-game list (commands/who.ts), and, with nobody in the game, its closing line
 * (: the nobody-here line, magenta), which the menu can reach. The
 * viewer's TECHNICAL style is a per-character setting and the picker is the account's: the fantasy list.
 */
export function menuWhoText(world: WorldState, gameData: GameData): string {
  const players = [...world.allPlayers()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  if (players.length === 0) return dllf("1160:21e8", "\x1b[35m").replace(/\r/g, "\n");
  return whoLines(whoEntries(players, classTitleOf(gameData)), whoNameWidth(players)).join("\n");
}

/**
 * The help sub-menu's answer to one typed line (SUBST_HELP), the H entry being the empty line. Nothing (or a
 * lone `?`): `help_text(NULL)`, the overview. `HELP <topic>`: the topic. Anything else: the whole line as the topic. A line whose
 * first word starts with X leaves the sub-menu: the client closes its panel and never sends it. No character is loaded at the
 * menu, so the `exp` table prints only its header (live s271, fixture help_exp).
 */
export function menuHelpText(gameData: GameData, line: string): string {
  const words = line.trim().split(/\s+/).filter(Boolean);
  let topic: string | null;
  if (words.length === 0 || (words.length === 1 && words[0]!.startsWith("?"))) topic = null;
  else if (words.length > 1 && words[0]!.toLowerCase() === "help") topic = line.trim().slice(words[0]!.length).trim();
  else topic = line.trim();
  return helpText(gameData, topic, null).join("\n");
}

export function menuText(view: MenuView, world: WorldState, gameData: GameData, playerDb: PlayerDatabase, topic = ""): string {
  switch (view) {
    case "topten":
      return menuTopten(playerDb, world, gameData);
    case "gangs":
      // `display_top_gangs(10)`: the menu passes ten; the exp column follows EXPTOPGANG as in game (no sysop flag, D-016)
      return topGangsText(world.gangs.inRecordOrder(), 10, sysopOptions.EXPTOPGANG);
    case "who":
      return menuWhoText(world, gameData);
    case "help":
      return menuHelpText(gameData, topic);
    case "helpindex":
      return "";
  }
}

/** The end marker pair ("Help ?", help.ts HLPENDMARK): not a topic. */
const HELP_END = "help ?";

/**
 * SYS-platform-beta/client-help-unified: every help topic as the Help search sees it. A topic's query is the shortest leading run of
 * its words that the help prompt's walk (`help_text`, first `ljnsame` match in file order) lands on it with (it doubles as the
 * result's title); a topic no typed text can reach (an earlier topic always wins) is left out, as the game never shows it. Text is
 * the menu's own answer for that query (no character loaded), so a result opens exactly what the search quoted.
 */
export function helpIndexRows(gameData: GameData): HelpIndexRow[] {
  const topics = (gameData.helpTopics ?? []).filter((t) => t.keywords !== "__index__" && t.keywords.trim().toLowerCase() !== HELP_END);
  const firstMatch = (q: string) => topics.find((t) => ljnsame(q, t.keywords));
  const rows: HelpIndexRow[] = [];
  for (const t of topics) {
    const words = t.keywords.split(/\s+/).filter(Boolean);
    const query = words.map((_w, i) => words.slice(0, i + 1).join(" ")).find((w) => firstMatch(w) === t);
    if (!query) continue;
    rows.push({ query, keywords: t.keywords.trim(), text: menuHelpText(gameData, query) });
  }
  return rows;
}

/**
 * SYS-platform-beta/picker-native-views: the list a realm view prints, as data, for the picker's page tables. The same selection
 * and order as `menuText`; help has none (its text is the page). Gangs with none listed: none (the text's one line says so).
 */
export function menuRows(view: MenuView, world: WorldState, gameData: GameData, playerDb: PlayerDatabase): MenuRows | undefined {
  switch (view) {
    case "topten":
      return { view, rows: menuToptenRows(playerDb, world, gameData) };
    case "gangs": {
      const rows = topGangRows(world.gangs.inRecordOrder(), 10, sysopOptions.EXPTOPGANG);
      return rows.length === 0 ? undefined : { view, showExp: sysopOptions.EXPTOPGANG, rows };
    }
    case "who": {
      const players = [...world.allPlayers()];
      return { view, rows: whoEntries(players, classTitleOf(gameData)).map((e) => ({ word: e.word, level: e.level, name: e.name, title: e.title, gossipOff: e.gossipOff, gang: e.gang ?? "", edited: e.immortal, ...(e.bot ? { bot: e.bot } : {}) })) };
    }
    case "help":
      return undefined;
    case "helpindex":
      return { view, topics: helpIndexRows(gameData), classes: [...(gameData.classes?.values() ?? [])].map((c) => ({ id: c.id, name: c.name })), kindNames: kindNamesOf(currentFactTables()?.names) }; // SYS-platform-beta/world-kind-names-client: Help's class advice
  }
}
