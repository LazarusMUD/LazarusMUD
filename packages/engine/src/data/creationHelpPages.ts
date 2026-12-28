/**
 * The race and class help pages, read for the creation wizard's cards (SYS-platform-beta/creation-race-abilities).
 *
 * Vanilla's race and class prompts take `? <name>` (recovered source race prompt, :4666 class prompt)
 * `help_text(margv[1])` prints the first WCCMMHLP.MSG topic whose topic string `ljnsame()`s the name (commands/help.ts). Those
 * pages are the only place the game names a race's or class's abilities to a player:
 * - a race page is an ANSI box: a title row (name, EXP), the lore, then a Statistics column, an **Abilities** column (one short
 *   name per row, some signed, "None." for a race with none) and the rest of the lore in a third column;
 * - a class page is a box with the lore, an "HP/Level: ... Magic: ..." row and a closing `Abilities: a, b, c.` line.
 * The wizard shows the Abilities words and the lore exactly as the page prints them (owner s433); the parser only strips the colour
 * codes and the box. A page it cannot read gives nothing (the wizard then shows only its own summary).
 * `abilnames` is a sysop debug table, never shown to a player, and is not used here.
 */
import { contentEpoch } from "./contentEpoch.js";
import type { GameData, HelpTopic } from "../types/templates.js";
import { ljnsame } from "../commands/items.js";

export interface CreationHelpPage {
  /** The Abilities words as the page prints them, one entry per item ("Night Vision", "MagicRes+10", "None."). */
  abilities?: string[];
  /** The footnote an asterisked item points to, as printed under the column ("*read text"). */
  abilitiesNote?: string;
  /** The page's lore, word for word; paragraphs (a blank row inside the box) are split by a blank line. */
  lore?: string;
}

/** Box-drawing characters (U+2500-U+257F): the page's frame, never part of its words. */
const BOX = /[─-╿]+/;

/** The page as plain text rows: `ESC[nC` (cursor forward) becomes n blanks, every other escape goes, `%%` is a percent sign (prfmsg). */
export function plainRows(body: string): string[] {
  return body
    .replace(/\x1b\[(\d*)C/g, (_m, n: string) => " ".repeat(n === "" ? 1 : Number(n)))
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "")
    .replace(/%%/g, "%")
    .split(/\r?\n/);
}

/**
 * A row's cells: the text between the frame's vertical bars, trimmed. A run of frame characters is one divider, and the row's
 * outside edges are dropped, so "║ Willpower 30-100 ║   ║ magically ║" gives ["Willpower 30-100", "", "magically"] and
 * "╠════╗ they are tougher ║" gives ["they are tougher"]. A row with no frame gives [] (it is outside the box).
 */
export function rowCells(row: string): string[] {
  if (!BOX.test(row)) return [];
  const parts = row.split(BOX);
  // The text before the first divider and after the last is outside the box.
  return parts.slice(1, -1).map((p) => p.trim());
}

/** Join wrapped lore rows: a row ending in a letter's hyphen ("already-") runs on into the next word; a blank row starts a paragraph. */
function joinLore(rows: string[]): string | undefined {
  const paragraphs: string[] = [];
  let cur = "";
  for (const r of rows) {
    if (r === "") {
      if (cur !== "") paragraphs.push(cur);
      cur = "";
      continue;
    }
    if (cur === "") cur = r;
    else if (/[A-Za-z]-$/.test(cur) && !/--$/.test(cur)) cur += r;
    else cur += " " + r;
  }
  if (cur !== "") paragraphs.push(cur);
  return paragraphs.length > 0 ? paragraphs.join("\n\n") : undefined;
}

/** A race page: the Abilities column under the "Statistics  Abilities" header, plus every lore cell. */
export function parseRaceHelpPage(body: string): CreationHelpPage {
  const rows = plainRows(body).map(rowCells).filter((c) => c.length > 0);
  const headerAt = rows.findIndex((c) => /^Statistics\s+Abilities$/.test(c[0] ?? ""));
  if (headerAt < 0) return {};
  const lore: string[] = [];
  const abilities: string[] = [];
  const notes: string[] = [];
  rows.forEach((cells, i) => {
    if (i === headerAt) {
      if (cells.length >= 2) lore.push(cells[cells.length - 1]);
      return;
    }
    if (cells.length === 1) {
      // The title row (name + "EXP:") is the header, not lore; after the stats header a lone cell is the lore column.
      if (/\bEXP:/.test(cells[0])) return;
      lore.push(cells[0]);
      return;
    }
    if (i < headerAt) {
      lore.push(cells[cells.length - 1]);
      return;
    }
    // A stats row: Statistics | Abilities | lore. A cell that opens with "*" is the footnote to an item's asterisk ("See Hidden*").
    if (cells.length >= 3) {
      if (cells[1].startsWith("*")) notes.push(cells[1]);
      else if (cells[1] !== "") abilities.push(cells[1]);
      lore.push(cells[cells.length - 1]);
    } else {
      lore.push(cells[cells.length - 1]);
    }
  });
  const out: CreationHelpPage = {};
  if (abilities.length > 0) out.abilities = abilities;
  if (abilities.length > 0 && notes.length > 0) out.abilitiesNote = notes.join(" ");
  // Lore rows inside the stats section can be empty once the paragraph is done: drop the trailing blanks only.
  const text = joinLore(trimTrailingBlank(lore));
  if (text) out.lore = text;
  return out;
}

function trimTrailingBlank(rows: string[]): string[] {
  let end = rows.length;
  while (end > 0 && rows[end - 1] === "") end--;
  let start = 0;
  while (start < end && rows[start] === "") start++;
  return rows.slice(start, end);
}

/** A class page: the lore rows above the "HP/Level:" row, and the items of the `Abilities:` line (which may wrap). */
export function parseClassHelpPage(body: string): CreationHelpPage {
  const rows = plainRows(body).map(rowCells).filter((c) => c.length > 0);
  const out: CreationHelpPage = {};
  const statsAt = rows.findIndex((c) => /^HP\/Level:/.test(c[0] ?? ""));
  const abilAt = rows.findIndex((c) => /^Abilities:/.test(c[0] ?? ""));
  if (abilAt >= 0) {
    // The line and any rows that continue it before the box closes.
    let text = rows[abilAt][0].replace(/^Abilities:\s*/, "");
    for (let i = abilAt + 1; i < rows.length && rows[i].length === 1 && rows[i][0] !== ""; i++) text += " " + rows[i][0];
    const items = text.split(",").map((s) => s.trim()).filter((s) => s !== "");
    if (items.length > 0) out.abilities = items;
  }
  const loreEnd = statsAt >= 0 ? statsAt : abilAt;
  if (loreEnd > 0) {
    const lore = rows.slice(0, loreEnd).filter((c) => c.length === 1 && !/\bEXP:/.test(c[0])).map((c) => c[0]);
    const text = joinLore(trimTrailingBlank(lore));
    if (text) out.lore = text;
  }
  return out;
}

/** The page vanilla prints for `? <name>` at the race / class prompt: the first topic (file order) whose string `ljnsame()`s the name. */
export function findHelpTopic(topics: readonly HelpTopic[], name: string): HelpTopic | undefined {
  return topics.find((t) => t.keywords !== "__index__" && ljnsame(name, t.keywords));
}

export interface CreationHelp {
  races: Map<number, CreationHelpPage>;
  classes: Map<number, CreationHelpPage>;
}

const cache = new WeakMap<GameData, { epoch: number; help: CreationHelp }>();

/** Every race's and class's page, read once per loaded data set. A race / class with no page (or one that does not parse) has no entry. */
export function creationHelp(gameData: GameData): CreationHelp {
  const hit = cache.get(gameData);
  if (hit && hit.epoch === contentEpoch()) return hit.help; // a publish (data/contentEpoch.ts) may have changed a race, class or page
  const topics = gameData.helpTopics ?? [];
  const races = new Map<number, CreationHelpPage>();
  const classes = new Map<number, CreationHelpPage>();
  for (const [, race] of gameData.races) {
    const t = findHelpTopic(topics, race.name);
    const page = t ? parseRaceHelpPage(t.body) : {};
    if (page.abilities || page.lore) races.set(race.id, page);
  }
  for (const [, cls] of gameData.classes) {
    const t = findHelpTopic(topics, cls.name);
    const page = t ? parseClassHelpPage(t.body) : {};
    if (page.abilities || page.lore) classes.set(cls.id, page);
  }
  const help = { races, classes };
  cache.set(gameData, { epoch: contentEpoch(), help });
  return help;
}
