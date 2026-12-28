/**
 * SYS-platform-beta/admin-set-character: the operator's `admin set <account> exp|level|lives|coins ...`, so a tester can skip
 * ahead (owner 2026-10-23). An operator tool, not a game command: it prints nothing in the game, and the pacing of every
 * other character stays vanilla.
 *
 *   exp <n>                   the experience total
 *   level <n>                 up: each level's gains as training gives them (HP roll, character points, lives, kai powers;
 *                             no cost, no trainer), and the experience raised to the level's threshold when below it;
 *                             down: the level only (points and HP rolls already taken stay)
 *   hp <n>|full               the current hit points (0..max; `full` = max). Position and room stay as they are. Downed is
 *                             HP < 1 alone (commands/downedGate.ts), so this also brings a downed character up, as a heal does;
 *                             0 on an online character downs it as a blow does (server.ts `adminSet`: party broken, drop line)
 *   coins <denomination> <n>  the carried coins of one denomination (runic, platinum, gold, silver, copper)
 *   gang <name>|none the character's gang name (the DLL's GOD <user> CHANGE GANG, no record or count
 *                             changes; admin/gangVerbs.ts, SYS-gangs/sysop-gang-verbs)
 *   lives <n> the lives left, 1..MAX_SET_LIVES (the vanilla sysop's TWEAK <user> LIVES, takes
 *                             any atoi value; we keep the range play can reach: a live character has at least 1, since a death
 *                             at 1 deletes (world/playerDeath.ts), and 9 is the ceiling train (`trainLivesStep`)
 *                             GOD ADD LIFE and a new character (player/factory.ts) all hold to)
 *   topten hide|show          PS_NOTOPTEN: leave the character off the TOPTEN board, or put it back (the DLL's sysop
 *                             GOD <user> DISABLE|ENABLE TOPTEN, SYS-topten/hide-flag)
 *
 * Every field but `topten` and `gang` (GOD verbs) marks the character edited (immortal), as the vanilla sysop's TWEAK / SUMMON do.
 * The offline path fills the maxima before the set (net/server.ts adminSet; SYS-platform-beta/admin-set-hp-offline, closed s258).
 * Rows set offline before that fix may hold max_hp 0 on the test server: `SYS-platform-beta/admin-set-maxhp-repair`.
 */
import type { Player } from "../types/player.js";
import type { GameData } from "../types/templates.js";
import { CastingType } from "../types/common.js";
import { defaultRng, type Rng } from "../util/rng.js";
import { applyTrainedLevel } from "../commands/train.js";
import { updateEncumbrance } from "../player/encumbrance.js";
import { calculateSecondaryStats } from "../player/stats.js";
import { xpNeededForLevel } from "../player/leveling.js";
import { updateKaiPowers } from "../player/kaiPowers.js";
import { refreshTitle } from "../player/titles.js";
import { givenName } from "../player/names.js";
import { changeGang } from "./gangVerbs.js";

export const COIN_DENOMINATIONS = ["runic", "platinum", "gold", "silver", "copper"] as const;
export type CoinDenomination = (typeof COIN_DENOMINATIONS)[number];
// cap: input admin set-level bound
export const MAX_SET_LEVEL = 255;
/** The most lives a character can hold in play: the train cap (`trainLivesStep`), GOD ADD LIFE's `lives < 9`, a new character's 9. */
// cap: input admin set-lives bound, train cap 9
export const MAX_SET_LIVES = 9;

export type SetSpec =
  | { account: string; field: "exp"; value: number }
  | { account: string; field: "level"; value: number }
  | { account: string; field: "lives"; value: number }
  | { account: string; field: "hp"; value: number | "full" }
  | { account: string; field: "coins"; denomination: CoinDenomination; value: number }
  | { account: string; field: "topten"; value: "hide" | "show" }
  | { account: string; field: "gang"; value: string };

/** The CLI words after the account name, or an error message. */
export function parseSetArgs(account: string, words: string[]): SetSpec | string {
  const [field, a, b] = words;
  const count = (w: string | undefined): number | null => (w !== undefined && /^\d+$/.test(w) ? Number(w) : null);
  if (field === "exp" && words.length === 2) {
    const value = count(a);
    return value === null ? "Experience must be a whole number." : { account, field, value };
  }
  if (field === "level" && words.length === 2) {
    const value = count(a);
    return value === null || value < 1 || value > MAX_SET_LEVEL ? `Level must be a whole number from 1 to ${MAX_SET_LEVEL}.` : { account, field, value };
  }
  if (field === "lives" && words.length === 2) {
    const value = count(a);
    return value === null || value < 1 || value > MAX_SET_LIVES ? `Lives must be a whole number from 1 to ${MAX_SET_LIVES}.` : { account, field, value };
  }
  if (field === "hp" && words.length === 2) {
    if (a === "full") return { account, field, value: "full" };
    const value = count(a);
    return value === null ? "Hit points must be a whole number from 0, or the word full for full hit points." : { account, field, value };
  }
  if (field === "coins" && words.length === 3) {
    const value = count(b);
    if (!(COIN_DENOMINATIONS as readonly string[]).includes(a ?? "")) return `Coins must name one of ${COIN_DENOMINATIONS.join(", ")}.`;
    return value === null ? "Coins must be a whole number." : { account, field, denomination: a as CoinDenomination, value };
  }
  if (field === "topten" && words.length === 2) {
    return a === "hide" || a === "show" ? { account, field, value: a } : "Top ten must be hide or show.";
  }
  if (field === "gang" && words.length === 2 && a) return { account, field, value: a };
  return "set <account> exp <n> | level <n> | lives <n> | hp <n>|full | coins <denomination> <n> | topten hide|show | gang <name>|none";
}

/**
 * The queued row back to a spec, through the same checks as the CLI's words: a row that parses as JSON but names an unknown
 * field, a bad denomination or an out-of-range value is refused rather than applied. Null = malformed.
 */
export function decodeSetSpec(arg: string): SetSpec | null {
  let o: { account?: unknown; field?: unknown; value?: unknown; denomination?: unknown };
  try {
    o = JSON.parse(arg) as typeof o;
  } catch {
    return null;
  }
  if (typeof o?.account !== "string" || typeof o.field !== "string" || (typeof o.value !== "number" && o.value !== "full" && o.value !== "hide" && o.value !== "show" && !(o.field === "gang" && typeof o.value === "string"))) return null;
  const words = o.field === "coins" ? [o.field, String(o.denomination), String(o.value)] : [o.field, String(o.value)];
  const spec = parseSetArgs(o.account, words);
  return typeof spec === "string" ? null : spec;
}

/** Apply the change to the character; returns the outcome line for the queue. */
export function applySet(player: Player, spec: SetSpec, gameData: GameData, rng: Rng = defaultRng): string {
  const race = gameData.races.get(player.raceId);
  const cls = gameData.classes.get(player.classId);
  switch (spec.field) {
    case "exp":
      player.xp = spec.value;
      delete player.xpSplit; // an operator set is a normalised total
      break;
    case "lives":
      player.lives = spec.value; // TWEAK <user> LIVES: the number, and the edited mark below
      break;
    case "hp":
      player.hp = spec.value === "full" ? player.maxHp : Math.min(spec.value, player.maxHp);
      break;
    case "topten":
      player.noTopten = spec.value === "hide";
      break;
    case "gang":
      player.dirty = true;
      return changeGang(player, givenName(player), spec.value);
    case "coins":
      player[spec.denomination] = spec.value;
      updateEncumbrance(player, gameData);
      break;
    case "level": {
      if (!race || !cls) return "missing race or class data";
      if (spec.value > player.level) {
        for (let level = player.level + 1; level <= spec.value; level++) applyTrainedLevel(player, level, race, cls, gameData, rng);
        if (cls.castingType === CastingType.Kai) updateKaiPowers(player, gameData);
      } else {
        player.level = spec.value;
        calculateSecondaryStats(player, race, cls, gameData);
      }
      const floor = xpNeededForLevel(spec.value, cls.expModifier + 100 + race.expModifier);
      if (player.xp < floor) { player.xp = floor; delete player.xpSplit; }
      break;
    }
  }
  // SYS-topten/edited-mark-producer (owner 2026-11-02: mirror the vanilla sysop): every SYSOP TWEAK field edit and SYSOP SUMMON sets the
  // record's immortal byte (+0x6EA, -3294: hp, experience, level, gold, copper and the rest), which LOOK shows as
  // and WHO / TOP as "EDITED" until a new character clears it. GOD <user> DISABLE|ENABLE TOPTEN
  //  does not, so `topten hide|show` leaves it alone.
  if (spec.field !== "topten") player.immortal = true; // (gang returned above: GOD CHANGE GANG leaves it too)
  // The console is a modern tool: it refreshes the stored title at once (vanilla keeps it until the next train or login).
  refreshTitle(player, gameData);
  player.dirty = true;
  if (spec.field === "hp") return `hp = ${player.hp}/${player.maxHp}`;
  return spec.field === "coins" ? `${spec.denomination} = ${spec.value}` : `${spec.field} = ${spec.value}`;
}
