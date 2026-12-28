/**
 * `_CHECK_CONFUSION` — the ability-71 command gate. F-156.
 *
 * Every non-empty input except the literal `x` (the BBS exit, `_EXECUTE_INPUT`
 * `_CMD_QUIT`) runs this BEFORE `_HANDLE_COMMANDS`, and a command that was queued
 * behind a running delay runs it when it replays. The gate
 *
 *   1. player[0x6e2] & 0x80 clear -> 0. `_UPDATE_DYNAMIC_STATS` derives the bit from
 *      ability 71 in ANY source (`_UPDATE_DYNAMIC_WITH_ABILITY` handler = `|= 0x80`, value
 *      irrelevant), so "no ability-71 entry anywhere" and "flag clear" are the same thing.
 *   2. value = `_GET_USER_ABILITY_VALUE(71, ..., assoc 101 -> msgId)`; value < 1 -> 0, no draw.
 *   3. ONE GENRDN(0,100) draw (the live site is 0002:F877, once per refused command — the
 *      confusion-move-latency capture, F-156); roll >= value -> 0 (acts normally).
 *   4. Confused: msg(msgId).line1 to the user (`"%s\r"`, no colour), msg.line2 + `\r` to the room
 *      (`PRF(line2, name)`); no message row (msgId 0 / unknown) -> the DLL defaults
 *       (the room's confused-look line). Then `_ADD_DELAY(usr, 1)` and the command is CONSUMED (returns 1).
 *
 * Spell 327 (carrion crawler paralysis) carries (71, 100) + (101, 730), so the roll (0..99) is
 * always < 100: every command is refused with msg 730 line1 line 1.
 *
 * An EMPTY line2 (730's) still goes to the room: `PRF("", name); PRF("\r")` then `_TELL_ROOM`
 * (check_confusion), so the observers get an empty line with their prompts; toRoom is
 * then [""] (SYS-melee-combat/confusion-empty-room-tell). Not modelled: the statistics-debug bypass for `sysop*` commands (flag is 0
 * unless the sysop toggles it; the engine has no such mode).
 */
import type { Player } from "../types/player.js";
import type { GameData } from "../types/templates.js";
import type { Rng } from "../util/rng.js";
import { genrnd } from "../combat/resolve.js";
import { getAbility, hasAbilitySource } from "./abilities.js";
import { dynamicAbilityMap, updateDynamicStats, userAbilityMap } from "./stats.js";
import { givenName } from "./names.js";
import { dllLine } from "../originals/text.js";

/** Ability 71 (0x47): confusion chance, percent. */
export const CONFUSION_ABILITY = 71;
/** Ability 101 (0x65): the message-table id `_CHECK_CONFUSION` prints. Of several effects the highest id wins, as the highest chance does. */
export const CONFUSION_MESSAGE_ABILITY = 101;

export interface ConfusionResult {
  /** True = the command is consumed (the caller adds the 1 s delay via `delayAdded` and stops). */
  confused: boolean;
  /** Text for the confused player (one `PRF`+`_TELL_USER`); empty when not confused. */
  toUser: string[];
  /** Text for the rest of the room: one line when confused (it may be "", see header); empty when not. */
  toRoom: string[];
}

const NOT_CONFUSED: ConfusionResult = { confused: false, toUser: [], toRoom: [] };

/**
 * The gate itself. Draws exactly one `genrnd(0,100)` iff the player's aggregated ability 71 is >= 1.
 * On a confusion it ALSO charges `_ADD_DELAY(usr, 1)` (`player.actionDelay += 1`), as the DLL does
 * inside the call, so the caller only has to stop processing the command.
 */
export function checkConfusion(player: Player, gameData: GameData, rng: Rng): ConfusionResult {
  const race = gameData.races.get(player.raceId);
  const cls = gameData.classes.get(player.classId);
  if (!race || !cls) return NOT_CONFUSED;
  // The gate is the stored bit (player[0x6e2] & 0x80, as of the last refresh); inside it `update_dynamic_stats` runs before
  // the live getter (`_GET_USER_ABILITY_VALUE`: an item's FIRST matching slot only) reads the chance.
  if (!hasAbilitySource(dynamicAbilityMap(player, gameData), CONFUSION_ABILITY)) return NOT_CONFUSED;
  updateDynamicStats(player, gameData);
  const ab = userAbilityMap(player, race, cls, gameData, true);
  const chance = getAbility(ab, CONFUSION_ABILITY);
  if (chance < 1) return NOT_CONFUSED;
  const roll = genrnd(rng, 0, 100);
  if (chance <= roll) return NOT_CONFUSED;

  const msgId = getAbility(ab, CONFUSION_MESSAGE_ABILITY);
  const msg = msgId !== 0 ? gameData.messages.get(msgId) : undefined;
  const name = givenName(player);
  let toUser: string;
  let toRoom: string;
  if (msg) {
    toUser = msg.line1;
    toRoom = msg.line2.replace("%s", name);
  } else { // no (resolvable) message row: the DLL's fallback strings
    toUser = dllLine("1118:25bf");
    toRoom = dllLine("1118:25e9", name);
  }
  player.actionDelay += 1; // _ADD_DELAY(usr, 1)
  return { confused: true, toUser: [toUser], toRoom: [toRoom] };
}

/**
 * Whether `checkConfusion` could refuse a command now: its two tests without the draw, the message or the delay, so a silent read never
 * rolls the dice (SYS-platform-beta/automation-look-silent).
 */
export function confusionActive(player: Player, gameData: GameData): boolean {
  const race = gameData.races.get(player.raceId);
  const cls = gameData.classes.get(player.classId);
  if (!race || !cls || !hasAbilitySource(dynamicAbilityMap(player, gameData), CONFUSION_ABILITY)) return false;
  return getAbility(userAbilityMap(player, race, cls, gameData, true), CONFUSION_ABILITY) >= 1;
}

/**
 * The `_EXECUTE_INPUT` pre-gate exemption: only the literal first word `x` (BBS exit
 * SAMEAS = whole-word case-insensitive) skips `_CHECK_CONFUSION`. NOTE the in-game `quit` verb is a
 * normal `_HANDLE_COMMANDS` command and is NOT exempt — a paralyzed player cannot `quit`.
 */
export function exemptFromConfusion(input: string): boolean {
  return input.trim().split(/\s+/)[0]?.toLowerCase() === "x";
}
