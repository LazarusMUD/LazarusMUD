import type { GangMenuRow } from "@lazarus/protocol/messages";
import { GF_DISBANDED, GF_HIDDEN, GF_OVERFLOW, type GangRecord } from "../world/gangs.js";
import { dllLine, dllf } from "../originals/text.js";

/**
 * SYS-topten/gangs -- the TOPTEN GANGS list: `display_top_gangs`, its heading `display_top_gang_header` and its line
 * `display_a_top_gang` (:380). Pure: the caller hands over the gang records in record (creation) order and the
 * two switches that gate the experience column.
 */

/** TOPGANGSCAN: the most gang records `display_top_gangs` looks at, shown or not. */
export const TOPGANGSCAN = 200;

/** `ncedat(int packed)`: a packed DOS date as DD/MM/YY (MBBSEmu `Majorbbs.ncedat`; the live format is checked by SYS-topten/gangs). */
export function ncedat(packed: number): string {
  const day = packed & 0x1f;
  const month = (packed >> 5) & 0x0f;
  const year = (((packed >> 9) & 0x7f) + 1980) % 100;
  const two = (n: number) => String(n).padStart(2, "0");
  return `${two(day)}/${two(month)}/${two(year)}`;
}

// ANSI_*: the if-ANSI strings' ANSI half.
const CLRLINE = "\x1b[79D\x1b[K";
const BROWN = "\x1b[0;33m";
const FGGREY = "\x1b[37m";
const FGRED = "\x1b[31m";
const FGGREEN = "\x1b[32m";
const FGMAGENTA = "\x1b[35m";
const FGBROWN = "\x1b[33m";
const DKGREY = "\x1b[1;30m";
const RESET = "\x1b[0m";

/** `%-N.Ns`: cut at N, left-justified in N. */
const left = (s: string, n: number) => s.slice(0, n).padEnd(n);
/** `%N.Ns`: cut at N, right-justified in N. */
const right = (s: string, n: number) => s.slice(0, n).padStart(n);

/** `display_top_gang_header`: lines joined by "\n" (the DLL's "\r"). */
export function topGangHeader(showExp: boolean): string {
  return [
    // is the title, the grey rule and the blank line as one string ("\r" between, the last one dropped here).
    `${CLRLINE}${BROWN}${dllf("1160:59e", FGGREY).slice(0, -1).replace(/\r/g, "\n")}`,
    `${FGRED}Rank ${FGGREEN}${left("Gangname", 19)} ${FGMAGENTA}${left("Leader", 11)} ${FGBROWN}${right("Members", 7)} ${FGGREEN}Created` +
      (showExp ? `      ${FGBROWN}Exp` : ""),
    `${DKGREY}${"=-".repeat(36)}`,
    RESET,
  ].join("\n");
}

/** `display_a_top_gang`: one gang's line(s); the overflow lines only with the experience column. */
export function topGangLine(g: GangRecord, rank: number, showExp: boolean): string {
  let s =
    `${FGRED}${right(String(rank), 3)}. ${FGGREEN}${left(g.name, 19)} ${FGMAGENTA}${left(g.leader, 11)} ` +
    `${FGBROWN}${right(String(g.members), 4)}    ${FGGREEN}${ncedat(g.created)}`;
  if (showExp) {
    s += `    ${FGBROWN}${g.exp >>> 0}`;
    if (g.flags & GF_OVERFLOW) {
      if (g.overflows !== 0) s += `\n${" ".repeat(58)}(${g.overflows + 1} times)`;
      s += `\n${" ".repeat(58)}+${g.overexp >>> 0}`;
    }
  }
  return s;
}

/**
 * `display_top_gangs(count)`: up to `count` gangs, DISBANDED and HIDDEN skipped, looking at no more than TOPGANGSCAN records, in
 * key 1 order = experience DESCENDING (WCCGANGS key 1, struct gang +0x028). `recordOrder` is key 1's duplicate-chain order
 * (GangStore.inRecordOrder: creation order, a gang moved last when its experience changed; SYS-gangs/btrieve-dup-update-order): equal
 * experience keeps it (a stable sort; the oracle cannot show the move, OR-010). The heading rides on the first line. Returns the one
 * message `tell_user` sends.
 */
export function topGangsText(recordOrder: readonly GangRecord[], count: number, showExp: boolean): string {
  const shown = topGangsShown(recordOrder, count);
  // the heading is not newline-terminated after its RESET: the first line follows it in the same message
  const out = shown.map((g, i) => (i === 0 ? topGangHeader(showExp) : "") + topGangLine(g, i + 1, showExp));
  return shown.length === 0 ? dllLine("1150:bc6") : out.join("\n");
}

/** The gangs `display_top_gangs(count)` lists, in rank order (the selection `topGangsText` prints). */
export function topGangsShown(recordOrder: readonly GangRecord[], count: number): GangRecord[] {
  const byExp = recordOrder.map((g, i) => ({ g, i })).sort((a, b) => (b.g.exp >>> 0) - (a.g.exp >>> 0) || a.i - b.i);
  const shown: GangRecord[] = [];
  let seen = 0;
  for (const { g } of byExp) {
    if (shown.length >= count || seen >= TOPGANGSCAN) break;
    seen++;
    if (g.flags & (GF_DISBANDED | GF_HIDDEN)) continue;
    shown.push(g);
  }
  return shown;
}

/** The listed gangs as data (SYS-platform-beta/picker-native-views): the fields `topGangLine` prints, overflow lines included. */
export function topGangRows(recordOrder: readonly GangRecord[], count: number, showExp: boolean): GangMenuRow[] {
  return topGangsShown(recordOrder, count).map((g, i) => {
    const row: GangMenuRow = { rank: i + 1, name: g.name, leader: g.leader, members: g.members, created: ncedat(g.created) };
    if (showExp) {
      row.exp = String(g.exp >>> 0);
      if (g.flags & GF_OVERFLOW) {
        if (g.overflows !== 0) row.times = g.overflows + 1;
        row.overexp = String(g.overexp >>> 0);
      }
    }
    return row;
  });
}
