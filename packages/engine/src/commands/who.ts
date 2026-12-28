import type { CommandHandler } from "./dispatch.js";
import { storedTitle } from "../player/titles.js";
import { getLegalLevel } from "./equip.js";
import { dll, dllLine } from "../originals/text.js";
import { isLawful } from "../player/lawful.js";
import type { GameData } from "../types/templates.js";
import type { Player } from "../types/player.js";

/**
 * WHO / SCAN (DLL index 0x3a: SC, SCA, WHO, SCAN) → `display_scan_of_users(0)` (
 * ), ordinary (non-sysop) viewer. F-137, F-138.
 *
 * Oracle 2026-09-26 (`MS_SCRIPT=who _multisession.probe.ts`, 2 and 8 players online;
 * fixtures/multisession/who*.json):
 *
 *            Current Adventurers
 *            ===================
 *
 *      Seedy Hclrtmp Oak                   -  Apprentice
 *            Hdrutmp Oak                   -  Apprentice
 *     Outlaw Hwarriorc Oakenshieldsonmore  -  Apprentice  EDITED
 *
 * - Header: / verbatim.
 * - Rows are ALPHABETICAL (login order differed); every player in the game, the viewer included.
 * - Column 1: the `_GET_LEGAL_LEVEL` word right-justified in 8 (`%8.8s`), blank for Neutral.
 *   Words = the … table in index order; each of the 8 confirmed live at one evil value
 *   per bucket (35 Seedy, 45 Outlaw, 100 Criminal, 150 Villain, 250 FIEND, -100 Good, -250 Saint).
 * - Column 2: "Given Family" ("%s %s") padded to the LONGEST listed name (13 with
 *   two short names, 28 with an 18-char family name), then "  -  " and the class title.
 * - "EDITED" marks a record with the immortal byte set (player+0x6ea, `Player.immortal`) and " of <gang>" a gang
 *   member (player+0x6b9, `Player.gang`; SYS-gangs/who-gang-column).
 * - Lawful override (:38960, :39013): when the legal level is NOT Neutral and the player is lawful
 *   (player+0x53e == 0xf6 && ENABLAWF), the word is "Lawful" instead of the table word. A
 *   lawful player whose evil points sit in the Neutral band (-50..29) still prints blank. Live 2026-10-04
 *   (fixtures/lawful/lawful-flag.json): "  Lawful Hlawyes Oak  -  Apprentice" at evil -51.
 * Colours, blank lines, the gossip-off "x", the name column's bounds and EDITED: driven s207
 * (fixtures/driven/strings/who-rows.json, 62 cases, `whoRows.drivenTrace.test.ts`; SYS-status-displays/who-residuals).
 * The heading is yellow, the rule dark grey and followed by a blank line, colours reset before the first row; the list
 * ends with a blank line (the live normaliser drops blank lines; aplusprefs.json step 19's raw bytes keep them).
 * Sysop modes 1/2 (user-id table, evil timers) belong to the admin console (ADR-0021), and the kernel's INVISB channel
 * flag (hidden users, line) is a Worldgroup service the engine does not have
 * (no-finding: host/admin layer under ADR-0021; a player is always listed to himself, so the empty line is unreachable).
 */
/**
 * legalnames as the DLL holds it, the 11a0 table in legal-level order: Neutral then the seven words
 * read from the world's text (client-matchers-example-world: the client reads the same ids, role `whoWords`).
 */
const LEGAL_WORD_IDS = ["11a0:cf", "11a0:d7", "11a0:dd", "11a0:e4", "11a0:ed", "11a0:f5", "11a0:fb", "11a0:100"] as const;
/** The fantasy rows' word for a legal level: blank for Neutral. */
const legalWord = (level: number): string => (level === 0 ? "" : level in LEGAL_WORD_IDS ? dll(LEGAL_WORD_IDS[level]!) : "");
/** The technical rows print the Neutral entry too. */
const legalWordTechnical = (level: number): string => (level in LEGAL_WORD_IDS ? dll(LEGAL_WORD_IDS[level]!) : "");
/** legalcolors: the reputation word's colour per legal level. */
const LEGAL_COLOURS = ["36", "37", "31", "33", "1;33", "1;31", "1;37", "1;37"];
/** rebuild_user_list: the fantasy name column is never narrower than 5 nor wider than 29. */
const MIN_NAME_COLUMN = 5;
const MAX_NAME_COLUMN = 29;
const sgr = (code: string | number) => `\x1b[${code}m`;
/** `%-w.ws`: padded to w and cut at w (Borland printf; OR-007: the oracle's MBBSEmu ignored the cut until 2026-11-01). */
const fit = (text: string, w: number) => text.slice(0, w).padEnd(w);

/** The `"%s %s"` first + last name: a blank family name leaves the joining space (the engine then stores "Given" alone). */
export function whoName(p: Pick<Player, "name">): string {
  return p.name.includes(" ") ? p.name : `${p.name} `;
}

/** ADR-0031 decision 3 (D-035, SYS-platform-beta/bots-label): what follows a bot's name in the lists. Not vanilla. */
export const BOT_LABEL = " (bot)";

/**
 * A name cell `w` wide: `text` padded and cut at `w` (`%-w.ws`), with a bot's BOT_LABEL after it. The label is part of the
 * cell (the columns after it stay aligned) and is never the part cut: a name too long for the cell loses its end instead.
 */
export function labelledCell(text: string, bot: boolean | undefined, w: number): string {
  return bot ? `${text.slice(0, Math.max(0, w - BOT_LABEL.length))}${BOT_LABEL}`.padEnd(w) : fit(text, w);
}

/**
 * maxnamelen (rebuild_user_list): the longest listed "First Last", at least 5, at most 29. A bot's name counts
 * with its BOT_LABEL (ADR-0031 d3), so the column fits it; with no bot online the width is vanilla's.
 */
export function whoNameWidth(players: Iterable<Pick<Player, "name" | "bot">>): number {
  return Math.min(MAX_NAME_COLUMN, Math.max(MIN_NAME_COLUMN, ...[...players].map((p) => whoName(p).length + (p.bot ? BOT_LABEL.length : 0))));
}

/** The class title a row prints (the DLL reads player.title, kept by the title table: SYS-status-displays/title-table). */
export function classTitleOf(gameData: GameData): (p: Player) => string {
  return (p) => storedTitle(p, gameData);
}

export interface WhoEntry {
  /** The reputation word, "" for neutral (fantasy list). */
  word: string;
  /** The player's name (the row prints `whoName` of it). */
  name: string;
  title: string;
  /** get_legal_level: picks the word's colour. */
  level: number;
  gossipOff: boolean;
  immortal: boolean;
  /** player.gang ("" = none): the fantasy row adds " of <gang>" in brown. */
  gang?: string;
  /** ADR-0031 d3: a bot (Player.bot); the row prints BOT_LABEL after the name. Absent for a player. */
  bot?: true;
}

/**
 * One `who` row's parts in list order. The standard `who` prints these; SYS-platform-beta/who-autorefresh sends
 * word / name / title to the Adventurers panel. Byte order, as `who`.
 */
export function whoEntries(players: Iterable<Player>, titleOf: (p: Player) => string): WhoEntry[] {
  return [...players]
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((p) => {
      const level = getLegalLevel(p.evilPoints);
      return {
        word: level !== 0 && isLawful(p) ? dll("1160:2188") : legalWord(level),
        name: p.name,
        title: titleOf(p),
        level,
        gossipOff: !!p.gossipOff,
        immortal: !!p.immortal,
        gang: p.gang ?? "",
        ...(p.bot ? { bot: true as const } : {}),
      };
    });
}

/**
 * One fantasy-style `who` row: the reputation word in its legalcolors colour, right-justified
 * and cut at 8 (no colour, only blanks, for neutral), a space, the green name cell (`%-*.*s` to `nameWidth`), two
 * spaces, "x" when gossip is off else "-", two spaces, the magenta title, then green and a blank; a gang member then gets
 * " of " and the brown gang name (`%s`, uncut) and a blank; then a blank, grey and "EDITED" or a blank.
 * Driven: who-rows.json `Wf-*` (the gang cases included); live (colour stripped): fixtures/multisession/who*.json.
 * A bot's cell ends in BOT_LABEL (ADR-0031 d3, `labelledCell`); no bot online, no change.
 */
export function whoRow(e: Pick<WhoEntry, "word" | "name" | "title"> & Partial<WhoEntry>, nameWidth: number): string {
  const head = e.word ? `${sgr(LEGAL_COLOURS[e.level ?? 0]!)}${e.word.slice(0, 8).padStart(8)} ` : `${" ".repeat(8)} `;
  const cell = labelledCell(whoName(e), e.bot, nameWidth);
  const gang = e.gang ? ` of ${sgr(33)}${e.gang}` : "";
  return `${head}${sgr("0;32")}${cell}  ${e.gossipOff ? "x" : "-"}  ${sgr(35)}${e.title}${sgr(32)} ${gang} ${sgr(37)}${e.immortal ? "EDITED" : " "}`;
}

/** The fantasy list (mode 0, heading): heading, rule, a blank line, the rows, a closing blank line. */
export function whoLines(entries: WhoEntry[], nameWidth: number): string[] {
  const lines = [`${sgr("1;33")}${dllLine("1160:20c4")}`, `${sgr("1;30")}${dll("1160:20e2").split("\r")[0]}`, ""]; // the rule, then its blank line
  entries.forEach((e, i) => lines.push(`${i === 0 ? sgr(0) : ""}${whoRow(e, nameWidth)}`));
  lines.push("");
  return lines;
}

/**
 * SET STYLE TECHNICAL (the VIEWER's settings PS_TECHNICAL 0x0800 at +0x6ed; heading, 4376-4394 rows)
 * a column list instead of the fantasy list. Header `%-15.15s %-20.20s   %-10.10s %-19.19s %-6.6s` (magenta Title, green
 * Name, cyan Reputation, brown Gang/Guild, grey), the dark-grey rule, a colour reset; rows: magenta title (15), green
 * name (20), "g" / "a" for gossip / auction off, the reputation word in its legalcolors[] colour (Neutral spelled out;
 * "Lawful" for a lawful player whenever ENABLAWF is on, with no legal-level test), brown gang (`%-19.19s`, "None" when gangless
 * SYS-gangs/who-gang-column), grey EDITED or blanks. No user count for a non-sysop viewer: a closing blank line.
 * Driven: who-rows.json `Wt-*`; live: aplusprefs.json step 19.
 */
export function technicalWhoLines(players: Player[], titleOf: (p: Player) => string): string[] {
  const lines = [
    `${sgr(35)}${fit("Title", 15)} ${sgr(32)}${fit("Name", 20)}   ${sgr(36)}${fit("Reputation", 10)} ${sgr(33)}${fit("Gang/Guild", 19)} ${sgr(37)}${fit("", 6)}`,
    `${sgr("1;30")}${"=-".repeat(35)}=`,
  ];
  let first = true;
  for (const p of players) {
    const level = getLegalLevel(p.evilPoints);
    // Lawful word:, the same string as the fantasy row (decompile :39013, the branch that writes the g/a flags).
    const word = isLawful(p) ? dll("1160:2188") : legalWordTechnical(level);
    const title = titleOf(p);
    const g = p.gossipOff ? "g" : " ";
    const a = p.auctionOff ? "a" : " ";
    lines.push(
      `${first ? sgr(0) : ""}${sgr(35)}${fit(title, 15)} ${sgr(32)}${labelledCell(whoName(p), p.bot, 20)}${g}${a} ${sgr(LEGAL_COLOURS[level]!)}${fit(word, 10)} ${sgr("0;33")}${fit(p.gang || "None", 19)} ${sgr(37)}${fit(p.immortal ? "EDITED" : " ", 6)}`,
    );
    first = false;
  }
  lines.push("");
  return lines;
}

export const whoCommand: CommandHandler = {
  name: "who",
  priority: 10,
  execute(ctx) {
    // case 0x3a: only `_MARGC == 1` displays; any argument jumps to caseD_a → unparsed-input
    // fallback, i.e. speech (`who bob` → You say "who bob").
    if (ctx.args.trim().length > 0) return { fallthrough: true };
    const players = [...ctx.world.allPlayers()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)); // byte order, not locale
    const titleOf = classTitleOf(ctx.gameData);
    if (ctx.player.technicalStyle) return void ctx.send(technicalWhoLines(players, titleOf).join("\n"));
    ctx.send(whoLines(whoEntries(players, titleOf), whoNameWidth(players)).join("\n"));
  },
};
