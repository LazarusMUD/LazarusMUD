/**
 * Room spells that move whoever is in the room (`SYS-platform-beta/nav-loop-room-spell-moves`, owner s581: keep these
 * places on loops and travel, name the condition, judge it per character). A room's spell (`rooms.json` `roomSpell`) is
 * cast on each occupant on arrival and on every other MEDIUM tick (engine `world/roomCast.ts`, `world/playerTicks.ts`).
 * Its ability 148 runs a text block through `_PERFORM_TEXT_BLOCK_AS_SPECIAL_CO` (engine `quests/script.ts`
 * performTextBlockAsSpecialCommand): each line runs whole, a failed test ends that line, and the first line that runs to
 * its end ends the block. A `random` op picks one line of its block by a roll of 0-100 (performRandomBlock: the first
 * line whose number is above the roll). A `teleport` moves the occupant.
 *
 * Crystal Lake (`sea 1/2/3`) carries off anyone without a log raft or wooden skiff (7 in 10 casts), puts a boater below
 * L50 aboard the Ancient Galleon half the time, and leaves a boater of L50+ almost always where they are (`sea 1`: 3 in
 * 101 casts aboard the Galleon). The forest at room 17/1642 (spell 1079) sends anyone not Good or Saint to its Landing.
 *
 * The rules kept are the block's top-level lines, each with its tests (`CommandNeed`, as a room special command's) and its
 * chance of a move once those pass. A test inside a `random` line is taken as passed (it could move you), and so is any
 * test a character can't be judged on (`nomonsters`, a skill roll): the chance is an upper bound.
 */

import { atol, blockParts, opOf } from "@lazarus/engine/src/shared/scriptText.js";
import { alignmentWords, type EvilBand } from "./alignment.js";
import type { CommandNeed } from "./gates.js";
import { castEffect, castHurt as hurtOf, saidAfter, type CastSpell, type CommandLookups, type CommandRoom } from "./specialCommands.js";

/**
 * A move chance per cast at or under this is "rare": the place stays on a lap and the runner walks back (a re-plan, `nav/travel.ts`
 * surprise). Above it the room keeps moving you on and the route search keeps out. 5% sits between the Galleon's 3% at
 * L50+ with a boat (`sea 1`) and the 17% sweep a boater below L50 still meets.
 */
export const DRIFT_RARE = 0.05;

/** One top-level line of the room spell's block: its tests, then its chance of moving you and where to, once they pass. */
export interface DriftRule {
  needs: CommandNeed[];
  /** The chance this line moves you, 0-1 (an upper bound: see the module comment). */
  p: number;
  /**
   * The line also tests something the client can't count on beforehand, taken as passed: an item in the room the data
   * doesn't fix there (`roomitem`, `failroomitem`, judged as a room special command's, `specialCommands.ts` readLine) or a
   * roll (`testskill`, `testability`). It may move you, so the route keeps out, but it is never a sure one-way drop
   * (`nav/route.ts` judgeDrift; `SYS-platform-beta/travel-oneway-jail-cell-script-tests`: the Jail Cell's `roomitem 1954`).
   */
  unsure?: true;
  /** Where its moves land ("map:room"); absent when one may land anywhere (a random teleport) or it never moves. */
  lands?: string[];
  /** The landing its moves most often reach (the route's one-way drop lands there, `nav/route.ts` `Traveller.drops`). */
  likely?: string;
  /**
   * The most HP the move takes once it lands: a damage spell the line casts after its teleport (the Dark Hole's `cast 1142`
   * ice fall). The room's own `harm` (`specialCommands.ts` roomHarm) can't see it: it hits in the landing room.
   */
  hurt?: DriftHurt;
  /**
   * The line's first message after its move that the mover reads (`specialCommands.ts` saidAfter): a room spell's teleport
   * shows no room, so this (line 1) is the sign the drop landed (`nav/travel.ts`).
   */
  said?: string;
  /**
   * The sign of a late move: one that comes when a spell the line casts on you ends, not at once (its 151 recast,
   * `_PERFORM_SPELL_TERMINATION_PLAYER`, engine `world/timedEffects.ts`, at the next MEDIUM tick), so the runner may already
   * have left the room when it shows (the Scorching Desert's sandstorm: 743 lasts 1, recasts 1387, whose block 4357 casts
   * 713, nav-desert-sandstorm-recast-move). Kept apart from `said`, which a drop's landing wait reads.
   */
  lateSaid?: string;
  /** Every move the line makes is late (`lateSaid`): none comes while you're still sure to be in the room. */
  late?: true;
  /**
   * The line moves you only once the room's own boss is gone (SYS-platform-beta/nav-no-way-raw-exits): it tests `nomonsters`
   * before its move, and the room has a permanent NPC (`rooms.json` `permNpc`, regenerated in its room: engine
   * `world/bootFill.ts`). `nomonsters` fails while any monster is in the room (engine `quests/script.ts`
   * not when trailing), so on arrival the boss holds the line shut and the block reads on; the move comes after the kill
   * (`said` tells the runner it landed). The boss's name. The Dark Cavern's spell 1371 (tb4227): monster 1013.
   */
  boss?: string;
  /**
   * The line moves you only once a script elsewhere clears a fixed item from the room (SYS-platform-beta/nav-no-way-script-teleports):
   * its `failroomitem` names a fixture the room is placed with (read alone it never runs) that some block's `clearitem` takes away
   * (engine `quests/script.ts` clearitem). Ancient Fortress 17:2980's spell 1361 (tb4120): the great hydra statue, which the
   * demon imp's "return" answer (tb4223) clears for the Golden Phoenix's and Demon Lord's drops. The fixture's name. Shut on the
   * way in, as `boss`.
   */
  cleared?: string;
}

/** A line the way in finds shut (`DriftRule.boss`, `DriftRule.cleared`): it moves you only after a kill or a quest step elsewhere. */
export const heldShut = (rule: DriftRule): boolean => !!rule.boss || !!rule.cleared;

/**
 * A landing cast's roll: top `max`, plus trunc(incr * level / lvls) at the mover's level capped at `cap` (above 0), as
 * the engine's `castNoTarget` scales a script's `cast` (the Dark Hole's ice fall: 60 + 7 a level, to level 65); its floor
 * `min` scales the same way by `minIncr` / `minLvls` (the ice fall: 50 + 4 a level) and never passes the top.
 */
export interface DriftHurt {
  max: number;
  incr?: number;
  lvls?: number;
  cap?: number;
  /** The lowest roll before level scaling; absent = unknown (read as 0). */
  min?: number;
  minIncr?: number;
  minLvls?: number;
}

const scaleAt = (h: DriftHurt, incr: number | undefined, lvls: number | undefined, level: number) => {
  if (!incr || !lvls) return 0;
  const lvl = h.cap && h.cap > 0 && level > h.cap ? h.cap : level;
  return Math.trunc((incr * lvl) / lvls);
};

/** The most HP the landing cast can take from a character of this level (`DriftHurt`). */
export function hurtAt(h: DriftHurt, level: number): number {
  return h.max + scaleAt(h, h.incr, h.lvls, level);
}

/** The least HP the landing cast takes from a character of this level (`DriftHurt`): its floor, never over `hurtAt`. */
export function leastAt(h: DriftHurt, level: number): number {
  return Math.min((h.min ?? 0) + scaleAt(h, h.minIncr, h.minLvls, level), hurtAt(h, level));
}

/** The worse of two hurts: the one with the higher top at level 65 (no level cap in the data is above it). */
const worseHurt = (a: DriftHurt | undefined, b: DriftHurt | undefined) => (!a ? b : !b ? a : hurtAt(b, 65) > hurtAt(a, 65) ? b : a);

/** Who a moving room leaves where they are: every listed condition at once. */
export interface RoomStay {
  /** The lowest level that stays. */
  level?: number;
  /** Carrying, from each group, any one item (one room's group: a log raft or a wooden skiff). */
  carry?: string[][];
  /** Evil points inside one of these bands (`nav/alignment.ts`). */
  evil?: EvilBand[];
  /** The rare moves left once the conditions hold, and where they land. */
  rare?: { p: number; lands: string[] };
}

export interface RoomDrift {
  /** The room spell's name ("sea 1"). */
  what: string;
  rules: DriftRule[];
  /**
   * Every rule that moves you is `late` (the 902 desert rooms under spell 683, whose only move is the sandstorm,
   * 0.15% a cast): the catalogue's planner walks them at no extra cost (`nav/route.ts` `driftFit`), as before the move was read.
   */
  late?: true;
  /** Who stays put, when the rules reduce to level / carry / alignment conditions; null when no one does; absent when they don't reduce. */
  stay?: RoomStay | null;
  /**
   * The classes a class filter leaves where they are (SYS-platform-beta/nav-no-way-other-teleports): a block whose lines test only
   * the class (and rolls) and move every other class surely. The Amber Fortress's spell 1337 (tb4244) sends all but
   * Priests, Warlocks, Mages and Druids (whose lines are a roll) back to the Grand Hallway 17:2982; the thieves' one (spell 1325; 17:2993,
   * tb4241) all but Missionaries, Ninjas, Thieves, Bards and Gypsies. In class order; absent for any other block.
   */
  classes?: string[];
}

/** A line's moves: their chance, each landing's share of it ("anywhere": a random teleport), and the most a landing cast takes. */
type Outcome = { p: number; lands: Map<string, number> | "anywhere"; hurt?: DriftHurt; said?: string; lateSaid?: string; now?: true };

const NONE: Outcome = { p: 0, lands: new Map() };
const landsAt = (key: string): Map<string, number> => new Map([[key, 1]]);
// cap: internal drift search depth of 8 rooms
const MAX_DEPTH = 8;

const arg = (token: string, k: number) => atol(token.trim().split(/\s+/)[k + 1] ?? "");

function merge(into: Outcome, add: Outcome, w: number): Outcome {
  if (w <= 0 || add.p <= 0) return into;
  let lands: Outcome["lands"] = "anywhere";
  if (into.lands !== "anywhere" && add.lands !== "anywhere") {
    lands = new Map(into.lands);
    for (const [k, share] of add.lands) lands.set(k, (lands.get(k) ?? 0) + w * add.p * share);
  }
  const hurt = worseHurt(into.hurt, add.hurt);
  const said = into.said ?? add.said;
  const lateSaid = into.lateSaid ?? add.lateSaid;
  const now = into.now ?? add.now;
  return { p: into.p + w * add.p, lands, ...(hurt ? { hurt } : {}), ...(said ? { said } : {}), ...(lateSaid ? { lateSaid } : {}), ...(now ? { now } : {}) };
}

interface Reader {
  look: CommandLookups;
  /** The room the spell is cast in, for its room-item tests (`roomItemTest`); absent: they're unsure. */
  room?: CommandRoom;
  depth: number;
  seen: Set<number>;
  /** Set by `roomItemTest` when the line's `failroomitem` fixture is one a script clears (`DriftRule.cleared`): its name. */
  cleared?: string;
}

/** Rolls: a line with one may move you, never surely (`DriftRule.unsure`). Room-item tests: `roomItemTest`. */
const UNSURE_OPS = new Set(["testskill", "testability"]);

/**
 * A room-item test judged on the room's own items, as a room special command's (`specialCommands.ts` readLine): "pass" for
 * a fixed item listed there (`roomitem`) or none listed (`failroomitem`), "never" for a fixed one listed (`failroomitem`:
 * the line never runs), else "unsure" (someone may have dropped or taken it). Undefined for any other op.
 */
function roomItemTest(token: string, r: Reader): "pass" | "never" | "held" | "unsure" | undefined {
  const op = opOf(token);
  if (op !== "roomitem" && op !== "failroomitem") return undefined;
  const id = arg(token, 0);
  const room = r.room;
  const listed = !!room && id !== 0 &&
    ((room.placed ?? []).includes(id) || [...(room.roomItems ?? []), ...(room.hiddenItems ?? [])].some((i) => i.itemId === id));
  const fixed = listed && !!r.look.fixed?.(id);
  if (op === "roomitem") return fixed ? "pass" : "unsure";
  if (!room || id === 0) return "unsure";
  if (!listed) return "pass";
  if (!fixed) return "unsure";
  // A fixture a script clears (`DriftRule.cleared`): shut until then, not never.
  if (r.look.cleared?.(id)) {
    r.cleared = r.look.itemName?.(id) ?? `item #${id}`;
    return "held";
  }
  return "never";
}

/** The ops a line tests the character with, as `CommandNeed`s; undefined for an op that is no such test. */
function needOf(token: string, look: CommandLookups): CommandNeed | "untestable" | "unsure" | undefined {
  if (UNSURE_OPS.has(opOf(token) ?? "")) return "unsure";
  const op = opOf(token);
  const item = (id: number) => look.itemName?.(id) ?? `item #${id}`;
  switch (op) {
    case "minlevel":
      return { k: "level", min: Math.max(0, arg(token, 0)), max: 0 };
    case "maxlevel":
      return { k: "level", min: 0, max: arg(token, 0) };
    case "checkitem":
      return { k: "carry", item: item(arg(token, 0)), has: true };
    case "failitem":
      return { k: "carry", item: item(arg(token, 0)), has: false };
    // The engine fails the line without it (quests/script.ts takeitem): the Grand Chamber's training key (tb4327).
    case "takeitem":
      return { k: "carry", item: item(arg(token, 0)), has: true };
    case "goodaligned":
      return { k: "alignment", min: -32768, max: arg(token, 0) };
    case "evilaligned":
      return { k: "alignment", min: arg(token, 0), max: 32767 };
    case "class":
      return { k: "class", allow: look.className?.(arg(token, 0)) ?? `#${arg(token, 0)}`, id: arg(token, 0) };
    case "race":
      return { k: "race", allow: look.raceName?.(arg(token, 0)) ?? `#${arg(token, 0)}` };
    case "nomonsters":
    case "monsters":
    case "needmonster":
    case "testskill":
    case "checkskill":
    case "checkability":
    case "testability":
    case "failability":
    case "checkspell":
    case "price":
    case "test_tournament":
      return "untestable";
    default:
      return undefined;
  }
}

/**
 * One line's actions: its tests (kept when `tests`, else taken as passed) and the chance it moves you once they pass. After
 * its move the line is read on only for a damage spell it casts on the one it moved (`hurt`).
 */
function readActions(actions: string, r: Reader, tests: CommandNeed[] | null, unsure?: { set: boolean }): Outcome {
  let moved: Outcome | null = null;
  const tokens = actions.split(":");
  const withSaid = (o: Outcome, i: number): Outcome => {
    const said = saidAfter(tokens.slice(i + 1), r.look);
    return said ? { ...o, said } : o;
  };
  for (const [i, token] of tokens.entries()) {
    const op = opOf(token);
    if (op === null) continue;
    if (moved) {
      if (op === "cast") {
        const spell = r.look.spell?.(arg(token, 0));
        const hurt: DriftHurt | undefined = spell ? worseHurt((moved as Outcome).hurt, hurtOf(spell)) : undefined;
        if (hurt) moved = { ...(moved as Outcome), hurt };
      }
      continue;
    }
    const held = roomItemTest(token, r);
    if (held === "never") return NONE;
    if (held === "held") continue;
    if (held !== undefined) {
      if (held === "unsure" && unsure) unsure.set = true;
      continue;
    }
    const need = needOf(token, r.look);
    if (need !== undefined) {
      if (need === "unsure") {
        if (unsure) unsure.set = true;
      } else if (need !== "untestable" && tests) tests.push(need);
      continue;
    }
    switch (op) {
      case "teleport": {
        if (/^teleport_/i.test(token.trim())) return { p: 1, lands: "anywhere", now: true };
        if (arg(token, 0) === 0 || arg(token, 1) === 0) continue;
        moved = withSaid({ p: 1, lands: landsAt(`${arg(token, 1)}:${arg(token, 0)}`), now: true }, i);
        continue;
      }
      case "cast": {
        const spell = r.look.spell?.(arg(token, 0));
        const to = spell && castEffect(spell).teleport;
        if (!to) {
          const later = spell ? recastMove(spell, r, tests, unsure) : NONE;
          if (later.p > 0) moved = later;
          continue;
        }
        // Its own line is the sign the move came when no message follows it (the Scorching Desert's sinkhole).
        const own = castSaid(spell, r.look);
        const signed = (o: Outcome): Outcome => (o.said || !own ? o : { ...o, said: own });
        if (to === "random") return signed({ p: 1, lands: "anywhere", now: true });
        moved = signed(withSaid({ p: 1, lands: landsAt(`${to.map}:${to.room}`), now: true }, i));
        continue;
      }
      case "random":
        // The line ends with its pick (none of the data's lines moves after a random).
        return randomBlock(arg(token, 0), r);
      case "hideitem":
        return NONE;
      default:
        continue;
    }
  }
  return moved ?? NONE;
}

/**
 * A cast that doesn't move you but whose end does: its 151 recast passes GENRDN(0,100) < chance (164, default 100) when it ends
 * (engine `world/timedEffects.ts` terminatePlayerSpell) and casts the recast spell on you (`_CAST_NO_TARGET(spell, usrnum, 2)`):
 * a teleport of its own, or its 148 block's first line that moves you (the block's tests go with the line's). Its sign is `lateSaid`.
 */
function recastMove(spell: CastSpell, r: Reader, tests: CommandNeed[] | null, unsure?: { set: boolean }): Outcome {
  const id = spell.abilities.find((a) => a.id === 151)?.value ?? 0;
  const chance = spell.abilities.find((a) => a.id === 164)?.value ?? 100;
  const again = id && r.depth < MAX_DEPTH ? r.look.spell?.(id) : undefined;
  if (!again || chance <= 0) return NONE;
  const odds = Math.min(101, chance) / 101;
  const late = ({ said, now: _now, ...o }: Outcome): Outcome => (o.p > 0 ? { ...o, p: o.p * odds, ...(said ?? o.lateSaid ? { lateSaid: said ?? o.lateSaid } : {}) } : NONE);
  const to = castEffect(again).teleport;
  if (to) {
    const own = castSaid(again, r.look);
    return late({ p: 1, lands: to === "random" ? "anywhere" : landsAt(`${to.map}:${to.room}`), ...(own ? { said: own } : {}) });
  }
  for (const a of again.abilities) {
    if (a.id !== 148 || !a.value || r.seen.has(a.value)) continue;
    const block = r.look.textBlock?.(a.value);
    if (!block) continue;
    const inner: Reader = { ...r, depth: r.depth + 1, seen: new Set([...r.seen, a.value]) };
    for (const line of wholeLines(block)) {
      const needs: CommandNeed[] = [];
      const o = readActions(line, inner, needs, unsure);
      if (o.p > 0) {
        tests?.push(...needs);
        return late(o);
      }
    }
  }
  return NONE;
}

/** A teleporting cast's own line 1 (`CastSpell.castMsg`), as `saidAfter` reads a message: the text before any %s, 8 letters or more. */
function castSaid(spell: CastSpell, look: CommandLookups): string | undefined {
  const line = spell.castMsg ? (look.phrase?.(spell.castMsg) ?? "").split("%s")[0]!.trim() : "";
  return line.length >= 8 ? line : undefined;
}

/** `performRandomBlock`: one roll of 0-100 picks the first line whose number is above it. */
function randomBlock(id: number, r: Reader): Outcome {
  if (!id || r.depth >= MAX_DEPTH || r.seen.has(id)) return NONE;
  const block = r.look.textBlock?.(id);
  if (!block) return NONE;
  const inner: Reader = { ...r, depth: r.depth + 1, seen: new Set([...r.seen, id]) };
  let out: Outcome = { p: 0, lands: new Map() };
  let covered = 0;
  for (const text of blockParts(block as Parameters<typeof blockParts>[0])) {
    let start = 0;
    for (;;) {
      const colon = text.indexOf(":", start);
      if (colon < 0) break;
      const nl = text.indexOf("\n", colon + 1);
      const top = Math.min(101, Math.max(0, atol(text.slice(start, colon))));
      if (top > covered) {
        out = merge(out, readActions(nl < 0 ? text.slice(colon + 1) : text.slice(colon + 1, nl), inner, null), (top - covered) / 101);
        covered = top;
      }
      if (nl < 0) break;
      start = nl + 1;
    }
  }
  return out;
}

/** The whole lines of a block, as `performTextBlockAsSpecialCommand` runs them. */
function wholeLines(block: { text: string; partTexts?: string[] }): string[] {
  return blockParts(block as Parameters<typeof blockParts>[0]).flatMap((t) => t.split("\n")).filter((l) => l.includes(":") || opOf(l) !== null);
}

/** One top-level line as a rule: its landings sorted, the likeliest named, the hurt kept when it moves. */
function ruleOf(needs: CommandNeed[], o: Outcome, unsure = false): DriftRule {
  const rule: DriftRule = { needs, p: Math.round(o.p * 1e4) / 1e4 };
  if (o.p <= 0) return rule;
  if (unsure) rule.unsure = true;
  if (o.lands !== "anywhere" && o.lands.size) {
    rule.lands = [...o.lands.keys()].sort();
    rule.likely = [...o.lands].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
  }
  if (o.hurt) rule.hurt = o.hurt;
  if (o.said) rule.said = o.said;
  if (o.lateSaid) rule.lateSaid = o.lateSaid;
  if (!o.now) rule.late = true;
  return rule;
}

/**
 * The room's permanent NPC's name when the line tests `nomonsters` with tokens after it (a trailing one never refuses) before
 * its first `teleport` (`DriftRule.boss`); undefined otherwise.
 */
function bossHeld(line: string, room: CommandRoom | undefined, look: CommandLookups): string | undefined {
  const npc = room?.permNpc ?? 0;
  if (!npc) return undefined;
  const tokens = line.split(":");
  for (const [i, token] of tokens.entries()) {
    const op = opOf(token);
    if (op === "teleport") return undefined;
    if (op === "nomonsters" && i < tokens.length - 1) return look.monsterName?.(npc) ?? `monster #${npc}`;
  }
  return undefined;
}

/** The room spell's moves, or undefined when it never moves anyone. */
export function roomDrift(spellId: number, look: CommandLookups, room?: CommandRoom): RoomDrift | undefined {
  const spell = spellId ? look.spell?.(spellId) : undefined;
  if (!spell) return undefined;
  const rules: DriftRule[] = [];
  const direct = castEffect(spell).teleport;
  if (direct) rules.push(ruleOf([], { p: 1, lands: direct === "random" ? "anywhere" : landsAt(`${direct.map}:${direct.room}`), now: true }));
  for (const a of spell.abilities) {
    if (a.id !== 148) continue;
    const ids = a.value ? [a.value] : Array.from({ length: Math.max(0, Math.min(50, spell.max - spell.min + 1)) }, (_, i) => spell.min + i);
    for (const id of ids) {
      const block = look.textBlock?.(id);
      if (!block) continue;
      for (const line of wholeLines(block)) {
        const needs: CommandNeed[] = [];
        const unsure = { set: false };
        const reader: Reader = { look, room, depth: 0, seen: new Set([id]) };
        const o = readActions(line, reader, needs, unsure);
        const rule = ruleOf(needs, o, unsure.set);
        const boss = rule.p > 0 ? bossHeld(line, room, look) : undefined;
        if (boss) rule.boss = boss;
        else if (rule.p > 0 && reader.cleared) rule.cleared = reader.cleared;
        rules.push(rule);
      }
    }
  }
  if (!rules.some((x) => x.p > 0)) return undefined;
  const drift: RoomDrift = { what: spell.name, rules };
  if (rules.every((x) => x.p <= 0 || x.late)) drift.late = true;
  const stay = stayOf(rules);
  if (stay !== undefined) drift.stay = stay;
  const classes = classesKept(rules, look.classList?.() ?? []);
  if (classes) drift.classes = classes;
  return drift;
}

/**
 * `RoomDrift.classes`: with every line testing only the class (a roll or `nomonsters` beside it is taken as passed), the classes
 * whose first line is a roll, rare, or missing. Undefined unless some class is moved surely and some kept.
 */
function classesKept(rules: readonly DriftRule[], all: readonly { id: number; name: string }[]): string[] | undefined {
  if (!all.length || !rules.some((r) => r.needs.some((n) => n.k === "class"))) return undefined;
  if (rules.some((r) => r.needs.some((n) => (n.k !== "class" || !n.allow) && n.k !== "opaque" && n.k !== "nomonsters"))) return undefined;
  // By id (client-class-gates-by-id): two classes a world names alike stay two.
  const kept = all.filter((c) => {
    const rule = rules.find((r) => !heldShut(r) && r.needs.every((n) => n.k !== "class" || (n.id !== undefined ? n.id === c.id : n.allow === c.name)));
    return !rule || rule.p <= DRIFT_RARE || !!rule.unsure;
  });
  return kept.length && kept.length < all.length ? kept.map((c) => c.name) : undefined;
}

/** One outcome of a cast exit's text block: where it lands (absent: the exit's own room) and what carried decides it. */
export interface SpellBranch {
  lands?: { map: number; room: number };
  needs: Extract<CommandNeed, { k: "carry" }>[];
}

/**
 * A type-0x16 exit's after-move spell as item-gated edges (`SYS-platform-beta/travel-checkitem-teleport-edge`): its block's
 * lines run first-pass-wins (`roomDrift`), so a line that only tests carried items and surely teleports to one room (or
 * never moves) is one edge, taken by whoever passes its tests and fails every earlier line's. The Earthen Catacombs
 * 16:2273 east casts 857 (tb2871: `checkitem 1281` teleports to 16:2431, else 16:2228). Undefined when a line rolls,
 * tests the room or anything but carried items, may land in more than one room, hurts, or when an earlier line with more
 * than one test would have to be negated (an "or" no edge can carry).
 */
export function spellBranches(spellId: number, look: CommandLookups): SpellBranch[] | undefined {
  const drift = roomDrift(spellId, look);
  if (!drift) return undefined;
  const out: SpellBranch[] = [];
  const failed: Extract<CommandNeed, { k: "carry" }>[] = [];
  for (const rule of drift.rules) {
    if (rule.unsure || rule.hurt || (rule.p !== 0 && rule.p !== 1)) return undefined;
    if (!rule.needs.every((n): n is Extract<CommandNeed, { k: "carry" }> => n.k === "carry")) return undefined;
    let lands: SpellBranch["lands"];
    if (rule.p === 1) {
      if (rule.lands?.length !== 1) return undefined;
      const [map, room] = rule.lands[0].split(":").map(Number);
      lands = { map, room };
    }
    out.push({ ...(lands ? { lands } : {}), needs: [...failed, ...rule.needs] });
    if (!rule.needs.length) return out;
    if (rule.needs.length > 1) return undefined;
    failed.push({ ...rule.needs[0], has: !rule.needs[0].has });
  }
  out.push({ needs: failed });
  return out;
}

// ---- who stays: the rules judged over every distinct character ----

interface Profile {
  level: number;
  items: ReadonlySet<string>;
  evil: number;
}

/** The first rule whose tests all pass for the profile, as the block runs; null when none does (no move). */
function ruleFor(rules: readonly DriftRule[], who: Profile): DriftRule | null {
  for (const rule of rules) {
    // The boss holds a `boss` line shut while it lives (`DriftRule.boss`), a fixture a `cleared` one: the block reads on.
    if (heldShut(rule)) continue;
    if (rule.needs.every((n) => passes(n, who))) return rule;
  }
  return null;
}

function passes(n: CommandNeed, who: Profile): boolean {
  switch (n.k) {
    case "level":
      return (n.min === 0 || who.level >= n.min) && (n.max === 0 || who.level <= n.max);
    case "carry":
      return who.items.has(n.item.toLowerCase()) === n.has;
    case "alignment":
      return who.evil >= n.min && who.evil <= n.max;
    default:
      return true;
  }
}

/** The move chance and landings for one character (`DriftRule`), 0 when no line moves them. */
export function driftFor(drift: RoomDrift, who: Profile): { p: number; lands?: string[] } {
  const rule = ruleFor(drift.rules, who);
  return rule ? { p: rule.p, ...(rule.lands ? { lands: rule.lands } : {}) } : { p: 0 };
}

/**
 * Who the room leaves put (a move chance at most `DRIFT_RARE`): the rules judged at every level, item and alignment
 * breakpoint they test, then read back as one level floor, one any-of item list and one set of alignment bands. Undefined
 * when they test something else (class, race) or the stayers aren't such a product; null when no one stays.
 */
function stayOf(rules: readonly DriftRule[]): RoomStay | null | undefined {
  const levels = new Set([1, 255]);
  const items = new Set<string>();
  const evils = new Set([-32768, 32767]);
  for (const rule of rules) {
    for (const n of rule.needs) {
      if (n.k === "level") {
        if (n.min) levels.add(n.min);
        if (n.max) levels.add(n.max + 1);
      } else if (n.k === "carry") items.add(n.item.toLowerCase());
      else if (n.k === "alignment") {
        evils.add(n.min);
        if (n.max < 32767) evils.add(n.max + 1);
      } else if (n.k !== "nomonsters") return undefined;
    }
  }
  const L = [...levels].filter((l) => l >= 1 && l <= 255).sort((a, b) => a - b);
  const E = [...evils].sort((a, b) => a - b);
  const kits: (string | null)[] = [null, ...[...items].sort()];
  const ok = (level: number, kit: string | null, evil: number) => {
    const p = driftFor({ what: "", rules: [...rules] }, { level, items: new Set(kit ? [kit] : []), evil }).p;
    return p <= DRIFT_RARE;
  };
  const stays: { level: number; kit: string | null; evil: number }[] = [];
  for (const level of L) for (const kit of kits) for (const evil of E) if (ok(level, kit, evil)) stays.push({ level, kit, evil });
  if (!stays.length) return null;
  const level = Math.min(...stays.map((s) => s.level));
  const kitSet = new Set(stays.map((s) => s.kit));
  const evilSet = new Set(stays.map((s) => s.evil));
  // A product: every combination of a staying level, kit and alignment stays.
  for (const l of L) {
    if (l < level) continue;
    for (const kit of kitSet) for (const evil of evilSet) if (!ok(l, kit, evil)) return undefined;
  }
  const stay: RoomStay = {};
  if (level > 1) stay.level = level;
  if (!kitSet.has(null)) stay.carry = [kits.filter((k): k is string => k !== null && kitSet.has(k))];
  if (evilSet.size < E.length) {
    const bands: [number, number][] = [];
    for (let i = 0; i < E.length; i++) {
      if (!evilSet.has(E[i])) continue;
      const hi = i + 1 < E.length ? E[i + 1] - 1 : 32767;
      const last = bands[bands.length - 1];
      if (last && last[1] + 1 === E[i]) last[1] = hi;
      else bands.push([E[i], hi]);
    }
    stay.evil = bands;
  }
  // The worst chance a stayer still meets, and where it lands.
  let worst = 0;
  const lands = new Set<string>();
  for (const s of stays) {
    const d = driftFor({ what: "", rules: [...rules] }, { level: s.level, items: new Set(s.kit ? [s.kit] : []), evil: s.evil });
    if (d.p > worst) worst = d.p;
    for (const k of d.lands ?? []) if (d.p > 0) lands.add(k);
  }
  if (worst > 0) stay.rare = { p: worst, lands: [...lands].sort() };
  return stay;
}

/**
 * Several moving rooms' conditions at once: the highest floor, every room's item group (one item from each), the bands
 * all allow. Null if any keeps everyone out.
 */
export function mergeStays(stays: readonly (RoomStay | null | undefined)[]): RoomStay | null | undefined {
  let out: RoomStay = {};
  let opaque = false;
  for (const s of stays) {
    if (s === null) return null;
    if (s === undefined) {
      opaque = true;
      continue;
    }
    if (s.level !== undefined) out.level = Math.max(out.level ?? 0, s.level);
    for (const group of s.carry ?? []) {
      const had = out.carry ?? [];
      // A group that holds the whole of another asks nothing more of a character who meets that one.
      if (had.some((g) => g.every((i) => group.includes(i)))) continue;
      out.carry = [...had.filter((g) => !group.every((i) => g.includes(i))), [...group].sort()];
    }
    if (s.evil) {
      const had = out.evil ?? [[-32768, 32767] as EvilBand];
      const both: [number, number][] = [];
      for (const a of had) for (const b of s.evil) {
        const lo = Math.max(a[0], b[0]), hi = Math.min(a[1], b[1]);
        if (lo <= hi) both.push([lo, hi]);
      }
      if (!both.length) return null;
      out.evil = both;
    }
    if (s.rare) {
      const lands = new Set([...(out.rare?.lands ?? []), ...s.rare.lands]);
      out.rare = { p: Math.max(out.rare?.p ?? 0, s.rare.p), lands: [...lands].sort() };
    }
  }
  if (opaque && !Object.keys(out).length) return undefined;
  return out;
}

/** The alignment words wholly inside the bands (the world's words, nav/alignment.ts), worst first (stayWords turns them round). */
export function evilWords(bands: readonly EvilBand[]): string[] {
  const inside = (w: EvilBand) => bands.some((b) => b[0] <= w[0] && b[1] >= w[1]);
  return alignmentWords().filter(({ band }) => inside(band)).map(({ word }) => word).reverse();
}

export const orList = (xs: readonly string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} or ${xs[xs.length - 1]}`);

/** The condition in the client's words: "level 50+, carrying a raft, Saint or Good". */
export function stayWords(stay: RoomStay): string {
  const parts: string[] = [];
  if (stay.level !== undefined) parts.push(`level ${stay.level}+`);
  if (stay.carry?.length) parts.push(`carrying ${stay.carry.map((g) => `a ${orList(g)}`).join(" and ")}`);
  if (stay.evil) parts.push(orList(evilWords(stay.evil).reverse()));
  return parts.join(", ");
}
