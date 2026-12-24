import type { GameMessage } from "../types/templates.js";
import { defaultRng, type Rng } from "../util/rng.js";
import { DIRECTION_NAMES, type Direction, oppositeDirection } from "../types/common.js";
import { dllLine } from "../originals/text.js";

export const enum Gender {
  Unset = 0,
  Male = 1,
  Female = 2,
}

export function subjectPronoun(gender: number): string {
  switch (gender) {
    case Gender.Male: return "he";
    case Gender.Female: return "she";
    default: return "it";
  }
}

export function objectPronoun(gender: number): string {
  switch (gender) {
    case Gender.Male: return "him";
    case Gender.Female: return "her";
    default: return "it";
  }
}

export function possessivePronoun(gender: number): string {
  switch (gender) {
    case Gender.Male: return "his";
    case Gender.Female: return "her";
    default: return "its";
  }
}

/**
 * Substitute the game's message template placeholders.
 *
 * The DLL's _SUBSTITUTE_STRING handles these:
 *   %s — positional string argument (name, spell, etc.)
 *   %S — same as %s (used in 2 messages, e.g., msg 674)
 *   %d — positional integer argument (formatted as string)
 *   %p — possessive pronoun (his/her/its) — verified from action data: "%s shakes %p head"
 *   %e — object pronoun (him/her/it)
 *   %r — subject pronoun (he/she/it)
 *
 * Args are consumed left-to-right for %s/%S and %d.
 * Gender is used for %p/%e/%r.
 */
export function substituteMessage(
  template: string,
  args: (string | number)[],
  gender: number = Gender.Unset,
): string {
  let argIdx = 0;
  return template.replace(/%[sSdper]/g, (match) => {
    switch (match) {
      case "%s":
      case "%S":
        return argIdx < args.length ? String(args[argIdx++]) : "";
      case "%d":
        return argIdx < args.length ? String(args[argIdx++]) : "0";
      case "%p":
        return possessivePronoun(gender);
      case "%e":
        return objectPronoun(gender);
      case "%r":
        return subjectPronoun(gender);
      default:
        return match;
    }
  });
}

/** The host's printf conversion letters (MBBSEmu `FormatPrintf` PRINTF_SPECIFIERS); a `%` code ending in any other letter is dropped. */
const SPR_SPECIFIERS = "cdseEfgGoxXuiPN%";

/**
 * The host's `spr` over an action line, after `_SUBSTITUTE_STRING` (handle_ljn_actions
 * `spr(substitute_string(text, ...), name, ..., "")`): each `%s` takes the next name, `%%` prints one `%`. Driven:
 * SYS-actions-emotes/action-text-codes-engine-differs (action-text-codes.json, the oracle's printf):
 * - `%s` keeps its printf flags, width and precision: `%-7s` pads on the right, `%.2s` cuts (a width right after the
 *   `%` never gets here: `_SUBSTITUTE_STRING` turns `%5s` into `5s`).
 * - `% ` prints `%` and the space (so "100% sure" reads as typed); a code ending in a letter printf does not know
 *   (`%y`) prints nothing.
 * - A `%s` past the names prints nothing (every spr() passes one extra "": no-finding: past that the DLL reads
 *   whatever is on the stack, so nothing is the only sane fill).
 * - Kept as typed, where the DLL would print a pointer word as a number, character or float (`%u`, `%c`, `%e`, ...),
 *   or the oracle's emulator would drop the line (a `h` `j` `z` `t` `L` size letter, a `*` width): vanilla-bug-fixes.md
 *   "action text printf codes".
 */
export function sprStrings(text: string, args: readonly string[]): string {
  let out = "";
  let next = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch !== "%" || i + 1 >= text.length) {
      out += ch;
      continue;
    }
    if (text[i + 1] === " ") {
      out += "%";
      continue;
    }
    if (text[i + 1] === "%") {
      out += "%";
      i++;
      continue;
    }
    const m = /^([-+ #0]*)([0-9*]*)((?:\.[0-9*]*)?)([hljztL]*)(.?)/.exec(text.slice(i + 1))!;
    const [code, flags, width, precision, size, spec] = m;
    const end = i + code.length; // the specifier's index
    if (!/[hjztL]/.test(size) && (spec === "" || !SPR_SPECIFIERS.includes(spec))) {
      i = end; // the oracle drops the code and the letter after it
      continue;
    }
    if (spec !== "s" || /[hjztL]/.test(size) || width.includes("*") || precision.includes("*")) {
      out += `%${code}`; // kept as typed (see above)
      i = end;
      continue;
    }
    let v = next < args.length ? args[next++]! : "";
    if (precision) v = v.slice(0, Number(precision.slice(1) || 0));
    const w = Number(width || 0);
    if (v.length < w) v = flags.includes("-") ? v.padEnd(w) : v.padStart(w);
    out += v;
    i = end;
  }
  return out;
}

/**
 * Format a monster attack message using full-sentence templates.
 *
 * Monster hitMessages:
 *   L1: what the target sees (line 1)
 *   L2: what bystanders see (line 2)
 *   L3: death message for the monster
 *
 * Monster dodgeMessages (player's armor/defense deflects):
 *   L1: what the target sees (the armour-deflects line, line 1)
 *   L2: what bystanders see (its third-person form, line 2)
 *
 * Monster missMessages (monster's attack misses outright):
 *   L1: alternate/bystander dodge text (inconsistent across messages)
 *   L2: what the target sees (the swings-at-you line, line 2)
 *   L3: what bystanders see (its third-person form, line 3)
 */
export function formatMonsterAttackHit(
  msg: GameMessage,
  monsterName: string,
  targetName: string,
  damage: number,
  forTarget: boolean,
  monsterGender: number = Gender.Unset,
): string {
  if (forTarget) {
    return substituteMessage(msg.line1, [monsterName, damage], monsterGender);
  }
  return substituteMessage(msg.line2, [monsterName, targetName, String(damage)], monsterGender);
}

export function formatMonsterDeath(
  msg: GameMessage,
  monsterGender: number = Gender.Unset,
): string {
  return substituteMessage(msg.line3, [], monsterGender);
}

/**
 * F-079 (2026-07-24): the dodgeMessages record holds TWO distinct outcomes, and the
 * engine used to render both with L1:
 *   L1/L2 — the attack CONNECTED but armour absorbed it all (the
 *           armour-deflects-the-blow tail, as in line 1) — target / bystander view.
 *   L3 — the target DODGED (the dodge-out-of-the-way tail, as in line 3) — target view.
 * Oracle-proven by the armored end-to-end capture (giant bat #192, msg 8306, 73 swings):
 * 40 fully-absorbed hits rendered L1 and 8 dodges rendered L3, as two visibly different
 * lines. Pass `dodged` to select L3. The BYSTANDER view of a dodge is NOT captured (it
 * needs a second session); the missMessages L1 slot holds a third-person dodge sentence
 * and is the likely source, but that is unverified, so the bystander path is unchanged.
 */
export function formatMonsterDodge(
  msg: GameMessage,
  monsterName: string,
  targetName: string,
  forTarget: boolean,
  monsterGender: number = Gender.Unset,
  weaponVerb: string = "",
  weaponName: string = "",
  dodged: boolean = false,
  /** The bystander line's possessive is the TARGET's (get_possessive_pronoun(usrnum)). */
  targetGender: number = Gender.Unset,
): string {
  if (forTarget) {
    // `attack_monster_user` (deflect, :3813 dodge): the deflect text gets (name, miss verb, "*", "*"), the dodge text (name
    // miss verb, weapon, "*", "*"). F-159: the dodged line is line 3 - live f126
    // the thief's lunge-with-weapon dodge line (that line with this name and weapon). A weapon with no verbs (blank) still prints its name.
    return substituteMessage(dodged ? msg.line3 : msg.line1, dodged ? [monsterName, weaponVerb, weaponName, "*", "*"] : [monsterName, weaponVerb, "*", "*"], monsterGender);
  }
  // `attack_monster_user`: always (name, miss verb, target, the target's possessive, "*", "*"). A weaponless
  // monster's verb is "" and the data glues it to the action word (the room's armour-deflects line, line 2).
  // The line goes through the host's `sprintf`, which drops an unknown conversion whole and takes no argument for it: message 674 (manticore,
  // line 2) prints line 2 with its name and verb holes misplaced (driven: scripts/dll-driver/gen-monster-dodge-odd.py
  // combat/monsterDodgeOdd.drivenDiff.test.ts; F-250).
  return substituteMessage(msg.line2.replace(/%S/g, ""), [monsterName, weaponVerb, targetName, possessivePronoun(targetGender), "*", "*"], monsterGender);
}

export function formatMonsterMiss(
  msg: GameMessage,
  monsterName: string,
  targetName: string,
  forTarget: boolean,
  monsterGender: number = Gender.Unset,
  weaponVerb: string = "",
  weaponName: string = "",
): string {
  // `attack_monster_user`: the victim's text 2 gets (name, miss verb, weapon, "*", "*"), the room's text 3
  // (name, miss verb, target, weapon, "*", "*"); a blank verb or weapon still takes its place.
  if (forTarget) {
    return substituteMessage(msg.line2, [monsterName, weaponVerb, weaponName, "*", "*"], monsterGender);
  }
  return substituteMessage(msg.line3, [monsterName, weaponVerb, targetName, weaponName, "*", "*"], monsterGender);
}

/**
 * Format monster movement messages.
 *
 * Move messages:
 *   L1: line 1 (enter — seen by dest room)
 *   L2: line 2 (leave — seen by source room)
 *   L3: follow message
 */
export function formatMonsterEnter(
  msg: GameMessage,
  monsterName: string,
  directionName: string,
  monsterGender: number = Gender.Unset,
): string {
  return substituteMessage(msg.line1, [monsterName, directionName], monsterGender);
}

export function colorizeMonsterArrival(
  monsterName: string,
  text: string,
): string {
  const nameIdx = text.indexOf(monsterName);
  if (nameIdx === -1) {
    return `\x1b[0;32m${text}\x1b[0m`;
  }
  const nameEnd = nameIdx + monsterName.length;
  const prefix = text.slice(0, nameEnd);
  const suffix = text.slice(nameEnd);
  return `\x1b[1;33m${prefix}\x1b[0;32m${suffix}\x1b[0m`;
}

export function formatMonsterLeave(
  msg: GameMessage,
  monsterName: string,
  directionName: string,
  monsterGender: number = Gender.Unset,
): string {
  return substituteMessage(msg.line2, [monsterName, directionName], monsterGender);
}

// F-124: DLL `_MOVE_MONSTER` (— the SINGLE generic mover
// used for wander, chase, and pack-follow) emits HARDCODED generic announcements for
// every monster move and NEVER consults the per-monster `moveMsg` template field
// (moveMsg is dormant: the boot-resident mangy dog #788 carries moveMsg 8351
// line 1 yet the live oracle showed the generic string —
// fixtures/pursuit/f102-decisive-boot-vs-respawn-v2.json). Rendered form (color-exact
// from logs/capture-2026-05-15-20-37-23/raw.jsonl, e.g. "angry giant rat moves into
// the room from the north."): bold-yellow name (SGR 1;33), green body (0;32), the full
// instance name with its size/mood adjective, NO leading article, NO trailing reset.
// Strings: lateral arrival / departure are LIVE-captured. The up/down
// forms below are Behavior-Verified at the desk (F-124a, 2026-08-30) by a direct read of
// the direction-selection switch in `_MOVE_MONSTER` (
// departure, 23001-23013 arrival): departure keys on the move direction — param_3==8 ->
// (just left upwards), param_3==9 -> (just left downwards); arrival
// keys on the REVERSED direction `*(int*)(param_3*2)` (rev[8]=9, rev[9]=8) — a move UP
// selects (arrives from below), a move DOWN selects (arrives
// from above). The PRF color args (`0x22a, 0x1138`) are byte-IDENTICAL to
// the live-verified lateral branch, so the SGR is confirmed by construction, not inferred.
// No live boot owed for the up/down forms (deterministic 2-way switch, no RNG; the prior
// pursuit-capture attempts were the wrong instrument for a string-id switch that is read
// directly here). The `0x471` typo variant (the arrival line with a word missing) fires only in
// the param_4 triggering-user sub-branch (23027) — documented as BF-001, not this path.

/** The DLL mover strings' `%s%s` head: the bold-yellow name, then the green SGR the rest of the line is in. */
function moverHead(monsterName: string): [string, string] {
  return [`\x1b[1;33m${monsterName}`, "\x1b[0;32m"];
}

/** DLL arrival announcement shown to the destination room (`param_3` = move direction; "from" = the opposite exit). */
export function monsterMoveArrival(monsterName: string, direction: number): string {
  if (direction === 8) return dllLine("1140:44b", ...moverHead(monsterName)); // moved up: from below
  if (direction === 9) return dllLine("1140:425", ...moverHead(monsterName)); // moved down: from above
  return dllLine("1140:276", ...moverHead(monsterName), DIRECTION_NAMES[oppositeDirection(direction)]);
}

/** DLL departure announcement shown to the room the monster is leaving. */
export function monsterMoveDeparture(monsterName: string, direction: number): string {
  if (direction === 8) return dllLine("1140:3d6", ...moverHead(monsterName));
  if (direction === 9) return dllLine("1140:3ef", ...moverHead(monsterName));
  return dllLine("1140:40a", ...moverHead(monsterName), DIRECTION_NAMES[direction]);
}

// F-124(c): DLL `_GENERATE_MONSTER` spawn-arrival announcement (-
// 22429). When the template's move-message field is unset the DLL emits a hardcoded generic
// PRF — NOT an invented "A <name> appears." (that literal is absent from the DLL string
// table anywhere near this path; re-analyst census 2026-08-29). The string chosen depends
// on the SOURCE DIRECTION the spawn came from (see selectSpawnSourceDirection in
// world/respawn.ts, computed from the room's lateral Open exits):
//   source found (local_19 != -1) -> (directional)
//   source null (local_19 == -1)
// (`%s%s` = the colorized name buffer + an empty constant, same as the mover strings.)
// Colorization mirrors the moveMsg-set spawn branch (colorizeMonsterArrival: bold-yellow
// name, green body, trailing reset). Source-Confidence Likely (strings sourced from
// dll-strings; relaxed-tier Behavior-Verified via enumerated truth-table
// no live diff owed — folds into F-124 residual a).
export function monsterSpawnArrivalGeneric(
  monsterName: string,
  sourceDirection: Direction | null,
): string {
  const line = sourceDirection != null
    ? dllLine("1140:2be", ...moverHead(monsterName), DIRECTION_NAMES[sourceDirection])
    : dllLine("1140:29d", ...moverHead(monsterName));
  return `${line}\x1b[0m`;
}

/** A spawn whose move-message record is missing (generate_monster): / (the no-source variant). */
export function monsterSpawnArrivalMissingRecord(monsterName: string, sourceDirection: Direction | null): string {
  const line = sourceDirection != null
    ? dllLine("1140:276", ...moverHead(monsterName), DIRECTION_NAMES[sourceDirection])
    : dllLine("1140:24e", ...moverHead(monsterName));
  return `${line}\x1b[0m`;
}

// F-124(c): the word substituted into a moveMsg-SET spawn arrival's direction slot — "the <direction>" when a source was
// found (driven: the `_CAST_USER_TARGET` summon key, cast-user-target-b2, the giant rat's arrival line from the west, line 1); the earlier desk read had the bare name), else the literal "nowhere" (DLL s_nowhere_1138_023f at
// NOT the old hardcoded "somewhere").
export function spawnMoveMsgDirectionWord(sourceDirection: Direction | null): string {
  return sourceDirection != null ? `the ${DIRECTION_NAMES[sourceDirection]}` : "nowhere";
}

// `_DISPLAY_ENTRY_MOVEMENT`: the line a neighbouring room hears when a monster enters the
// room next door. `listener` = the direction from the listener's room toward the arrival room (the DLL reverses the
// exit index through its DS:0 table): up ->, down ->, else with the direction name
// the prefix is the magenta SGR (live: koboldpull `\x1b[0;35m` then the movement line, northeast).
export function hearMovementText(listener: Direction): string {
  if (listener === 8) return `\x1b[0;35m${dllLine("1160:123a")}`;
  if (listener === 9) return `\x1b[0;35m${dllLine("1160:1258")}`;
  return `\x1b[0;35m${dllLine("1160:1276", DIRECTION_NAMES[listener])}`;
}
