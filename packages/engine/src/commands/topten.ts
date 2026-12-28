import { sysopOptions } from "../data/sysopOptions.js";
import { atol } from "../shared/scriptText.js";
import type { CommandHandler, CommandContext, CommandOutcome } from "./dispatch.js";
import type { PlayerDatabase } from "../data/database.js";
import type { WorldState } from "../world/state.js";
import type { GameData } from "../types/templates.js";
import { topGangsText } from "./toptenGangs.js";
import type { ToptenMenuRow } from "@lazarus/protocol/messages";
import { xpLexKey, xpPair, xpPairText, type XpPair } from "../player/xpPair.js";
import { labelledCell } from "./who.js";
import { dllf } from "../originals/text.js";
import { s16 } from "../util/int16.js";

// DLL _GENERATE_TOP_LIST: max 100 entries in the in-memory leaderboard array
const MAX_LEADERBOARD_ENTRIES = 100;

// DLL _DISPLAY_TOPTEN: default display count when no args given
const DEFAULT_DISPLAY_COUNT = 10;

// MAXTOP (= numopt(MAXTOP, 10, 3000), data/sysopOptions.ts, shipped 10): the display count
// of `top <class>` (`display_topten(maxtop, ...)`, which then filters THOSE first-N board entries by class) and the cap
// of `top N` for a non-sysop. The engine has no in-game sysop (D-016), so every `top N` is capped.

/** DLL SAMETO(short, long): case-insensitive "short is a prefix of long" (MajorBBS sameto()). */
export function sameTo(short: string, long: string): boolean {
  return long.toLowerCase().startsWith(short.toLowerCase());
}

/**
 * `atoi` as cmd_topten reads it: an `int` is 16 bits in the DLL (the decompile compares the low word with
 * MAXTOP), so `top 65536` is 0 and `top 40000` is negative.
 */
export function atoi16(s: string): number {
  return s16(atol(s));
}

/** DLL ATOL (one copy, `shared/scriptText.ts`). */
export { atol } from "../shared/scriptText.js";

export type ToptenAction =
  | { kind: "board"; count: number; classFilter: number }
  | { kind: "gangs"; count: number }
  | { kind: "none" }
  | { kind: "fallthrough" };

/**
 * DLL _CMD_TOPTEN argument dispatch. `words` = the arguments after
 * the verb, so MARGC = words.length + 1.
 *  - MARGC==1            -> board(10).
 *  - MARGC==2            -> first the BTV class scan: every class whose name has the arg as a case-
 *    insensitive PREFIX sets the filter (last match wins; scan order = class id ascending, assumed -- the
 *    BTV key is not visible in the decompile), THEN: filter set -> board(filter)
 *    else arg is a prefix of "gangs" (string) -> gang board; else ATOL(arg) > 0 -> board(N)
 *    ("top 0", "top zzz", "top -3" -> 0 returned -> the speech fallthrough, F-019).
 *  - MARGC==3            -> arg1 or arg2 a prefix of "gangs" -> gang board; else returns 1: handled, no output.
 *  - MARGC>=4            -> as MARGC==2 minus the class scan (filter stays 0).
 * `top N` above MAXTOP shows MAXTOP unless the player is a sysop (`uflags[usrnum].sysop`); the engine
 * has no in-game sysop (D-016), so the handler always passes `sysop = false`. The gang forms (SYS-topten/gangs)
 * carry their count: `TOPTEN GANGS` 10, `TOPTEN GANGS n` / `TOPTEN n GANGS` the same cap, n <= 0 -> "no gangs" message.
 */
export function parseToptenArgs(words: string[], classes: { id: number; name: string }[], sysop = false): ToptenAction {
  const margc = words.length + 1;
  if (margc === 1) return { kind: "board", count: DEFAULT_DISPLAY_COUNT, classFilter: 0 };
  if (margc === 3) {
    // the word after GANGS is the count (margv[1] a prefix of "gangs" wins; else margv[2] is, and margv[1] the count)
    const n = sameTo(words[0], "gangs") ? atoi16(words[1]) : sameTo(words[1], "gangs") ? atoi16(words[0]) : undefined;
    if (n === undefined) return { kind: "none" };
    return { kind: "gangs", count: n > sysopOptions.MAXTOP && !sysop ? sysopOptions.MAXTOP : n };
  }
  let classFilter = 0;
  if (margc === 2) {
    for (const c of [...classes].sort((a, b) => a.id - b.id)) {
      if (sameTo(words[0], c.name)) classFilter = c.id;
    }
  }
  if (classFilter !== 0) return { kind: "board", count: sysopOptions.MAXTOP, classFilter };
  if (sameTo(words[0], "gangs")) return { kind: "gangs", count: DEFAULT_DISPLAY_COUNT };
  const n = atoi16(words[0]);
  if (n > 0) return { kind: "board", count: Math.min(n > sysopOptions.MAXTOP && !sysop ? sysopOptions.MAXTOP : n, MAX_LEADERBOARD_ENTRIES), classFilter: 0 };
  return { kind: "fallthrough" };
}

export interface LeaderboardEntry {
  id: number;
  /** The login (WCCUSERS userid analogue): the equal-XP tiebreak key. */
  accountName: string;
  name: string;
  /** The DLL pair (exphi, explo): a split pair (player/xpPair.ts) ranks and prints as the pair. */
  xp: XpPair;
  classId: number;
  level: number;
  gender: 0 | 1;
  /** The record's immortal byte (+0x6EA): TOP marks the row EDITED. */
  edited: boolean;
  /** player+0x6b9 gang name ("" = none): the Gang/Guild column shows "None" for "" (:281). */
  gang: string;
  /** ADR-0031 d3 (owner s492: the board labels bots as `who` does): the name prints with " (bot)". */
  bot?: boolean;
}

// DLL generate_top_list builds a 100-entry array at module start and update_top_list patches it when a
// player's autocombat stops, so XP gained or lost outside a fight shows late. The engine rebuilds the board on every
// TOPTEN from the DB plus the online players (D-023, ADR-0015 update 2026-10-28). Sort = XP desc only (no kills key);
// On equal XP the later-read record takes the slot (generate_top_list walks WCCUSERS in userid key order), so
// ties rank by userid descending: oracle F-066 golden, Hmagegau above Hcritmys and Xpcln above Xpclm.
function buildLeaderboard(
  playerDb: PlayerDatabase,
  world: WorldState,
): LeaderboardEntry[] {
  const rows = playerDb.loadTopByXp();
  const onlinePlayers = new Map(
    world.allPlayers().map((p) => [p.id, p]),
  );

  const entries: LeaderboardEntry[] = [];
  for (const row of rows) {
    const online = onlinePlayers.get(row.id);
    // A character the sysop left out (PS_NOTOPTEN) has no entry (generate_top_list); the live record is current.
    if (online ? online.noTopten : row.no_topten !== 0) {
      onlinePlayers.delete(row.id);
      continue;
    }
    if (online) {
      entries.push({
        id: row.id,
        accountName: row.account_name,
        name: online.name,
        xp: xpPair(online),
        classId: online.classId,
        level: online.level,
        gender: online.gender,
        edited: online.immortal === true,
        gang: online.gang ?? "",
        bot: online.bot === true,
      });
      onlinePlayers.delete(row.id);
    } else {
      entries.push({
        id: row.id,
        accountName: row.account_name,
        name: row.name,
        xp: xpPair({ xp: row.xp, xpSplit: row.xp_split ?? undefined }),
        classId: row.class_id,
        level: row.level,
        gender: row.gender as 0 | 1,
        edited: (row.immortal ?? 0) !== 0,
        gang: row.gang ?? "",
        bot: (row.is_bot ?? 0) !== 0,
      });
    }
  }

  // Online players not yet saved to DB (brand new characters)
  for (const p of onlinePlayers.values()) {
    if (p.noTopten) continue;
    entries.push({
      id: p.id,
      accountName: "",
      name: p.name,
      xp: xpPair(p),
      classId: p.classId,
      level: p.level,
      gender: p.gender,
      edited: p.immortal === true,
      gang: p.gang ?? "",
      bot: p.bot === true,
    });
  }

  return rankLeaderboard(entries);
}

/**
 * The order generate_top_list leaves: experience pair desc (exphi, then explo, both unsigned), equal pairs by
 * userid desc (the later record of the key-0 walk takes the slot), at most 100. Driven s222 over 121 WCCUSERS records with split and
 * normalised pairs (commands/topten.drivenTrace.test.ts, SYS-stealth/xp-split-topten-driven).
 */
export function rankLeaderboard<T extends Pick<LeaderboardEntry, "id" | "accountName" | "xp">>(entries: T[]): T[] {
  const byUseridDesc = (a: T, b: T) =>
    b.accountName.toLowerCase() < a.accountName.toLowerCase() ? -1 : b.accountName.toLowerCase() > a.accountName.toLowerCase() ? 1 : b.id - a.id;
  return [...entries].sort((a, b) => xpLexKey(b.xp) - xpLexKey(a.xp) || byUseridDesc(a, b)).slice(0, MAX_LEADERBOARD_ENTRIES);
}

// DLL _DISPLAY_TOPTEN / _DISPLAY_NEXT_TOPTEN: renders header + entries.
// FORMAT re-verified byte-exact against the live oracle 2026-07-03 (headless
// MBBSEmu `topten`, ANSI-intact capture — F-066), superseding the pre-doctrine
// capture-24 guesses. Two real divergences the oracle exposed:
//   • the Name column shows the character's GIVEN + FAMILY name (player.name,
//     already "Given Family"), NOT name + class title — the leaderboard has no
//     title (oracle "Hmagegau Oak", "Testaroo Sisokys", not "... Mystic").
//   • the header is 0;33 (yellow, NON-bold), not 1;33 (bold).
// Topten is a NO-BACKGROUND color family (like `look`): the DLL does not carry
// the `;40` black bg that inventory/status/room use (colors.ts C.* set) — every
// SGR here is foreground-only. Column layout (each padEnd, then colored):
//   Rank(5) Name(22) Class(11) Gang/Guild(20) Experience(13), colors 31/32/35/33/32.
/**
 * One leaderboard row's cells, `_DISPLAY_NEXT_TOPTEN`, SYS-status-displays/column-layout. With the
 * experience column on (` = YNOPT(0x38)`, on in the oracle) the format is DS
 * `%s%3.3s. %s%-21.21s %s%-10.10s %s%-19.19s %s%-12.12s %s%-6.6s` (`%s` = colour escapes): rank right-justified 3 then
 * `. `, name cut at 21 + space, class 10 + space, gang 19 + space, experience 12 + space, then the magenta `%-6.6s` mark:
 * "EDITED" for a record whose +0x6EA immortal byte is set, else six blanks (update_edit / generate_top_list, live s213
 * raw bytes, fixtures/live/s213/hwarriorc-1.raw: `ESC[32m2000000000   ESC[35mEDITED`, `ESC[35m      ` on the rest; SYS-topten/trailing-cell).
 * The header is the same widths: `%-4.4s %-21.21s %-10.10s
 * %-19.19s %-12.12s %-6.6s`. The "Given Family" cell is `SPR("%s %s")`. The experience prints as `%lu` or
 * past 32 bits, `%lu%09lu` (the 64-bit XP print is SYS-status-displays/derived-values).
 */
export function toptenRowCells(rank: number, name: string, className: string, gang: string, xp: number | XpPair, edited = false, bot = false) {
  return {
    rank: `${String(rank).slice(0, 3).padStart(3)}. `,
    name: `${labelledCell(name, bot, 21)} `, // a bot's name ends in " (bot)" (ADR-0031 d3)
    cls: `${className.slice(0, 10).padEnd(10)} `,
    gang: `${gang.slice(0, 19).padEnd(19)} `,
    exp: `${(typeof xp === "number" ? String(xp) : xpPairText(xp)).slice(0, 12).padEnd(12)} `,
    edited: (edited ? "EDITED" : "").padEnd(6),
  };
}

/**
 * `display_only_topten`, the main menu's T:, the first ten entries of the board with
 * rank, name, class, gang and the EDITED mark, never the experience, all at once (no paging). The picker shows it (D-021). Each
 * colour is the ANSI half of the DLL's `ESC[[ansi|ascii]` wrapper; the column header
 * prints "Rank" as `%-3.3s`, so it reads "Ran". An entry with class 0 prints nothing.
 */
export function onlyToptenText(entries: Pick<LeaderboardEntry, "name" | "classId" | "gang" | "edited" | "bot">[], className: (id: number) => string): string {
  const RED = "\x1b[31m", GREEN = "\x1b[32m", MAGENTA = "\x1b[35m", BROWN = "\x1b[33m";
  const cell = (s: string, w: number) => s.slice(0, w).padEnd(w);
  let out = `\x1b[79D\x1b[K\x1b[0;33m${dllf("1160:257", "\x1b[37m").replace(/\r/g, "\n")}`;
  out += `${RED}${cell("Rank", 3)} ${GREEN}${cell("Name", 21)} ${MAGENTA}${cell("Class", 10)} ${BROWN}${cell("Gang/Guild", 19)} ${GREEN}${cell("", 6)}\n`;
  out += `\x1b[1;30m${"=-".repeat(30)}\n\x1b[0m`;
  for (const e of onlyToptenRows(entries, className)) {
    const rank = String(e.rank).slice(0, 3).padStart(3);
    out += `${RED}${rank}. ${GREEN}${labelledCell(e.name, e.bot, 21)} ${MAGENTA}${cell(e.className, 10)} ${BROWN}${cell(e.gang, 19)} ${GREEN}${cell(e.edited ? "EDITED" : "", 6)}\n`;
  }
  return out;
}

/**
 * The rows `display_only_topten` prints, as data (SYS-platform-beta/picker-native-views): the first ten entries, a class-0
 * entry skipped with its rank kept, "None" for no gang. The picker draws them as a page table; `onlyToptenText` prints them.
 */
export function onlyToptenRows(
  entries: Pick<LeaderboardEntry, "name" | "classId" | "gang" | "edited" | "bot">[],
  className: (id: number) => string,
): ToptenMenuRow[] {
  const rows: ToptenMenuRow[] = [];
  for (const [i, e] of entries.slice(0, 10).entries()) {
    if (e.classId === 0) continue;
    rows.push({ rank: i + 1, name: e.name, className: className(e.classId), gang: e.gang !== "" ? e.gang : "None", edited: e.edited, ...(e.bot ? { bot: true as const } : {}) });
  }
  return rows;
}

/** The menu's top-ten board as data. */
export function menuToptenRows(playerDb: PlayerDatabase, world: WorldState, gameData: GameData): ToptenMenuRow[] {
  return onlyToptenRows(buildLeaderboard(playerDb, world), (id) => gameData.classes.get(id)?.name ?? "Unknown");
}

/** The board the menu's T reads (the same build as TOPTEN, D-023). */
export function menuTopten(playerDb: PlayerDatabase, world: WorldState, gameData: GameData): string {
  return onlyToptenText(buildLeaderboard(playerDb, world), (id) => gameData.classes.get(id)?.name ?? "Unknown");
}

/** MSG option EXPINTEN (0x38, `_RELOAD__WCCMMUD` -> DS): line, YES as shipped. */
function expinten(ctx: CommandContext): boolean {
  return sysopOptions.EXPINTEN;
}

function displayTopten(
  ctx: CommandContext,
  entries: LeaderboardEntry[],
  count: number,
  classFilter = 0,
): void {
  // _DISPLAY_TOPTEN clamps the count to the board size, then _DISPLAY_NEXT_TOPTEN walks the first `count`
  // entries one per tick; with a class filter set it prints only matching entries, numbering them from a
  // separate per-channel counter (state+10, starts at 1) instead of the board index.
  const window = entries.slice(0, count);
  const display = classFilter === 0 ? window : window.filter((e) => e.classId === classFilter);
  const lines: string[] = [];

  // Header (yellow, non-bold) + underline separator (white). Both no-bg. len 23.
  const [title, rule] = dllf("1160:445", "").split("\r");
  lines.push(`\x1b[0;33m${title}\x1b[0m`);
  lines.push(`\x1b[0;37m${rule}\x1b[0m`);
  lines.push("");
  // Column header (per-column colors) + bold-black sub-separator (len 77).
  // Class-filter mode: _DISPLAY_TOPTEN first prints PRF("%sClass", red) (guarded by the per-channel
  // filter word), with no newline, so the oracle shows "ClassRank Name ..." (captured, n4a-topten `top warrior`).
  const filterTag = classFilter !== 0 ? `\x1b[0;31mClass` : "";
  // Without the Experience column (EXPINTEN off) the title row ends at Gang/Guild and the rule is 75 wide, not 77.
  const expColumn = expinten(ctx);
  lines.push(
    `${filterTag}\x1b[0;31mRank \x1b[0;32m${"Name".padEnd(22)}\x1b[0;35m${"Class".padEnd(11)}\x1b[0;33m${"Gang/Guild".padEnd(20)}` +
      (expColumn ? `\x1b[0;32m${"Experience".padEnd(13)}\x1b[0;35m${"".padEnd(6)}\x1b[0m` : `\x1b[0;32m${"".padEnd(6)}\x1b[0m`),
  );
  lines.push(`\x1b[1;30m${"=-".repeat(expColumn ? 38 : 37)}=\x1b[0m`);

  // Empty board / no filter match: _DISPLAY_TOPTEN still calls _DISPLAY_NEXT_TOPTEN once; with no entry (or a
  // class-id/filter mismatch) it prints nothing -- no "empty board" message exists in the DLL (the former
  // " No players on the leaderboard." line was unsourced). Header + column header + separator only.
  for (let i = 0; i < display.length; i++) {
    const e = display[i];
    const cls = ctx.gameData.classes.get(e.classId);
    const className = cls?.name ?? "Unknown";

    // "  1. Hmagegau Oak          Mage       None                1000000"
    // Name = e.name (already "Given Family"); Gang = the player's gang name, "None" for a player without one
    // (display_next_topten, SYS-topten/gangs). The DLL copies the name into topten when the board is generated and
    // when update_top_list runs, so a JOIN / LEAVE shows late there; the engine rebuilds the board per command (D-023).
    // filtered boards number only the shown rows (state+10)
    const c = toptenRowCells(i + 1, e.name, className, e.gang !== "" ? e.gang : "None", e.xp, e.edited, e.bot);
    lines.push(
      `\x1b[0;31m${c.rank}\x1b[0;32m${c.name}\x1b[0;35m${c.cls}\x1b[0;33m${c.gang}` +
        (expColumn ? `\x1b[0;32m${c.exp}\x1b[0;35m${c.edited}\x1b[0m` : `\x1b[0m`),
    );
  }

  ctx.send(lines.join("\n"));
}

// DLL _CMD_TOPTEN (843 bytes): see parseToptenArgs for the full dispatch. The gang board is toptenGangs.ts (SYS-topten/gangs).
export function createToptenHandler(playerDb: PlayerDatabase): CommandHandler {
  return {
    name: "topten",
    priority: 10,
    execute(ctx: CommandContext): void | CommandOutcome {
      const words = (ctx.args ?? "").split(/\s+/).filter(Boolean);
      const classes = [...ctx.gameData.classes.values()].map((c) => ({ id: c.id, name: c.name }));
      const action = parseToptenArgs(words, classes);
      switch (action.kind) {
        case "fallthrough":
          return { fallthrough: true };
        case "none":
          return;
        case "gangs":
          // display_top_gangs (SYS-topten/gangs). No in-game sysop or debug flag (D-016): the exp column is EXPTOPGANG alone.
          ctx.send(topGangsText(ctx.world.gangs.inRecordOrder(), action.count, sysopOptions.EXPTOPGANG));
          return;
        case "board": {
          const entries = buildLeaderboard(playerDb, ctx.world);
          displayTopten(ctx, entries, action.count, action.classFilter);
        }
      }
    },
  };
}
