import type { CommandHandler, CommandOutcome } from "./dispatch.js";
import type { Player } from "../types/player.js";
import type { GameData } from "../types/templates.js";
import { xpNeededSplit } from "../player/leveling.js";
import { C } from "./colors.js";
import { dllLine } from "../originals/text.js";
import { xpLexKey, xpPair, xpPairText, type XpPair } from "../player/xpPair.js";

/** The numbers `exp` prints; also pushed to the client's experience bar (net/protocol.ts `ExpMessage`). */
export interface ExpProgress {
  xp: number;
  level: number;
  /** Still needed for the next level. */
  needed: number;
  /** The next level's total. */
  total: number;
  percent: number;
}

/**
 * The `exp` push (SYS-platform-beta/party-level-trip): `banked` = the levels the experience covers above the current one,
 * untrained. The loop runner trains after X of them and never sits at the XTRALVL gate (`experienceAwardRefused`). The
 * player can work it out from their own experience and the class and race exp tables, so it reveals nothing (ADR-0021).
 */
export interface ExpPush extends ExpProgress {
  banked: number;
}

const BILLION = 1_000_000_000;

/**
 * The EXP percentage (`calc_exp_percent`): an approximation for display.
 * Both experience totals are kept as (billions, remainder); each is squeezed into one 32-bit value by
 * dropping low digits, with the scale picked from the size of the player's billions, and "need" counted
 * in a unit 100 times larger so the quotient is already a percentage. The quirks are vanilla: from 11
 * billion up the need scale does not keep the 100x rule, the enormous-billions case tests need_lo, and
 * under a million the remainder alone is used. Driven: exp.drivenTrace.test.ts.
 */
export function expPercent(haveHi: number, haveLo: number, needHi: number, needLo: number): number {
  let have: number;
  let divisor: number;
  let mult: number;
  if (haveHi >= 1 && haveHi <= 10) {
    [divisor, mult] = [10_000, 100_000];
    have = (haveLo > 100 ? Math.floor(haveLo / 100) : 0) + haveHi * 10_000_000;
  } else if (haveHi >= 11 && haveHi <= 100) {
    [divisor, mult] = [100_000, 1_000_000];
    have = (haveLo >= 1000 ? Math.floor(haveLo / 1000) : 0) + haveHi * 1_000_000;
  } else if (haveHi >= 101 && haveHi <= 1000) {
    [divisor, mult] = [1_000_000, 10_000];
    have = (haveLo >= 10_000 ? Math.floor(haveLo / 10_000) : 0) + haveHi * 100_000;
  } else if (haveHi >= 10_000_000 && needLo < 100_000) {
    [divisor, mult] = [1_000_000, 100_000];
    have = (haveLo !== 0 ? Math.floor(haveLo / 10_000) : 0) + haveHi * 100_000;
  } else if (haveLo > 999_999) {
    [divisor, mult] = [10_000, 1];
    have = Math.floor(haveLo / 100);
  } else {
    [divisor, mult] = [100, 1];
    have = haveLo;
  }
  have %= 0x1_0000_0000; // unsigned long
  const need = needHi >= 1 && needHi <= 1000
    ? (Math.floor(needLo / divisor) + needHi * mult) % 0x1_0000_0000
    : Math.floor(needLo / divisor);
  return Math.floor(have / (need <= 0 ? 1 : need));
}

/**
 * `_CMD_EXPERIENCE`'s next-level total as (billions, remainder), AFTER its in-place borrow (cmd_experience
 * ): a player below the total's billions whose remainder is above the total's takes a billion off
 * the total's billions and adds it to its remainder (10 digits). The percent and the printed total use that pair.
 */
function borrowedNeed(have: XpPair, need: XpPair): [number, number] {
  if (have.billions < need.billions && have.remainder > need.remainder) return [need.billions - 1, need.remainder + BILLION];
  return [need.billions, need.remainder];
}

/**
 * The shown "needed": `leftbil = need.bil - plr.bil`, `leftrem = (long)(need.rem - plr.rem)`; a negative
 * remainder borrows a billion from leftbil, and a negative leftbil shows (0, 0). On a split pair (player/xpPair.ts) the
 * remainder can still be ten digits.
 */
function leftPair(have: XpPair, nb: number, nr: number): [number, number] {
  let leftbil = nb - have.billions;
  let leftrem = (nr - have.remainder) | 0; // unsigned long difference stored in a long
  if (leftrem < 0) {
    leftbil -= 1;
    leftrem = (nr + BILLION - have.remainder) | 0;
  }
  if (leftbil < 0) return [0, 0];
  return [leftbil, leftrem];
}

/** SPR 0x758 (`%ld`) without billions, else 0x3021 (`%ld%09ld`): a borrowed 10-digit remainder prints as is. */
const splitText = (b: number, r: number): string => xpPairText({ billions: b, remainder: r });

interface ExpLine extends ExpProgress { totalText: string; xpText: string; neededText: string }

/** Null when the player's race or class is missing from the data. */
function expLine(p: Player, gameData: GameData): ExpLine | null {
  const race = gameData.races.get(p.raceId);
  const cls = gameData.classes.get(p.classId);
  if (!race || !cls) return null;
  const expTable = cls.expModifier + 100 + race.expModifier;
  // `_NEW_CALC_EXP_NEEDED(level)` is the next level's total; it answers level 0 as level 1 (driven).
  const need = xpNeededSplit(Math.max(p.level, 1) + 1, expTable);
  const total = need.billions * BILLION + need.remainder;
  const have = xpPair(p); // the DLL pair: split after a quest-131 take-back (SYS-stealth/convert-abilities-xp-split)
  const [nb, nr] = borrowedNeed(have, need);
  const [lb, lr] = leftPair(have, nb, nr);
  return {
    xp: p.xp,
    level: p.level,
    needed: lb * BILLION + lr,
    total,
    percent: expPercent(have.billions, have.remainder, nb, nr),
    totalText: splitText(nb, nr),
    xpText: xpPairText(have),
    neededText: splitText(lb, lr),
  };
}

/** Null when the player's race or class is missing from the data. */
export function expProgress(p: Player, gameData: GameData): ExpPush | null {
  const e = expLine(p, gameData);
  if (!e) return null;
  const { totalText: _shown, xpText: _x, neededText: _n, ...progress } = e;
  return { ...progress, banked: levelsBanked(p, gameData) };
}

/** Untrained levels the experience covers: n while xp reaches level + n's total (a quest award can pass the gate's cap). */
export function levelsBanked(p: Player, gameData: GameData): number {
  const race = gameData.races.get(p.raceId);
  const cls = gameData.classes.get(p.classId);
  if (!race || !cls) return 0;
  const expTable = cls.expModifier + 100 + race.expModifier;
  const have = xpLexKey(xpPair(p));
  const from = Math.max(p.level, 1);
  let n = 0;
  while (n < 255 && have >= xpLexKey(xpNeededSplit(from + n + 1, expTable))) n++;
  return n;
}

export const expCommand: CommandHandler = {
  name: "exp",
  priority: 10,
  execute(ctx): void | CommandOutcome {
    // _CMD_EXPERIENCE: `1 < _MARGC` → return 0 (not handled) → the raw input is spoken
    // (oracle n4a-exp: `exp zzz` → You say "exp zzz").
    if (ctx.args.trim().length > 0) return { fallthrough: true };
    const e = expLine(ctx.player, ctx.gameData);
    if (!e) {
      ctx.send("Error: missing race or class data.");
      return;
    }

    // Color (oracle newhaven-entrance-exp): green labels, cyan values — both
    // no background (`32`/`36`, NOT the `;40` backgrounded gameplay set).
    // The colour precedes the space before `Exp needed` (driven, exp.drivenTrace.test.ts).
    // The first label is `ESC[0;32m` (live raw, hclrtmp 2026-10-17): its reset clears the command's PRF residue.
    // (the `%d` percent form; is its `%s` twin): every colour is one of its `%s` arguments.
    ctx.send(dllLine("11b8:2f52", "\x1b[0;32m", C.cyanNb, e.xpText, C.greenNb, C.cyanNb, e.level, C.greenNb, C.cyanNb, e.neededText, e.totalText, e.percent));
  },
};
