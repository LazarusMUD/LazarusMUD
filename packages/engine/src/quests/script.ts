import { GRANT_SLOTS, type GrantSlot, type Player } from "../types/player.js";
import { playCounts } from "../platform/playCounts.js";
import type { GameData, SpellTemplate, TextBlock } from "../types/templates.js";
import { getLegalLevel } from "../commands/equip.js";
import type { Rng } from "../util/rng.js";
import { genrnd } from "../combat/resolve.js";
import { atol, blockParts, opOf, sameto, wildcardMatch, type ScriptOp } from "../shared/scriptText.js";
import { dll, dllLine } from "../originals/text.js";
import { s16, s8, u16 } from "../util/int16.js";
export { atol, blockParts, opOf, sameto, wildcardMatch, type ScriptOp };

/**
 * The quest script language: `_PERFORM_MATCHED_ACTION` and its three
 * runners. SYS-quests/script-engine, F-167.
 *
 * A script line is `op args:op args:...`. Each `:`-separated token is dispatched by `SAMETO(name, token)`
 * (the token STARTS WITH the op name, case-insensitive) in the DLL's chain order below; the first word is
 * then skipped (SKPWRD) and each argument read with ATOL (an absent argument reads 0 — SKPWHT never
 * returns NULL, so the DLL's "argument present?" checks are always true; driven: `testskill agility 9120`
 * is a bonus of 9120 against block 0). Status starts 0 (no match); a recognised op sets 1 (done); a failed
 * condition sets 2 and stops the line. An unknown token — an empty one (`::`) included — is skipped and
 * leaves the status alone; the line ends at the end of the string (a trailing `:` adds nothing).
 *
 * The engine side effects go through `ScriptHost` (quests/host.ts wires it to the world). The core keeps
 * every DLL decision: parsing, ordering, the status, the message lines, the RNG draws. GENRDN / LNGRND(lo, hi)
 * go through `genrnd` (upper bound exclusive, as MBBSEmu's `Random.Next`); the first transcription passed the
 * DLL's bounds to the inclusive `rng.roll`, one too wide in play (the replay test could not see it).
 */

export const enum ScriptStatus {
  NoMatch = 0,
  Done = 1,
  Failed = 2,
}

export { GRANT_SLOTS, type GrantSlot };
/** Ability 0xa0 (160): a grant that teaches its VALUE as a spell (`_ADD_SPELL_TO_SPELLBOOK`). */
export const ABILITY_LEARN_SPELL = 0xa0;

export interface ScriptHost {
  player: Player;
  gameData: GameData;
  rng: Rng;
  /** `_TELL_USER` of one already-formatted line (the DLL's own `\r` excluded). */
  send(text: string): void;
  /** `_TELL_ROOM(room, usrnum, -1, level 0, ...)`: every other player in the room. */
  sendToRoom(text: string): void;
  /** `player+0x1e`, the name the room line's `%s` takes. */
  playerName(): string;
  /**
   * Where the `text` op's `_DISPLAY_LONG_TEXT` writes (`tell_user(usrnum)`): the kernel's CURRENT channel. That is
   * `send`'s player unless the script runs for ANOTHER user, as a spell's ability 148 does for its target: then the
   * text goes to the caster (F-261). Absent = `send` (a script run by the player itself).
   */
  longTextTo?(text: string): void;

  // --- room (the player's current room, `_GET_ROOM_DATA(player+0xc4, player+0xc8)`)
  /** Template ids of the monsters in the room's 15 slots (`room+0x400`), one per occupied slot. */
  roomMonsterIds(): number[];
  /** Item `id` lies in the room (17 visible slots `+0x46c` or 15 hidden `+0x4d2`). */
  roomHasItem(id: number): boolean;
  /** `(room, id)`: remove EVERY slot holding `id` (id 0 = all items); false = none found. */
  clearRoomItem(id: number): boolean;
  /** `_ADD_ITEM_TO_ROOM(room, id, hidden, item.uses)` (no-op for an unknown id). */
  addRoomItem(id: number, hidden: boolean): void;
  /** `_GENERATE_MONSTER(room, 0, id, 0, 0x7fff, -1, 1, 1)`; false = nothing generated. */
  summonMonster(id: number): boolean;
  /** `(room on the player's map, a, b, exitIndex)` (the remote action, F-163). */
  remoteAction(room: number, a: number, b: number, exitIndex: number): void;

  // --- player
  /** `_ADD_ITEM_TO_INVENTORY(usrnum, id, uses, 0, 0)`; false = refused (the refusal text is CLRPRF'd). */
  addInventoryItem(id: number, uses: number): boolean;
  /** `_REMOVE_ITEM_FROM_INVENTORY(usrnum, id)`; false = not carried. */
  removeInventoryItem(id: number): boolean;
  /** Item `id` is carried (`+0xd6`, 100 slots) or a held key (`+0x32f`, 50 slots). */
  carriesItem(id: number): boolean;
  /** `_CHECK_CURRENCY(usrnum, .., copper)`. */
  canAfford(copper: number): boolean;
  /** `_DEDUCT_CURRENCY(usrnum, .., copper, 0)`. */
  deductCurrency(copper: number): void;
  /** `_USER_HAS_ABILITY(id, usrnum)` / `_GET_USER_ABILITY_VALUE(id, usrnum)` over every source. */
  hasAbility(id: number): boolean;
  abilityValue(id: number): number;
  /** The `player+0x722` grant table (mutated in place; `GRANT_SLOTS` long). */
  grants(): GrantSlot[];
  /** Spell ids in the spellbook (`+0x474`, 100 slots). */
  spellbookHas(spellId: number): boolean;
  /** `_USER_CAN_USE_SPELL(player, spell)`. */
  /** `_ADD_SPELL_TO_SPELLBOOK(usrnum, id)`; false = refused. */
  addSpell(spellId: number): boolean;
  /** `_PURGE_SPELL_FROM_SPELLBOOK(player, id)`. */
  purgeSpell(spellId: number): void;
  /** `_CAST_NO_TARGET(spell, usrnum, 1)`; false = the cast failed. */
  castNoTarget(spellId: number): boolean;
  /** `_ADD_QUEST_EXP(usrnum, n, 0)`. */
  addQuestExp(n: number): void;
  /** `clrprf()`: the whole PRF buffer, a tick's carried leftover included (F-312). Absent = nothing to drop. */
  clearPrf?(): void;
  /** Teleport: `+0x6e6 = -1`, `_STOP_FOLLOWING`, `(usrnum, room, map, 0)`. True = arrived. */
  teleport(room: number, map: number): boolean;
  /** `givecoins`: add `n` coins of denomination `denom` (0 runic .. 4 copper). */
  giveCoins(n: number, denom: number): void;
  /** ` == 2` (a tournament is running). */
  tournamentRunning(): boolean;
  /** ` != 0`: a failed line gives back the items its `takeitem`s took. */
  restoresTakenItems(): boolean;
}

// ----------------------------------------------------------------------------------------------- helpers


/** SKPWRD + SKPWHT: past the first word and the blanks after it. */
function skipWord(s: string): string {
  let i = 0;
  while (i < s.length && s[i] !== " " && s[i] !== "\t") i++;
  while (i < s.length && (s[i] === " " || s[i] === "\t")) i++;
  return s.slice(i);
}

/** The arguments of a token as successive ATOL reads (`args(token)(k)` = the k-th, 0-based). */
function argsOf(token: string): (k: number) => number {
  const words: string[] = [];
  let rest = skipWord(token);
  for (let k = 0; k < 6; k++) {
    words.push(rest);
    rest = skipWord(rest);
  }
  return (k) => atol(words[k] ?? "");
}

/**
 * `(msg, usrnum, player)`: line 1 (`+4`) to the user, line 2 (`+0x56`) with the player's name
 * to the room. An empty or missing message prints nothing.
 */
export function tellMessage(host: ScriptHost, msgId: number): void {
  const m = host.gameData.messages.get(msgId);
  if (!m) return;
  if (m.line1) host.send(printfS(m.line1, []));
  if (m.line2) host.sendToRoom(printfS(m.line2, [host.playerName()]));
}

/** PRF over a message line: `%s` takes the next argument (empty when none); `%%` is a percent. */
function printfS(fmt: string, args: string[]): string {
  let k = 0;
  return fmt.replace(/%[%sS]/g, (t) => (t === "%%" ? "%" : (args[k++] ?? "")));
}

/** the colour `_DISPLAY_LONG_TEXT` opens with (driven: `\e[0;32m` inside the prompt-erase wrapper). */
export const LONG_TEXT_COLOR = "\x1b[0;32m";

/**
 * `_DISPLAY_LONG_TEXT(block, 0, 0)` / `_DISPLAY_LONG_TEXT_TO_ROOM`: the colour, then every record of
 * the block PRF'd through a plain `%s` (so a `%s` in the text prints literally — driven `text 22`), then a CR
 * unless the text already ended one. A missing block still prints the colour and the CR (driven `text 59999`).
 * One engine line: the block's own newlines stay inside it, the final one is the line end.
 */
export function longText(host: ScriptHost, blockId: number, toRoom: boolean): void {
  const text = blockParts(host.gameData.textBlocks.get(blockId)).join("").replace(/[\r\n]$/, "");
  (toRoom ? host.sendToRoom : (host.longTextTo ?? host.send)).call(host, LONG_TEXT_COLOR + text);
}

// ---------------------------------------------------------------------------- _PERFORM_MATCHED_ACTION

/**  skill table: name -> [GENRDN cap, the player word it reads]. Unknown -> cap 100, value 0. */
const SKILLS: [string, number, (p: Player) => number][] = [
  ["agility", 0x96, (p) => p.stats.agi],
  ["strength", 0x96, (p) => p.stats.str],
  ["intellect", 0x96, (p) => p.stats.int],
  ["wisdom", 0x96, (p) => p.stats.wil],
  ["health", 0x96, (p) => p.stats.hea],
  ["charm", 0x96, (p) => p.stats.chr],
  ["spellcasting", 0xaf, (p) => p.spellcasting],
  ["perception", 0x6e, (p) => p.perception],
  ["stealth", 0xaf, (p) => p.stealth],
  ["thievery", 0xaf, (p) => p.thievery],
  ["traps", 0xaf, (p) => p.traps],
  ["picklocks", 0xaf, (p) => p.picklocks],
  ["tracking", 0xaf, (p) => p.tracking],
  ["magicresistance", 0x96, (p) => p.spellAccuracy], // plr->mr (+0xc2) = maxmr (calculate_secondary_stats)
  ["current_hp", 100, (p) => p.hp],
];

/**
 * `teleport_<area>` destinations: [map, ranges]. A range is drawn by LNGRND(lo, hi); a
 * two-range area first draws GENRDN(1,3) and takes the SECOND range only on a 2.
 */
export const TELEPORT_AREAS: readonly [string, number, [number, number][]][] = [
  ["teleport_silvermere", 1, [[3, 10], [0xc, 0x25], [0x2d, 0x3e], [0x42, 0x6c], [0x70, 0x74], [0x75, 0x81],
    [0x82, 0x8d], [0x8f, 0x92], [0xb8, 0xbf], [0xcf, 0xe6], [0xe7, 0xee], [0xf0, 0x100], [0x12d, 0x130],
    [0x158, 0x15c], [0x18a, 0x18d], [0x1b5, 0x1bd], [0x3f5, 0x3f8], [3, 10]]],
  ["teleport_sewers", 1, [[0x223, 0x2e1], [0x2ef, 0x32f]]],
  ["teleport_slumsewers", 1, [[0x35b, 0x3f2]]],
  ["teleport_slums", 1, [[0x430, 0x4cf]]],
  ["teleport_darkwood", 1, [[0x574, 0x589], [0x66f, 0x6d6]]],
  ["teleport_eldergrove", 7, [[0x15, 0x85]]],
  ["teleport_labyrinth", 1, [[0x724, 0x83a]]],
  ["teleport_blackcaverns", 1, [[0x5aa, 0x663]]],
  ["teleport_fungushazy", 7, [[0x9c, 0x2d9]]],
  ["teleport_crackedlava", 7, [[0x2dc, 0x3ee]]],
  ["teleport_blackfortress", 7, [[0x495, 0x4c1], [0x4c7, 0x504]]],
  ["teleport_obsidian", 7, [[0x509, 0x54e]]],
];

interface LineState {
  status: ScriptStatus;
  /** Items this line's `takeitem`s removed (`local_1ca`, 100), given back if the line fails at `price`/`takeitem`. */
  taken: number[];
}

// ----------------------------------------------------------------------------------------------- trace (editor only)

/** How a block's lines are scanned: `performSpecialCommand`, `performRandomBlock`, `performTextBlockAsSpecialCommand`. */
export type ScriptRunMode = "pattern" | "random" | "whole";

/**
 * One line a runner looked at (the editor's test runner, ADR-0036 rule 5). `part` = the record index (`blockParts`), `line` =
 * the index of the `\n`-split line that holds the actions; `matched` false = its pattern did not match the typed words or its
 * threshold did not beat the roll (the line did not run). `stoppedAt` = the action token (0 = the first after the line's head)
 * the line stopped on, or -1 when it ran to its end. `depth` 0 = the block the run started in; a `random`, `checkspell` or
 * skill fail block runs one deeper.
 */
export interface ScriptTraceLine {
  block: number;
  mode: ScriptRunMode;
  part: number;
  line: number;
  matched: boolean;
  status: ScriptStatus;
  stoppedAt: number;
  depth: number;
}

/** A watcher over the runners. Never set by the game server: only the preview worker's test runner (content/preview.ts) sets one. */
export interface ScriptTrace {
  block(e: { block: number; mode: ScriptRunMode; depth: number; roll?: number }): void;
  line(e: ScriptTraceLine): void;
}

let trace: ScriptTrace | null = null;
let traceDepth = 0;

/** Watch the runners (null = stop). It only observes: every decision, draw and message is the same with or without it. */
export function setScriptTrace(t: ScriptTrace | null): void {
  trace = t;
  traceDepth = 0;
}

const lineOf = (text: string, at: number): number => {
  let n = 0;
  for (let i = text.indexOf("\n"); i >= 0 && i < at; i = text.indexOf("\n", i + 1)) n++;
  return n;
};

/** `_PERFORM_MATCHED_ACTION(usrnum, line)`. */
export function performMatchedAction(host: ScriptHost, line: string): ScriptStatus {
  return matchedAction(host, line).status;
}

function matchedAction(host: ScriptHost, line: string): { status: ScriptStatus; stoppedAt: number } {
  const st: LineState = { status: ScriptStatus.NoMatch, taken: [] };
  let rest: string | null = line;
  let i = 0;
  while (rest !== null && rest !== "") {
    const colon = rest.indexOf(":");
    const token = colon < 0 ? rest : rest.slice(0, colon);
    rest = colon < 0 ? null : rest.slice(colon + 1);
    const r = runOp(host, token, rest !== null, st);
    if (r === "stop") return { status: st.status, stoppedAt: i };
    i++;
  }
  return { status: st.status, stoppedAt: -1 };
}

/** Run one line and tell the watcher, if one is set. */
function tracedLine(host: ScriptHost, actions: string, at: { block: number; mode: ScriptRunMode; part: number; line: number; depth: number }): ScriptStatus {
  // SYS-platform-beta/editor-telemetry-map (design §19.1): a line a person's character ran (the callers work the line number out
  // when play counts are on, as they do for a trace).
  if (playCounts.enabled && !host.player.bot) playCounts.questLine(at.block, at.part, at.line);
  const t = trace;
  if (!t) return performMatchedAction(host, actions);
  const r = matchedAction(host, actions);
  t.line({ ...at, matched: true, status: r.status, stoppedAt: r.stoppedAt });
  return r.status;
}

/** Give back the line's taken items (`_ADD_ITEM_TO_INVENTORY(usrnum, id, 0 uses, ..)`) when the server says so. */
function restoreTaken(host: ScriptHost, st: LineState): void {
  if (!host.restoresTakenItems()) return;
  for (const id of st.taken) host.addInventoryItem(id, 0);
}

/** One token. "stop" ends the line (a failure, or an op that clears the rest pointer). */
function runOp(host: ScriptHost, token: string, more: boolean, st: LineState): "stop" | void {
  const op = opOf(token);
  if (op === null) return;
  const a = argsOf(token);
  const p = host.player;
  st.status = ScriptStatus.Done;
  const fail = (msg?: number): "stop" => {
    if (msg !== undefined) tellMessage(host, msg);
    st.status = ScriptStatus.Failed;
    return "stop";
  };
  switch (op) {
    case "price": {
      const cost = a(0);
      if (!host.canAfford(cost)) {
        tellMessage(host, a(1));
        st.status = ScriptStatus.Failed;
        restoreTaken(host, st);
        return "stop";
      }
      host.deductCurrency(cost);
      return;
    }
    case "cast": {
      const id = a(0);
      if (host.gameData.spells.has(id) && !host.castNoTarget(id)) return fail();
      return;
    }
    case "giveability": {
      const id = a(0), v = a(1);
      const g = host.grants();
      let found = false;
      for (const s of g) {
        if (s.id === s16(id) && id === s16(id)) {
          found = true;
          if (id !== ABILITY_LEARN_SPELL && s.value < v) s.value = s16(v);
        }
      }
      if (!found) {
        const free = g.find((s) => s.id === 0);
        if (!free) return fail();
        free.id = s16(id);
        free.value = s16(v);
        if (id === ABILITY_LEARN_SPELL) host.addSpell(u16(v));
      }
      return;
    }
    case "addability": {
      const id = s16(a(0)), v = s16(a(1));
      if (id === ABILITY_LEARN_SPELL) return fail();
      const g = host.grants();
      let found = false;
      for (const s of g) if (s.id === id) { found = true; s.value = s16(s.value + v); }
      if (!found) {
        const free = g.find((s) => s.id === 0);
        if (!free) return fail();
        free.id = id;
        free.value = v;
      }
      return;
    }
    case "teleport":
      return teleportOp(host, token, st);
    case "removeability": {
      const id = a(0);
      let found = false;
      for (const s of host.grants()) {
        if (s.id === id) {
          found = true;
          if (id === ABILITY_LEARN_SPELL) host.purgeSpell(u16(s.value));
          s.id = 0;
          s.value = 0;
        }
      }
      return found ? undefined : fail();
    }
    case "nomonsters":
      // The slot loop runs only while more tokens follow, so a trailing `nomonsters` never refuses.
      if (more && host.roomMonsterIds().length > 0) return fail(a(0));
      return;
    case "monsters":
      return host.roomMonsterIds().length === 0 ? fail(a(0)) : undefined;
    case "needmonster":
      return host.roomMonsterIds().includes(a(0)) ? undefined : fail(a(1));
    case "summon":
      return host.summonMonster(a(0)) ? undefined : fail();
    case "message":
      tellMessage(host, a(0));
      return;
    case "takeitem": {
      const id = a(0);
      if (!host.removeInventoryItem(id)) {
        restoreTaken(host, st);
        return fail(a(1));
      }
      if (st.taken.length < 100) st.taken.push(id);
      return;
    }
    case "addexp":
      host.addQuestExp(a(0));
      return;
    case "giveitem": {
      const id = a(0);
      if (host.addInventoryItem(id, 0xfffe)) return;
      // Refused (no room / too heavy): the refusal text is CLRPRF'd (a carried leftover with it: F-312 G-3), the
      // item drops in the room, and the rest of the line is dropped with the status still 1.
      host.clearPrf?.();
      host.addRoomItem(id, false);
      return "stop";
    }
    case "hideitem":
      host.addRoomItem(a(0), true);
      return "stop"; // the line ends here, status 1 (v2.c: falls into)
    case "checkability": {
      const id = s16(a(0));
      if (!host.hasAbility(id)) return fail();
      return s16(host.abilityValue(id)) < a(1) ? fail() : undefined;
    }
    case "class":
      return p.classId !== s16(a(0)) ? fail() : undefined;
    case "race":
      return p.raceId !== s16(a(0)) ? fail() : undefined;
    case "goodaligned":
      return a(0) < s16(p.evilPoints) ? fail(a(1)) : undefined; // a(1): the fail message (driven: *-msg-*)
    case "evilaligned":
      return s16(p.evilPoints) < a(0) ? fail(a(1)) : undefined;
    case "minlevel": {
      const n = a(0);
      return n >= 0 && (n > 0xffff || u16(p.level) < n) ? fail(a(1)) : undefined;
    }
    case "maxlevel": {
      const n = a(0);
      return n < 0x10000 && (n < 0 || n < u16(p.level)) ? fail(a(1)) : undefined;
    }
    case "checkitem":
      return host.carriesItem(a(0)) ? undefined : fail(a(1));
    case "failitem":
      return host.carriesItem(a(0)) ? fail(a(1)) : undefined;
    case "text":
      longText(host, a(0), false);
      return;
    case "roomtext":
      longText(host, a(0), true);
      return;
    case "roomitem":
      return host.roomHasItem(a(0)) ? undefined : fail(a(1));
    case "failroomitem":
      return host.roomHasItem(a(0)) ? fail(a(1)) : undefined;
    case "clearitem":
      return host.clearRoomItem(a(0)) ? undefined : fail(a(1));
    case "addevil":
      p.evilPoints = s16(p.evilPoints + a(0));
      return;
    case "testability": {
      const id = s16(a(0)), v = a(1);
      if (!host.hasAbility(id)) return v >= 0 ? fail() : undefined;
      return v < s16(host.abilityValue(id)) ? fail() : undefined;
    }
    case "failability":
      return host.hasAbility(s16(a(0))) ? fail(a(1)) : undefined;
    case "remoteaction": {
      // The exit index is the ATOL's LOW word, kept only when non-negative and < 11. A missing
      // word reads 0 (driven `ra-three-args`: three words still act, on exit 0).
      const idx = s16(a(3));
      if (idx >= 0 && idx < 0xb) host.remoteAction(a(0), a(1), s16(a(2)), idx);
      return;
    }
    case "random": {
      const r = performRandomBlock(host, a(0));
      st.status = r;
      return r === ScriptStatus.Failed ? "stop" : undefined;
    }
    case "adddelay":
      p.actionDelay = (p.actionDelay + s8(a(0))) & 0xff;
      return;
    case "testskill":
    case "checkskill":
      return skillOp(host, token, op === "checkskill", st);
    case "givecoins":
      return giveCoinsOp(host, token);
    case "test_tournament":
      return host.tournamentRunning() ? undefined : fail();
    case "checkspell": { // the spell must be ACTIVE on the player (+0x40, 10 slots)
      const id = a(0);
      const on = id >= 0 && id <= 0xffff && p.activeSpells.some((s) => s != null && s.spellId === s16(id));
      if (on) return;
      performTextBlockAsSpecialCommand(host, a(1));
      st.status = ScriptStatus.Failed;
      return "stop";
    }
    case "flag": {
      // re-skips from the token START for its verb, so it compares `set`/`check`/`test`/`clear`
      // against "<n> <verb>" and never matches: every flag op is a no-op with status 1 (driven: `flag 3 set`
      // leaves +0x705 at 0). Only the 1..64 range check bites. No shipped block uses `flag` (census).
      const n = a(0);
      return n < 1 || n > 64 ? fail() : undefined;
    }
    case "learnspell":
      // no spell word reads 0 and fails the line (driven `ls-no-arg`)
      return learnSpellOp(host, a(0), st);
  }
}

function teleportOp(host: ScriptHost, token: string, st: LineState): "stop" | void {
  let room = 0;
  let map = 0;
  const area = TELEPORT_AREAS.find(([name]) => sameto(name, token));
  if (area) {
    const [name, m, ranges] = area;
    let range: [number, number];
    if (name === "teleport_silvermere") {
      range = ranges[genrnd(host.rng, 1, 0x12) - 1] ?? ranges[0];
    } else if (ranges.length === 2) {
      range = genrnd(host.rng, 1, 3) === 2 ? ranges[1] : ranges[0];
    } else {
      range = ranges[0];
    }
    room = genrnd(host.rng, range[0], range[1]);
    map = m;
  } else {
    const a = argsOf(token);
    room = a(0);
    map = a(1);
  }
  if (room === 0 || map === 0) return;
  if (!host.teleport(room, map)) {
    st.status = ScriptStatus.Failed;
    return "stop";
  }
}

function skillOp(host: ScriptHost, token: string, check: boolean, st: LineState): "stop" | void {
  const afterOp = skipWord(token);
  const skill = SKILLS.find(([name]) => sameto(name, afterOp));
  const cap = skill ? skill[1] : 100;
  const value = s16(skill ? skill[2](host.player) : 0);
  const a = argsOf(afterOp);
  if (!check) {
    // testskill <skill> <bonus> <failBlock>; with one number it is the BONUS and the block is 0.
    const bonus = a(0);
    const block = a(1);
    const roll = genrnd(host.rng, 0, cap);
    if (value < roll + bonus) {
      st.status = ScriptStatus.Failed;
      performTextBlockAsSpecialCommand(host, block);
      return "stop";
    }
    return;
  }
  // checkskill <skill> <min> <msg>
  if (value < a(0)) {
    tellMessage(host, s16(a(1)));
    st.status = ScriptStatus.Failed;
    return "stop";
  }
}

/** givecoins <n> [r|p|g|s|c]: the denomination letter (TOUPPER of the next word's first char); default copper. */
function giveCoinsOp(host: ScriptHost, token: string): void {
  const afterOp = skipWord(token);
  const n = atol(afterOp);
  const letter = skipWord(afterOp).charAt(0).toUpperCase();
  const denom = letter === "" ? -1 : "RPGSC".indexOf(letter);
  host.giveCoins(n, denom < 0 ? 4 : denom);
}

const p = (host: ScriptHost): Player => host.player;

/** `_SPELL_HAS_ABILITY`'s alignment-gate ids: refused by legal level 0-1 / 2-5 / 6-7. */
const LEGAL_GATE: [number, number, number[]][] = [
  [0, 1, [0x62, 0x61]],
  [2, 5, [0x61, 0x6f, 0x70]],
  [6, 7, [0x62, 0x6e, 0x70]],
];

/**
 * `_USER_CAN_USE_SPELL(player, spell)`: no class = no. The magery gate (mageryA set
 * the class's magic type +0x40 must equal it, and its magic level +0x42 must reach mageryB) is silent. The level
 * gate (spell level above the player's, unsigned) answers "too-powerful", whose caller prints the prefix. Then the
 * alignment gate: the spell carrying a refused ability for the player's legal level (`_GET_LEGAL_LEVEL`).
 */
export function userCanUseSpell(gd: GameData, player: Player, spell: SpellTemplate): true | "no" | "too-powerful" {
  const cls = gd.classes.get(player.classId);
  if (!cls) return "no";
  if (spell.mageryA !== 0 && (cls.castingType !== spell.mageryA || s16(cls.spellMultiplier) < s16(spell.mageryB))) return "no";
  if (u16(spell.level) > u16(player.level)) return "too-powerful";
  const legal = getLegalLevel(player.evilPoints);
  const gate = LEGAL_GATE.find(([lo, hi]) => legal >= lo && legal <= hi);
  if (gate && spell.abilities.some((ab) => gate[2].includes(ab.id))) return "no";
  return true;
}

function learnSpellOp(host: ScriptHost, id: number, st: LineState): "stop" | void {
  const spell = id === 0 ? undefined : host.gameData.spells.get(s16(id));
  if (!spell) {
    st.status = ScriptStatus.Failed;
    return "stop";
  }
  if (host.spellbookHas(spell.id)) return;
  const can = userCanUseSpell(host.gameData, p(host), spell);
  if (can !== true || !host.addSpell(spell.id)) {
    // the level gate PRFs its prefix (no line end) before the refusal: one line
    host.send(`${can === "too-powerful" ? dll("1118:23c6") : ""}${dllLine("1220:1a3")}`);
    st.status = ScriptStatus.Failed;
    return "stop";
  }
  host.send(dllLine("1220:1c9", spell.name));
}

// ------------------------------------------------------------------------------------------- runners

/**
 * `_PERFORM_SPECIAL_COMMAND(usrnum, block)` over the raw input line: per record, each line's
 * PATTERN (from the line start to the first `:` after it, which may lie on a later line — so a blank line
 * glues its newline into the next pattern and that line never matches) is `_WILDCARD_MATCH`ed against the
 * input; a match runs the rest of the line. Status 1 ends the scan; 0/2 go on to the next line. Returns the
 * last executed line's status (0 if none ran).
 */
export function performSpecialCommand(host: ScriptHost, blockId: number, input: string): ScriptStatus {
  const depth = traceDepth++;
  try {
    trace?.block({ block: blockId, mode: "pattern", depth });
    let last = ScriptStatus.NoMatch;
    let part = 0;
    for (const text of blockParts(host.gameData.textBlocks.get(blockId))) {
      let lineStart = 0;
      for (;;) {
        const colon = text.indexOf(":", lineStart);
        if (colon < 0) break;
        const pattern = text.slice(lineStart, colon);
        const nl = text.indexOf("\n", colon + 1);
        const actions = nl < 0 ? text.slice(colon + 1) : text.slice(colon + 1, nl);
        if (wildcardMatch(pattern, input)) {
          last = tracedLine(host, actions, { block: blockId, mode: "pattern", part, line: trace || playCounts.enabled ? lineOf(text, colon) : 0, depth });
          if (last === ScriptStatus.Done) return last;
        } else {
          trace?.line({ block: blockId, mode: "pattern", part, line: lineOf(text, colon), matched: false, status: ScriptStatus.NoMatch, stoppedAt: -1, depth });
        }
        if (nl < 0) break;
        lineStart = nl + 1;
      }
      part++;
    }
    return last;
  } finally {
    traceDepth = depth;
  }
}

/**
 * `(usrnum, block)` (the `random` op): one GENRDN(0,100) up front, then the first line whose
 * `N:` prefix is GREATER than the roll runs (N is a cumulative threshold). Returns that line's status.
 */
export function performRandomBlock(host: ScriptHost, blockId: number): ScriptStatus {
  const roll = genrnd(host.rng, 0, 100);
  const depth = traceDepth++;
  try {
    trace?.block({ block: blockId, mode: "random", depth, roll });
    let part = 0;
    for (const text of blockParts(host.gameData.textBlocks.get(blockId))) {
      let lineStart = 0;
      for (;;) {
        const colon = text.indexOf(":", lineStart);
        if (colon < 0) break;
        const nl = text.indexOf("\n", colon + 1);
        if (atol(text.slice(lineStart, colon)) > roll) {
          const at = { block: blockId, mode: "random" as const, part, line: trace || playCounts.enabled ? lineOf(text, colon) : 0, depth };
          return tracedLine(host, nl < 0 ? text.slice(colon + 1) : text.slice(colon + 1, nl), at);
        }
        trace?.line({ block: blockId, mode: "random", part, line: lineOf(text, colon), matched: false, status: ScriptStatus.NoMatch, stoppedAt: -1, depth });
        if (nl < 0) break;
        lineStart = nl + 1;
      }
      part++;
    }
    return ScriptStatus.NoMatch;
  } finally {
    traceDepth = depth;
  }
}

/**
 * `_PERFORM_TEXT_BLOCK_AS_SPECIAL_CO(usrnum, block)`: every line runs WHOLE (no pattern). The
 * first line of each record always runs; a later one runs only while the rest of the record still holds
 * a `:` somewhere. Status 1 ends the block.
 */
export function performTextBlockAsSpecialCommand(host: ScriptHost, blockId: number): ScriptStatus {
  const depth = traceDepth++;
  try {
    trace?.block({ block: blockId, mode: "whole", depth });
    let last = ScriptStatus.NoMatch;
    let part = 0;
    for (const text of blockParts(host.gameData.textBlocks.get(blockId))) {
      let start = 0;
      for (let line = 0; ; line++) {
        const nl = text.indexOf("\n", start);
        last = tracedLine(host, nl < 0 ? text.slice(start) : text.slice(start, nl), { block: blockId, mode: "whole", part, line, depth });
        if (last === ScriptStatus.Done) return last;
        if (nl < 0) break;
        start = nl + 1;
        if (text.indexOf(":", start) < 0) break;
      }
      part++;
    }
    return last;
  } finally {
    traceDepth = depth;
  }
}
