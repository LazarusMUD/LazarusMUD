/**
 * Reading a shut door the way a player does (`SYS-platform-beta/travel-door-state-aware`, owner s606): the room's exit
 * line and the game's answers say what the door needs, so Travel sends only that (pick until unlocked, open, walk), not
 * the move again before every try. The answers are the engine's lines, read from the login set by role (ORIGINALS_CLIENT
 * door* and key* roles, ids and engine producers named there; no game text lives here):
 *
 * - the move, refused (engine `move.ts` exitRefusals): a type 7 / 0xb door closed and unbolted (capital C) or bolted (lowercase
 *   c, so locked); a type 2 door, closed or locked alike, has its own refusal (closed).
 * - `open` (doors.ts): now open, was already open, locked.
 * - `picklock` (picklock.ts): an unlock (the door stays closed: `open` next), a failed pick (also on a 7 / 0xb that is only closed).
 * - `bash` (doors.ts, 7 / 0xb only): bashed open (both sides fully open), already open, a failed bash.
 * - `use <key> <dir>` (keyUnlock.ts, F-164): an unlock (closed: `open` next), the not-locked answer (closed; the key's charge is
 *   spent anyway, so a key is used only on a door known to be locked), a key that doesn't fit, one not carried, one with no
 *   uses left, one the class may not use (consume.ts cmdUse); a wearable key not worn: `wear` it, then the key again
 *   and whatever the wear took off its slot (named) goes back on before the walk through
 *   (nav-gated-loop-black-fortress-run: the glowing red amulet at 7:1257; oracle fixture key-ring-wear).
 * - the exit line (look.ts `obviousExitsLine`, doors.ts): a closed door, gate or trap door reads "closed...
 *   <direction>" (up "above", down "below"); open ones read "open ...". It never says whether a door is locked.
 */

import type { OriginalsClientRole } from "@lazarus/protocol/originalsClient";
import { formatToRegExp, fromOriginals, roleLines } from "../model/originals.js";

/** What the door needs: walk (open), `open` (closed), a key, pick or bash (locked); unknown when no line told. */
export type DoorState = "open" | "closed" | "locked" | "unknown";

/** A door answer: the door's state, and for a key answer whether the key fit and was carried. */
export interface DoorAnswer {
  state: DoorState;
  /** The key didn't fit, or isn't carried: don't try it again at this door. */
  keyFailed?: true;
  /** A wearable key used unworn: wear it, then try the key again. */
  wearKey?: true;
  /** What a `wear` here took off its slot, by name (any line among the answer's lines). */
  removed?: string;
}

interface DoorRule {
  re: RegExp;
  answer: DoorAnswer;
}

/**
 * The door answers as the running world words them (the login set, ADR-0040 rule 4): each role's lines become a matcher, a door
 * or gate noun where the line takes one, any name where it names a key. Rebuilt when the set changes; before it arrives, or for a
 * line the world did not send, that line matches nothing. Case matters: a "Closed!" line is not a "closed!" one.
 */
const doorRules = fromOriginals((): DoorRule[] => {
  const out: DoorRule[] = [];
  const add = (role: OriginalsClientRole, noun: string, answer: DoorAnswer, start = "^"): void => {
    for (const text of roleLines(role)) out.push({ re: new RegExp(`${start}${formatToRegExp(text).replaceAll("(.*?)", noun)}$`), answer });
  };
  const NOUN = "(door|gate)";
  add("doorClosed", NOUN, { state: "closed" });
  add("doorBolted", NOUN, { state: "locked" });
  add("doorLocked", NOUN, { state: "locked" });
  add("doorOpen", NOUN, { state: "open" });
  add("doorUnlocked", NOUN, { state: "closed" });
  add("doorPickFailed", NOUN, { state: "locked" });
  add("keyNoFit", "(.+)", { state: "locked", keyFailed: true }, "");
  add("keyMissing", "(.+)", { state: "locked", keyFailed: true });
  add("keyRefused", "(.+)", { state: "locked", keyFailed: true });
  add("keyWearFirst", "(.+)", { state: "locked", wearKey: true });
  return out;
});

/** `wear`'s line for what it took off the slot, the item's name captured. */
const removedRules = fromOriginals((): RegExp[] =>
  [...roleLines("wearRemoved")].map((text) => new RegExp(`^${formatToRegExp(text).replace("(.*?)", "(.+)")}$`)));

/** The state one game line shows, or null for a line about something else. */
export function doorLine(line: string): DoorAnswer | null {
  // A prompt can share the line with the answer typed after it ("[HP=40/MA=12]:<answer>").
  const l = line.replace(/^\[[^\]]*\]:\s*/, "").trim();
  for (const r of doorRules()) if (r.re.test(l)) return { ...r.answer };
  return null;
}

/** The latest door answer among `lines` (oldest first), or unknown when none of them is one. */
export function doorAnswer(lines: readonly string[]): DoorAnswer {
  let removed: string | undefined;
  for (const line of lines) {
    const l = line.replace(/^\[[^\]]*\]:\s*/, "").trim();
    for (const re of removedRules()) {
      const m = re.exec(l);
      if (m) removed = m[1];
    }
  }
  const with_ = (a: DoorAnswer): DoorAnswer => (removed ? { ...a, removed } : a);
  for (let i = lines.length - 1; i >= 0; i--) {
    const a = doorLine(lines[i]);
    if (a) return with_(a);
  }
  return with_({ state: "unknown" });
}

const DIR_WORDS: Readonly<Record<string, string>> = {
  n: "north", s: "south", e: "east", w: "west", ne: "northeast", nw: "northwest", se: "southeast", sw: "southwest", u: "above", d: "below",
};

/** Whether the room's exit list (`GameState.exits`) shows the exit `dir` (a short direction) as a closed door, gate or trap door. */
export function exitShownClosed(exits: readonly string[] | undefined, dir: string): boolean {
  const word = DIR_WORDS[dir];
  if (!word || !exits) return false;
  return exits.some((e) => {
    const t = e.trim().toLowerCase();
    return t.startsWith("closed ") && t.endsWith(` ${word}`);
  });
}

/** The verbs a door step may use, from its retry list (`RouteStep.retry`), by kind. */
export interface DoorVerbs {
  open: string;
  key?: string;
  /** `wear <key>`, for a key the game wants worn first (`DoorAnswer.wearKey`). */
  wear?: string;
  pick?: string;
  bash?: string;
}

/**
 * The verbs of a door step's retry list, or null when it holds anything else (a lever's phrase, a search): those keep
 * the plain retry order. The direction is the move's own.
 */
export function doorVerbs(retry: readonly string[] | undefined, dir: string): DoorVerbs | null {
  if (!retry?.length) return null;
  const out: DoorVerbs = { open: `open ${dir}` };
  for (const c of retry) {
    const words = c.split(" ");
    const verb = words[0];
    if (verb === "open") continue;
    else if (verb === "picklock") out.pick = c;
    else if (verb === "bash") out.bash = c;
    else if (verb === "use") {
      out.key = c;
      out.wear = `wear ${words.slice(1, -1).join(" ")}`;
    }
    else return null;
  }
  return out;
}

/** How often each door verb is sent at one door before giving it up (the bash count is retryTries' RETRY_REPEATS; picks 30 like bash, owner s695). */
export const DOOR_TRIES = { open: 3, pick: 30, bash: 30 } as const;

/** What was sent at the door so far this visit. */
export interface DoorTries {
  opens: number;
  picks: number;
  bashes: number;
  keyUsed: boolean;
  /** Answers in a row that showed no door line. */
  unknowns: number;
  /** The key is to be worn (the game said so after a try); `worn` once `wear` went. */
  wearDue?: boolean;
  worn?: boolean;
  /** What wearing the key took off, to put back on before the walk through; null once that went. */
  rewear?: string | null;
}

export const NO_DOOR_TRIES: DoorTries = { opens: 0, picks: 0, bashes: 0, keyUsed: false, unknowns: 0 };

/**
 * `tries` after an answer's key-wear news: a first "wear it" puts the key back in play with `wear` due; the line naming what
 * the key's wear took off (read only while that is the last thing worn here) is kept to put back on.
 */
export function readKeyWear(tries: DoorTries, answer: DoorAnswer): DoorTries {
  let t = tries;
  if (answer.wearKey && !t.worn) t = { ...t, keyUsed: false, wearDue: true };
  if (answer.removed && t.worn && t.rewear === undefined) t = { ...t, rewear: answer.removed };
  return t;
}

/**
 * The next thing to send at a shut door, from what it showed: "move" to walk through, a door command, or null when
 * nothing is left to try. A locked door gets the key first (one try), then picks, then bashes (owner s607). A line the
 * runner can't read is asked again with `open`, whose answer always names the state; three in a row give up.
 */
export function nextDoorCommand(state: DoorState, verbs: DoorVerbs, tries: DoorTries): string | "move" | null {
  switch (state) {
    case "open":
      return tries.rewear ? `wear ${tries.rewear}` : "move";
    case "closed":
      return tries.opens < DOOR_TRIES.open ? verbs.open : null;
    case "locked":
      if (verbs.wear && tries.wearDue && !tries.worn) return verbs.wear;
      if (verbs.key && !tries.keyUsed) return verbs.key;
      if (verbs.pick && tries.picks < DOOR_TRIES.pick) return verbs.pick;
      if (verbs.bash && tries.bashes < DOOR_TRIES.bash) return verbs.bash;
      return null;
    case "unknown":
      return tries.unknowns <= 2 && tries.opens < DOOR_TRIES.open ? verbs.open : null;
  }
}

/** `tries` after sending `cmd` at the door. */
export function countDoorTry(tries: DoorTries, cmd: string, verbs: DoorVerbs): DoorTries {
  if (cmd === verbs.open) return { ...tries, opens: tries.opens + 1 };
  if (cmd === verbs.key) return { ...tries, keyUsed: true };
  // Worn once at a door: the exchange takes three opens of its own (after the wear, the key and the put-back), so the ones before don't count.
  if (cmd === verbs.wear) return { ...tries, worn: true, wearDue: false, opens: 0 };
  if (tries.rewear && cmd === `wear ${tries.rewear}`) return { ...tries, rewear: null };
  if (cmd === verbs.pick) return { ...tries, picks: tries.picks + 1 };
  if (cmd === verbs.bash) return { ...tries, bashes: tries.bashes + 1 };
  return tries;
}
