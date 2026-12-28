/**
 * Route search for the travel overlay (`SYS-platform-beta/nav-route`, spec
 * `mmud/docs/systems/client-navigation.md` §4.1): the shortest way, in steps, from the player's room to
 * a destination over the room graph, using only exits this character can go through. Special moves cost
 * a little more, so a plain walk wins a tie. The exit rules are the engine's (`nav/gates.ts`); an exit
 * the client can't judge for this character (a key it can't see, an unknown alignment) is not used.
 */

import { isClass } from "./classId.js";
import { judgeAlignment, type EvilBand } from "./alignment.js";
import { exitLands, movesOf, roomKey, type RoomExit, type RoomGraph, type RoomNode } from "../model/stream/room-graph.js";
import type { CommandNeed, ExitGate, Opener, RemoteLock, RemoteOpener } from "./gates.js";
import { DARK_BELOW, NO_OPENER_WHY, seesIn, UNBASHABLE_MOD } from "./gates.js";
import { QUEST_OUT_WHY, QUEST_WHY } from "./specialCommands.js";
import { judgeQuest, type QuestFloors } from "./questLearn.js";
import { DRIFT_RARE, heldShut, hurtAt, leastAt, orList, stayWords, type RoomDrift } from "./roomDrift.js";

/** A class or race name in the plural for a gate reason ("Thieves only", "Missionaries only", "no Dwarves"). */
export function plural(name: string): string {
  if (/f$/i.test(name)) return name.replace(/f$/i, "ves");
  if (/[^aeiou]y$/i.test(name)) return name.replace(/y$/i, "ies");
  if (/s$/i.test(name)) return name;
  return `${name}s`;
}

/** What the client knows of the character. Anything left out counts as unknown: gates on it aren't used. */
export interface Traveller {
  className?: string;
  /**
   * The class's id in the world (`classIdOf`, from the catalogue's `classes`): class gates, trainers and the fight window key on
   * it, so a class the world renames or adds is judged as itself (SYS-platform-beta/client-class-gates-by-id). Unknown: by name.
   */
  classId?: number;
  race?: string;
  level?: number;
  /**
   * The class's ceiling over `level` for a monster it takes on (`classWindow.ts` `windowOverFor`, the hidden offset the loops'
   * Suggested list uses): a key trip's droppers are judged by it (`dropperBand.ts`). Unknown: `WINDOW_OVER_RANGE.most`.
   */
  fightOver?: number;
  /** Coins carried, in copper. */
  copper?: number;
  /** Names of carried items, any case. */
  items?: readonly string[];
  /** Evil points (alignment exits). */
  evil?: number;
  /** The evil-point bands the character's `who` word allows (`nav/alignment.ts`), when the points aren't known. */
  evilBands?: readonly EvilBand[];
  /**
   * Has a light the run uses: a Light rule on a spell it knows, or a light in its kit (`travellerOf`). False: a search exit
   * in an always-dark room is not used (`SYS-platform-beta/nav-route-dark-search-exit`). Unknown (the catalogue's loops,
   * before the spellbook arrives): used, as before.
   */
  light?: boolean;
  /**
   * The strongest light carried (`CatalogItem.light`, `travellerOf`; nav-light-buy-on-way): a search in a room too dark
   * for the traveller's sight is taken when the room's light, the sight and this reach `DARK_BELOW`, lighting it first
   * (`light <item>` ahead of the search). Absent: none carried, or the catalogue is too old to say.
   */
  lamp?: { item: string; light: number };
  /** Carried items that stay after their last use (`CatalogItem.kept`), lower-cased: never "low" in the run's stock words. */
  keptItems?: readonly string[];
  /**
   * Buys a light on the way, for a search in a room too dark for it (`lightBuyPlan`; `SYS-platform-beta/nav-light-buy-on-way`,
   * owner s596). Set for a run the player chose it for ("Buy a Light First", `OneWayChoice` "light"), never by default.
   */
  buyLight?: boolean;
  /** Can pick locks (the engine's `picklock` capability: Picklocks above 0). */
  picklock?: boolean;
  /**
   * The Strength and Picklocks `st` prints (the `self` push), for a door's odds (`SYS-platform-beta/nav-door-odds-from-stats`):
   * a bash needs `str + mod` above 0, a pick `picklocks` and `picklocks + mod` above 0. Unknown: every verb is tried, as before.
   */
  str?: number;
  picklocks?: number;
  /**
   * The Agility `st` prints (the stat screen, `stream/matchers.ts`), for a jump's odds (`nav-sweep-unknown-ability-check`: a room
   * script's `testskill agility`). Unknown: a jump is refused as unknown, and the refusal asks for `stat`.
   */
  agi?: number;
  /**
   * May take a jump that can miss (`SYS-platform-beta/nav-sweep-unknown-ability-check`, owner s637 "ask each time"): a room
   * script's `testskill agility` whose miss drops you elsewhere (the Building Rooftops' `jump north`, the Old Mine's `jump west`).
   * Set for a run the player confirmed on the Jump warning, with this character's odds (`jumpOf`), never by default.
   */
  jumps?: boolean;
  /**
   * May type a phrase that casts a lasting state on you with no HP harm (`CommandNeed` opaque `cast`: the Altar of Blood's
   * `touch altar`, black gem; SYS-platform-beta/nav-gated-loop-altar-exit-cast, owner s768 "ask once"). Set for a run the
   * player confirmed on the Spell warning (`castOf`), never by default.
   */
  casts?: boolean;
  /**
   * The Traps `st` prints (the `self` push; `SYS-platform-beta/nav-trap-search-disarm`): above 0 the character can search for and
   * disarm a trap exit before walking through it (`TravelRunner.trapPrep`). Unknown or 0: walks through, as before.
   */
  traps?: number;
  /**
   * Lasting sight (race, class, gear; the `self` push), added to a dark room's light (`SYS-platform-beta/nav-dark-search-race-sight`):
   * a Dwarf (+75) searches the Sewer Tunnel (-175) with no light. Unknown: 0.
   */
  sight?: number;
  /**
   * The quest stages this character is known to have reached (`nav/questLearn.ts`, `nav-quest-step-earned`): ability -> the stage it
   * has at least, learned from the game's own text. Absent or lower than a script asks: the quest step stays refused.
   */
  questFloor?: QuestFloors;
  /**
   * Every quest-step and alignment test passes: only the loop catalogue's front door for a way in nothing else opens
   * (`nav/families.ts`, SYS-platform-beta/nav-loop-quest-alignment-front-door). Never set for a real character.
   */
  passesTests?: boolean;
  /** Maximum HP: a command move that hurts on the way (a fall) is taken only when it can't kill at full health. */
  maxHp?: number;
  /**
   * Starts in a room whose spell keeps moving this character (`nav/roomDrift.ts`): moving rooms are walked anyway, as the
   * way out (a boatless player swept into the lake). Set by the searches from the start room (`atStart`), not by callers.
   */
  adrift?: boolean;
  /**
   * Plans as a character the moving rooms leave put (`nav/families.ts`, the catalogue's loop builder): a moving room is
   * entered at `DRIFT_COST` more, unless its spell is one of `free` (the family's own rooms; "all": every one), or refused
   * when it moves everyone. The loop then names who it leaves put (`FamilyWhy.stay`).
   */
  driftFit?: { free?: ReadonlySet<string> | "all" };
  /**
   * May take a one-way drop (`SYS-platform-beta/nav-drift-fall-as-move`, owner s583): a moving room that surely moves this
   * character on (the Frozen Cavern's Dark Hole without climbing gear) is a move to its likeliest landing. Set for a run
   * the player confirmed knowing the way back needs the room's condition and the fall's hurt (`nav/useTravel.ts` plan
   * `oneWay`), never by default: a re-plan must not strand anyone unasked. A fall that can kill even at full health is
   * still taken (owner s585: warn that it can kill, don't refuse; `OneWay.lethal`), the runner resting to full first.
   */
  drops?: boolean;
  /**
   * Buys a moving room's carry item on the way (`keyBuyPlan`), as a key gate's (`SYS-platform-beta/nav-drift-buy-gear`,
   * owner s584): the rope and grapple that keeps the Dark Hole from dropping you, so the way back is open. Set for a run
   * the player chose it for on the one-way confirmation (`nav/useTravel.ts` plan `oneWay.gear`), never by default.
   */
  buyGear?: boolean;
  /**
   * Concealed exits this route has already opened from other rooms (`RemoteLock.id`, "map:room:direction"), by `openerPlan`'s
   * lever steps earlier on it. Never set by callers: an exit opened by someone else shows as passable in the room anyway.
   */
  opened?: ReadonlySet<string>;
}

/** `lever`: a phrase typed where the route stands, opening a concealed exit elsewhere (`openerPlan`); the step stays put. */
export type MoveKind = "walk" | "door" | "search" | "toll" | "key" | "text" | "trap" | "spell" | "hidden" | "command" | "drop" | "lever";

export interface RouteStep {
  /** The room (`roomKey`) the step is taken from, and the room it should reach. */
  from: string;
  to: string;
  /** What to send: a direction ("ne"), or a typed phrase ("go manhole"). */
  command: string;
  kind: MoveKind;
  /**
   * What the runner may send when the move is refused: for a door the verbs `open`, a key, `picklock` (for a character
   * who can) and `bash`, which Travel picks from what the door shows and sends the move only once it reads open
   * (`doorState.ts`, `doorVerbs`); for a lever's phrase or a hidden exit's `search`, the commands in turn, the move
   * again after each. Some repeat (RETRY_REPEATS, retryTries).
   */
  retry?: string[];
  /**
   * A try at a door a lever in another room toggles, before the walk to the lever (`openerPlan`,
   * `SYS-platform-beta/nav-remote-door-toggles`): through, the runner skips on past the lever legs; refused, it goes on to them.
   */
  probe?: true;
  /**
   * A lever phrase whose script line refuses while any monster is in the room (`nomonsters`; the Guardroom winch 12:2118,
   * block 2551): the runner pulls it only with the room clear (`SYS-platform-beta/nav-lever-nomonsters-refused`).
   */
  clear?: true;
  /** The phrase in `retry` that works by chance: typed until the way opens or `MAX_CHANCE_TRIES`, and then the run stops here. */
  chance?: string;
  /**
   * On a lap Skip the Boss cut (`nav/skipBoss.ts` `leverCut`): the stretch left out before this step, from this room and back to
   * it, through a lever that works only with no monster here. The runner walks it first when the room is clear
   * (`SYS-platform-beta/skip-boss-through-room-lever`).
   */
  behind?: RouteStep[];
}

/**
 * How often a retry command is tried before the next (DOOR_TRIES in doorState.ts holds the door verbs' counts; a search or a lever phrase is followed by the move again). A bash takes STR + the door's
 * bash modifier in 100 (doors.ts, F-057), so a bolted door can need many: the Bard's Room door (1:848 east, +1) after the
 * one-use room ticket stairs stranded s477's character after 5 (`SYS-platform-beta/bolted-door-bash-retry`). Each bash
 * can hurt (1 to 3 HP, one in four), so the bashes wait for a rest below the rest mark (`bashHurt`).
 */
/** Why a hidden exit in an always-dark room is left out for a traveller with no light: search fails in the dark. */
export const DARK_SEARCH_WHY = "a hidden exit in a dark room: searching needs a light";
/** A 7 / 0xb door whose odds are nil for this character (`nav-door-odds-from-stats`): `str + mod` and the pick both at or under 0. */
export const DOOR_ODDS_WHY = "a door too strong for you to bash or pick open";
/** A type-2 lock whose pick odds are nil (`picklocks + mod` at or under 0, Picklocks above 0). */
export const LOCK_ODDS_WHY = "a lock too hard for you to pick open";

/**
 * A door's odds for this character, in percent (the engine's `GENRDN(0,100) < chance`): `bash` = STR + para2 (`commands/doors.ts`),
 * `pick` = Picklocks + the door's modifier, 0 with no Picklocks (`commands/picklock.ts` skips the roll). Undefined when the
 * character's Strength and Picklocks aren't known yet.
 */
export function doorOdds(mod: number, who: Pick<Traveller, "str" | "picklocks">): { bash: number; pick: number } | undefined {
  if (who.str === undefined || who.picklocks === undefined) return undefined;
  return { bash: who.str + mod, pick: who.picklocks > 0 ? who.picklocks + mod : 0 };
}

export const RETRY_REPEATS: Readonly<Record<string, number>> = { picklock: 3, bash: 30, search: 10 };

/**
 * A refused move's retry commands in turn (the move again after each): each command repeated RETRY_REPEATS times. Travel
 * sends a lever phrase or a search this way; a shut door it reads instead (`doorState.ts`), so no blind `open` and move
 * between tries. The soak keeps this blind order for its bots (harness/soak/plannerSeed.ts). A picked lock leaves the door closed (picklock.ts pickSuccess: word 1; live, the 1:14 gate, session
 * 68), so each pick is followed by an `open`; after a failed pick the open just says it is locked. Also the soak's Travel
 * home (harness/soak/plannerSeed.ts), so its bots retry as the client does.
 */
export function retryTries(retry: readonly string[] | undefined): string[] {
  return (retry ?? []).flatMap((c) => {
    // The direction is the last word: `use <key> <dir>` names a key of one or more words first. An unlock (pick or key)
    // leaves the door closed (keyUnlock.ts), so `open` follows it.
    const words = c.split(" ");
    const verb = words[0];
    const one = verb === "picklock" || verb === "use" ? [c, `open ${words.at(-1)}`] : [c];
    return Array.from({ length: RETRY_REPEATS[verb] ?? 1 }, () => one).flat();
  });
}

export interface Route {
  steps: RouteStep[];
  /** The goal room reached (the nearest one, when there were several). */
  to: string;
  cost: number;
}

export interface NoRoute {
  /** Why not, for the player: "needs level 10 (Warrior gate)", "no way there". */
  why: string;
}

/** Rooms only ever asked about, never listed: a set, a map's keys, or a view of either. */
export type RoomSet = Pick<ReadonlySet<string>, "has" | "size">;

export interface RouteOptions {
  /** Rooms not to pass through (an avoided monster was seen there); the start and goals are exempt. */
  avoid?: ReadonlySet<string>;
  /** Exits not to take, as `exitKey(from, to)` (a move the game refused); unlike `avoid`, a goal gets no exemption. */
  avoidExits?: ReadonlySet<string>;
  /** Rooms never entered, goals included (Go Around Deadly Rooms, `TravelRunner.avoiding`); only the start is exempt. */
  shut?: RoomSet;
  /** Search no further than this cost (the loop build's local re-syncs); unbounded when absent. */
  maxCost?: number;
  /** `distancesFrom` only (a bot's way out): what entering a room costs on top of the step, and where each room was reached from. */
  price?: (room: string) => number;
  cameFrom?: Map<string, string>;
  /**
   * Searches one plan shares (`routeShare`; SYS-platform-beta/planner-route-reuse-perf): a plan's fallbacks ask the same start,
   * character and leniency many times over (a no-route plan ~125 searches, three in four repeats). Read only by `search`.
   */
  share?: RouteShare;
}

/**
 * The searches one plan shares: the first ask of a start, leniency and traveller runs `search` as it is; a second asks a whole
 * route tree, which answers every later ask from that start (`routeIn`: same heap, same arrivals, so the same route).
 * Not across plans: a traveller's kit, purse and the map stay put only for one.
 */
export interface RouteShare {
  asks: Map<string, number>;
  trees: Map<string, RouteTreeMaps>;
}

export function routeShare(): RouteShare {
  return { asks: new Map(), trees: new Map() };
}

/**
 * A traveller as a key: Sets sorted, so the same character keys the same however its sets were built; an empty set is left
 * out, as an absent one judges the same (`opened`: the opener chains start each search with an empty one).
 */
function travellerKey(who: Traveller): string {
  return JSON.stringify(who, (_k, v) => (v instanceof Set ? (v.size ? [...v].sort() : undefined) : v));
}

/** `search` from the plan's shared trees (`RouteShare`); undefined when it can't answer (options a tree ignores, a waiver other than the two named ones). */
function sharedSearch(graph: RoomGraph, from: string, goals: ReadonlySet<string>, who: Traveller, lenient: 0 | 1 | 2, opts: RouteOptions, waive?: Waive): Route | null | undefined {
  const share = opts.share;
  if (!share || opts.avoid || opts.avoidExits || opts.shut || opts.maxCost !== undefined || (waive && waive !== notNever && waive !== notKin)) return undefined;
  const key = `${from}|${lenient}|${waive === notNever ? "never" : waive === notKin ? "kin" : ""}|${travellerKey(who)}`;
  let tree = share.trees.get(key);
  if (!tree) {
    const asks = (share.asks.get(key) ?? 0) + 1;
    share.asks.set(key, asks);
    // cap: standing reason: one ask runs the plain search (cheaper when it finds a goal near); a repeat pays for the tree once
    if (asks < 2) return undefined;
    share.trees.set(key, (tree = routeTree(graph, from, who, lenient, waive)));
  }
  return routeIn(tree, from, [...goals]);
}

/**
 * The extra cost of a move into a moving room for a `driftFit` planner: another family's lap, and the approach the level
 * is judged on, go round it (a real character without the boat must) unless there is no other way. An approach that still
 * crosses one passes its condition on to the loop (`nav/families.ts` familyLap).
 */
export const DRIFT_COST = 1000;

/** The command for each exit direction (the engine's direction words, `commands/move.ts`). */
const SHORT: Record<string, string> = {
  north: "n", south: "s", east: "e", west: "w", northeast: "ne", northwest: "nw",
  southeast: "se", southwest: "sw", up: "u", down: "d",
};

/** Extra cost of each kind over a plain step: a walk wins a tie, and a trap is taken only to save real distance. */
export const COST: Record<MoveKind, number> = {
  walk: 1, hidden: 1, text: 1, key: 1.05, door: 1.3, toll: 1.5, search: 2, command: 2, spell: 3, trap: 5, drop: 5, lever: 2,
};

/**
 * The extra cost of a move that uses up a hard-to-get item (`ExitGate` command `spends`: the potion of levitation): more than
 * any walk on the map, so the route spends it only where nothing else leads (owner s796, nav-levitation-potion-route).
 */
// cap: standing reason: above any walk's cost on the largest map (Labyrinth laps run under 400 steps)
const SPEND_COST = 1_000;

/** A move this character may take and its cost (`lands`: a drop ends there, not in the exit's room), or why not. */
/**
 * `kin`: the refusal is a class or race rule (a class gate, a class filter, a phrase only some classes may use): one this
 * character can never meet, so the reason prefers a way in they can fix (`fixableFirst`).
 */
type Judged = { move: Omit<RouteStep, "from" | "to">; cost: number; lands?: string } | { refused: string; unknown?: boolean; kin?: true };

export const sameName = (a: string | undefined, b: string | undefined) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

type NeedVerdict = "pass" | { fail: string } | { unknown: string };

/** One special-command test for this character (`nav/specialCommands.ts`, the engine's `quests/script.ts` runOp). */
function judgeNeed(need: CommandNeed, who: Traveller): NeedVerdict {
  switch (need.k) {
    case "nomonsters":
      return "pass";
    case "damage": {
      const what = `${need.what}: up to ${need.max} HP`;
      if (who.maxHp === undefined || who.maxHp <= 0) return { unknown: what };
      return who.maxHp > need.max ? "pass" : { fail: what };
    }
    case "opaque":
      if (need.cast && who.casts) return "pass";
      return need.unknown ? { unknown: need.why } : { fail: need.why };
    case "quest": {
      if (who.passesTests) return "pass";
      // A stage the client has not seen reached refuses by name; one it knows rules the test out says so (nav-quest-step-earned).
      const v = judgeQuest(need.op, need.ability, need.n, who.questFloor, need.cap);
      return v === "pass" ? "pass" : { fail: v === "fail" ? QUEST_OUT_WHY : QUEST_WHY };
    }
    case "level": {
      const what = need.max ? ((need.min || 1) === need.max ? `level ${need.max}` : `levels ${need.min || 1}–${need.max}`) : `level ${need.min}+`;
      if (who.level === undefined) return { unknown: what };
      return (need.min === 0 || who.level >= need.min) && (need.max === 0 || who.level <= need.max) ? "pass" : { fail: what };
    }
    case "carry": {
      const what = need.has ? `needs ${need.item}` : `not while carrying ${need.item}`;
      if (!who.items) return { unknown: what };
      return who.items.some((i) => sameName(i, need.item)) === need.has ? "pass" : { fail: what };
    }
    case "class":
    case "race": {
      const mine = need.k === "class" ? who.className : who.race;
      const any = need.any ?? [need.allow];
      const what = need.any ? classesOnly(need.any) : `${plural(need.allow)} only`;
      if (!mine && (need.k !== "class" || who.classId === undefined)) return { unknown: what };
      if (need.k === "race") return any.some((a) => sameName(mine, a)) ? "pass" : { fail: what };
      const ids = need.anyIds ?? (need.id !== undefined ? [need.id] : undefined);
      return any.some((a, i) => isClass(who, ids?.[i], a)) ? "pass" : { fail: what };
    }
    case "alignment": {
      if (who.passesTests) return "pass";
      const what = "an alignment test";
      if (who.evil === undefined && who.evilBands) {
        const verdict = judgeAlignment(who.evilBands, need.min, need.max);
        return verdict === "open" ? "pass" : verdict === "closed" ? { fail: what } : { unknown: what };
      }
      if (who.evil === undefined) return { unknown: what };
      return who.evil >= need.min && who.evil <= need.max ? "pass" : { fail: what };
    }
    case "copper": {
      const what = need.copper % 100 === 0 ? `a fee of ${need.copper / 100} gold` : `a fee of ${need.copper} copper`;
      if (who.copper === undefined) return { unknown: what };
      return who.copper >= need.copper ? "pass" : { fail: what };
    }
    case "skill":
      return judgeSkill(need, who);
  }
}

/** The stat a `skill` need rolls on, from what the client knows of the character; undefined when it doesn't. */
export function statOf(stat: string, who: Traveller): number | undefined {
  return stat === "strength" ? who.str : stat === "agility" ? who.agi : stat === "picklocks" ? who.picklocks : stat === "traps" ? who.traps : undefined;
}

/** The stats `statOf` can know (the `self` push, the stat screen); a roll on any other is one Travel never judges. */
const KNOWN_STATS: ReadonlySet<string> = new Set(["strength", "agility", "picklocks", "traps"]);

/** The stat's name as `st` prints it ("Agility"). */
export const statName = (stat: string) => (stat === "unknown" ? "a stat" : stat.charAt(0).toUpperCase() + stat.slice(1).replace(/_hp$/, " HP"));

/**
 * The chance a `skill` need passes at this stat (`do_action_skill`): checkskill passes at `min` or more
 * testskill misses when `genrdn(0, cap) + mod` is above the stat, the roll 0 to cap - 1 (genrnd's top is exclusive,
 * engine combat/resolve.ts), so it passes on (stat - mod + 1) of the cap's rolls.
 */
export function skillChance(need: Extract<CommandNeed, { k: "skill" }>, value: number): number {
  if (need.min !== undefined) return value >= need.min ? 1 : 0;
  return Math.max(0, Math.min(need.cap, value - need.mod + 1)) / need.cap;
}

/** A chance as the player reads it: a whole percent, 1 to 99 while it can go either way. */
export const chancePct = (p: number) => (p <= 0 ? 0 : p >= 1 ? 100 : Math.min(99, Math.max(1, Math.round(p * 100))));

/** Why a jump this run didn't confirm is left out (owner s637: ask each time): its odds at this character's stat. */
export const jumpWhy = (p: number) => `a jump you make ${chancePct(p)}% of the time`;

/**
 * A `skill` need for this character (`nav-sweep-unknown-ability-check`, owner s637). A sure pass passes and a sure miss fails
 * ("needs more Strength"). A chance with no `miss` (the Guardroom winch: a miss only says so) passes, and is typed again on
 * a miss (`chanceTries`). A jump whose miss drops you (`miss`) passes only on a run that confirmed it (`Traveller.jumps`),
 * and never when its fall can kill at full health.
 */
function judgeSkill(need: Extract<CommandNeed, { k: "skill" }>, who: Traveller): NeedVerdict {
  const name = statName(need.stat);
  const value = statOf(need.stat, who);
  if (value === undefined) return KNOWN_STATS.has(need.stat) ? { unknown: `a roll on your ${name}` } : { fail: `a roll on your ${name}` };
  const p = skillChance(need, value);
  if (p <= 0) return { fail: `needs more ${name}` };
  if (p >= 1 || !need.miss) return "pass";
  if (need.miss.hurt) {
    if (who.level === undefined || who.maxHp === undefined || who.maxHp <= 0) return { unknown: "a jump whose fall hurts" };
    const hurt = hurtAt(need.miss.hurt, who.level);
    if (hurt >= who.maxHp) return { fail: `a jump whose fall can kill you: ${fallHp(hurt, leastAt(need.miss.hurt, who.level))}` };
  }
  return who.jumps ? "pass" : { fail: jumpWhy(p) };
}

/** A roll that refused only because the run didn't confirm it (a jump): it may still pass, so it never surely fails. */
function mayPass(need: CommandNeed, who: Traveller): boolean {
  if (need.k !== "skill") return false;
  const value = statOf(need.stat, who);
  return value !== undefined && skillChance(need, value) > 0;
}

/** Most times Travel types a chance phrase (a winch's Strength roll) at one place before it gives up. */
// cap: safety at most 10 tries at a chance phrase (a winch roll) at one place
export const MAX_CHANCE_TRIES = 10;

/**
 * How many times a phrase that works with chance `p` is likely typed (19 in 20), at most `MAX_CHANCE_TRIES`: what a route through
 * it costs. The runner itself goes on to `MAX_CHANCE_TRIES` (`SYS-platform-beta/nav-chance-lever-all-missed`).
 */
export function chanceTries(p: number): number {
  return p >= 1 ? 1 : p <= 0 ? 0 : Math.min(MAX_CHANCE_TRIES, Math.ceil(Math.log(0.05) / Math.log(1 - p)));
}

/**
 * Whether this character can work an opener (a lever's phrase, a room script's `remoteaction` line), and how many times it
 * is likely typed (`nav-sweep-hidden-exit-not-openable`, owner s637 "use when earned"): the item it uses up, then the line's tests.
 * `chance`: it may miss.
 * A failed test refuses by name and never shows the phrase (a password stays unsaid).
 */
export function judgeOpener(o: Opener, who: Traveller): { tries: number; chance?: true } | { fail: string } | { unknown: string } {
  if (o.item && !who.items) return { unknown: `needs ${o.item}` };
  if (o.item && !who.items!.some((i) => sameName(i, o.item))) return { fail: `needs ${o.item}` };
  let tries = 1;
  let chance = false;
  for (const need of o.needs ?? []) {
    const v = judgeNeed(need, who);
    if (v !== "pass") return v;
    if (need.k === "skill" && !need.miss) {
      const value = statOf(need.stat, who);
      if (value === undefined) continue;
      const p = skillChance(need, value);
      tries = Math.max(tries, chanceTries(p));
      chance ||= p < 1;
    }
  }
  return { tries, ...(chance ? { chance: true as const } : {}) };
}

/**
 * A special-command move: every earlier line the phrase matches must fail (one that may pass would run instead), then
 * this line's tests must pass. `lenient` 1 waives what turns on the character, 2 every test.
 */
function judgeCommand(gate: Extract<ExitGate, { k: "command" }>, who: Traveller, lenient: 0 | 1 | 2): Judged {
  const move: Judged = { move: { command: gate.phrase, kind: "command" }, cost: COST.command + (gate.spends ? SPEND_COST : 0) };
  if (lenient === 2) return move;
  for (const line of gate.before ?? []) {
    // An earlier line that surely fails for this character hands the phrase on; one that may pass would run instead.
    const verdicts = line.map((n) => judgeNeed(n, who));
    if (verdicts.some((v, i) => v !== "pass" && "fail" in v && line[i].k !== "opaque" && !mayPass(line[i], who) && !(line[i].k === "quest" && v.fail === QUEST_WHY))) continue;
    return { refused: `"${gate.phrase}" may do something else here`, unknown: verdicts.some((v) => v !== "pass" && "unknown" in v) };
  }
  for (const need of gate.needs) {
    const v = judgeNeed(need, who);
    if (v === "pass") continue;
    if ("unknown" in v) {
      if (lenient) continue;
      return { refused: v.unknown, unknown: true };
    }
    if (lenient && need.k !== "opaque" && need.k !== "quest") continue;
    return need.k === "class" || need.k === "race" ? { refused: v.fail, kin: true } : { refused: v.fail };
  }
  return move;
}

/** True when a typed phrase's tests surely pass for this character (a room script's item, `keyDetour.ts` scriptOffers). */
export function commandPasses(gate: Extract<ExitGate, { k: "command" }>, who: Traveller): boolean {
  return "move" in judgeCommand(gate, who, 0);
}

/**
 * Whether this character can take the exit, and how. For "why not", `lenient` 1 ignores the character
 * and 2 ignores every gate.
 */
export function judgeExit(exit: RoomExit, who: Traveller, lenient: 0 | 1 | 2 = 0, waive?: Waive): Judged {
  const through = judgeExitAt(exit, who, lenient);
  // A waived gate costs more than any walk, so the "why not" route crosses as few of this character's refusals as it
  // can: the Graveyard's class doors all lead on to the same Large Tomb halls, and a Ranger was told "Warriors only" for
  // the warrior door one step shorter than its own (owner s650 beta report).
  if (!lenient || !("move" in through)) return through;
  const strict = judgeExitAt(exit, who, 0);
  if ("move" in strict) return through;
  // `waive`: only these refusals are let through (`narrowWhys`), or only the exits it accepts (`openerPlan`: no "never" gate).
  const waived = !waive || (typeof waive === "function" ? waive(exit, strict) : waive.has(strict.refused));
  return waived ? { ...through, cost: through.cost + WAIVED_COST } : strict;
}

/** The extra cost of an exit a lenient search lets through that the character can't take (`judgeExit`). */
const WAIVED_COST = 10_000;

/** Which refusals a lenient search may let through (`judgeExit`): by reason, or by exit. */
type Waive = ReadonlySet<string> | ((exit: RoomExit, strict: { refused: string; unknown?: boolean; kin?: true }) => boolean);

/**
 * A gate no plan step ever passes (`gates.ts` "never": a door no one can bash open, a concealed exit no phrase opens, a
 * spell exit): `openerPlan` looks for its remote lock on a route that waives every gate but these
 * (SYS-platform-beta/travel-opener-plan-never-gates: the Darkened Tunnels Throne Room's waived route ran through the
 * unbashable 15:731 / 15:680 / 15:401 doors and so never met lock 15:477).
 */
export const notNever = (exit: RoomExit) => exit.gate?.k !== "never";

function judgeExitAt(exit: RoomExit, who: Traveller, lenient: 0 | 1 | 2): Judged {
  let through = judgeGate(exit, who, lenient);
  if (!("move" in through)) return through;
  // The room it lands in may move this character on (`nav-loop-room-spell-moves`, every move in, whatever its kind).
  if (exit.drift && lenient && !who.adrift && who.drops && !who.driftFit) {
    // A gate-waiving search (the reason for no route) still lands where a sure drop lands, as the plain search does: it waives
    // gates, not moves. Without it every place past a one-way drop read "no way to walk there" (SYS-platform-beta/nav-no-way-raw-exits:
    // the Hedge Maze past the Deep Black Pit's drop, behind the ancient key's door 17:2862 w).
    const drift = judgeDrift(exit.drift, who);
    if (drift !== "pass" && "drop" in drift) return { move: { ...through.move, kind: "drop" }, cost: through.cost + COST.drop, lands: drift.drop.lands };
  } else if (exit.drift && !lenient && !who.adrift) {
    if (who.driftFit) {
      if (exit.drift.stay === null) return { refused: driftText(exit.drift) };
      const free = who.driftFit.free;
      // A room whose only move is late (`RoomDrift.late`, the desert's sandstorm) costs nothing extra: the runner re-plans after it.
      if (free !== "all" && !free?.has(exit.drift.what) && !exit.drift.late && !exit.drift.rules.every((r) => r.p <= 0 || heldShut(r))) through = { ...through, cost: through.cost + DRIFT_COST };
    } else {
      const drift = judgeDrift(exit.drift, who);
      if (drift !== "pass") {
        if (!("drop" in drift)) return drift;
        return { move: { ...through.move, kind: "drop" }, cost: through.cost + COST.drop, lands: drift.drop.lands };
      }
    }
  }
  // The room beyond may refuse by level (`nav-room-level-gate`, rooms-layout.ts roomLevelCaps): every exit move runs the
  // check but a sprung trap, which goes through regardless. Room commands are teleports, not exit moves.
  if (exit.roomMax === undefined || exit.gate?.k === "trap" || exit.gate?.k === "command") return through;
  const what = roomCapText(exit.roomMax);
  if (who.level === undefined) return lenient ? through : { refused: what, unknown: true };
  return who.level <= exit.roomMax || lenient ? through : { refused: what };
}

/**
 * SYS-platform-beta/nav-loop-room-spell-moves (owner s581: do what the game intended): a room whose spell moves its
 * occupants is entered only by a character it leaves where they are. The spell's block runs its first line whose tests
 * pass (`nav/roomDrift.ts`); that line's chance of a move above `DRIFT_RARE` refuses. A test the client can't judge for
 * this character, before a line that settles it, is unknown.
 */
export function judgeDrift(drift: RoomDrift, who: Traveller): "pass" | { refused: string; unknown?: boolean; kin?: true } | { drop: Drop } {
  // A line that may move you (`DriftRule.unsure`) is no sure drop: a drop-taker looks on to a sure line below it, and with
  // none the room is refused (it may still move them), never taken (`SYS-platform-beta/travel-oneway-jail-cell-script-tests`).
  let maybe = false;
  for (const rule of drift.rules) {
    // A line that moves you only once the room's boss is gone, or a quest clears a fixture (`heldShut`), doesn't run on the way in.
    if (heldShut(rule)) continue;
    const verdicts = rule.needs.map((n) => judgeNeed(n, who));
    if (verdicts.some((v) => v !== "pass" && "fail" in v)) continue;
    const unknown = verdicts.some((v) => v !== "pass");
    if (rule.unsure && rule.p > DRIFT_RARE) {
      if (!who.drops) return { refused: MAY_MOVE, ...(unknown ? { unknown: true } : {}) };
      maybe = true;
      continue;
    }
    if (rule.p <= DRIFT_RARE) return unknown ? { refused: driftText(drift), unknown: true } : "pass";
    if (unknown) return { refused: driftText(drift), unknown: true };
    // A class filter (`RoomDrift.classes`) is no drop: it only sends the wrong classes back the way they came.
    if (!who.drops || rule.p < 1 - DRIFT_RARE || !rule.likely || drift.classes) return drift.classes ? { refused: driftText(drift), kin: true } : { refused: driftText(drift) };
    // A one-way drop (`Traveller.drops`): a sure move to one likeliest landing, with its landing cast's top roll at the
    // mover's level (`hurtAt`) and its floor (`leastAt`). One that can or will kill at full health is still a drop: the
    // confirmation says so (`OneWay.lethal`, `OneWay.certain`; owner s585, s587).
    let hurt = 0;
    let least = 0;
    if (rule.hurt) {
      if (who.level === undefined || who.maxHp === undefined || who.maxHp <= 0) return { refused: "a fall that hurts", unknown: true };
      hurt = hurtAt(rule.hurt, who.level);
      least = leastAt(rule.hurt, who.level);
    }
    return { drop: { lands: rule.likely, hurt, least, what: drift.what, ...(rule.said ? { said: rule.said } : {}) } };
  }
  return maybe ? { refused: MAY_MOVE } : "pass";
}

/** A moving room whose only moves for this character hang on a roll or an item in the room (`DriftRule.unsure`). */
const MAY_MOVE = "a room whose spell may move you elsewhere";

/** A one-way drop through a moving room (`Traveller.drops`): where it lands and the most HP the fall takes there. */
export interface Drop {
  lands: string;
  hurt: number;
  /** The least HP the fall takes at this character's level (its lowest roll). */
  least: number;
  /** The room spell's name (as for spell 1144). */
  what: string;
  /** The line the mover reads once the drop lands (`DriftRule.said`); the landing shows no room. */
  said?: string;
}

/** A fall's damage in words: one number when it can't vary ("40 HP"), else its top ("up to 63 HP"). */
export function fallHp(hurt: number, least: number): string {
  return least >= hurt ? `${hurt} HP` : `up to ${hurt} HP`;
}

/** A moving room's reason, in the planner's words: "a room that moves you unless level 50+, carrying a raft". */
export function driftText(drift: RoomDrift): string {
  const words = drift.stay ? stayWords(drift.stay) : "";
  if (words) return `a room that moves you unless ${words}`;
  // A class filter (`RoomDrift.classes`): worded as a class gate is ("Mages only").
  return drift.classes ? classesOnly(drift.classes) : "a room that moves whoever is in it";
}

/** Classes in a gate reason: "Priests, Warlocks, Mages or Druids only". */
export const classesOnly = (classes: readonly string[]) => `${orList(classes.map(plural))} only`;

/** Whether the room's spell keeps moving this character: they're adrift there, and the moving rooms round it are the way out. */
export function atStart(graph: RoomGraph, from: string, who: Traveller): Traveller {
  const drift = graph.rooms.get(from)?.drift;
  if (!drift || who.adrift) return who;
  const v = judgeDrift(drift, who);
  return v !== "pass" && !("unknown" in v && v.unknown) ? { ...who, adrift: true } : who;
}

/** The level-capped room's reason, in the planner's words for a level gate. */
const roomCapText = (max: number) => (max > 0 ? `levels 1–${max}` : "a room that turns everyone away");

/** Whether an exit can stop this character: a gate, or a level-capped room beyond (`lapStepRefused`, `lapGates`). */
/** The `use <key> <dir>` line for a door's key when the traveller carries it (engine keyUnlock.ts, F-164), else null. */
function keyHeld(key: string | undefined, who: Traveller): ((dir: string) => string) | null {
  if (!key || !who.items?.some((i) => sameName(i, key))) return null;
  return (dir) => `use ${key.toLowerCase()} ${dir}`;
}

const mayRefuse = (exit: RoomExit) => !!exit.gate || exit.roomMax !== undefined || !!exit.drift;

/** The retries of a step this room's phrases open: each phrase once, one that works by chance up to the cap (the move goes after each). */
function pulls(openers: readonly Opener[], who: Traveller): Pick<RouteStep, "retry" | "chance"> {
  const chancy = (o: Opener) => { const v = judgeOpener(o, who); return "tries" in v && v.chance === true; };
  const chance = openers.find(chancy)?.phrase;
  return { retry: openers.flatMap((o) => Array<string>(chancy(o) ? MAX_CHANCE_TRIES : 1).fill(o.phrase)), ...(chance ? { chance } : {}) };
}

function judgeGate(exit: RoomExit, who: Traveller, lenient: 0 | 1 | 2): Judged {
  const gate: ExitGate | undefined = exit.gate;
  const dir = SHORT[exit.direction.toLowerCase()];
  const step = (kind: MoveKind, extra: Partial<RouteStep> = {}): Judged => ({ move: { command: dir, kind, ...extra }, cost: COST[kind] });
  if (!gate) return dir ? step("walk") : { refused: `an exit the client can't name (${exit.direction})` };
  if (gate.k === "text") return { move: { command: gate.phrase, kind: "text" }, cost: COST.text };
  if (gate.k === "command") return judgeCommand(gate, who, lenient);
  // Before the name check: a held lair's way on (`whyMoves`) has no direction, and only the every-gate-waived search, which
  // nothing walks, takes a "never" gate.
  if (gate.k === "never") return lenient === 2 && !gate.solid ? step("walk") : { refused: gate.why };
  if (!dir) return { refused: `an exit the client can't name (${exit.direction})` };
  const unknown = (what: string): Judged => (lenient ? step("walk") : { refused: what, unknown: true });
  const fails = (why: string): Judged => (lenient ? step("walk") : { refused: why });
  switch (gate.k) {
    case "timed":
      return step("walk");
    case "door": {
      // A 7 / 0xb (`mod` set) with known stats: a verb whose odds are nil is left out, and both nil refuses the door
      // (nav-door-odds-from-stats). A type-2 closed door (no `mod`) only needs `open`.
      const odds = gate.mod === undefined ? undefined : doorOdds(gate.mod, who);
      const stuck = (gate.mod !== undefined && gate.mod <= UNBASHABLE_MOD) || (!!odds && odds.bash <= 0 && odds.pick <= 0);
      // A door a lever toggles (nav-remote-door-toggles). A toggle shuts an open door, so the move goes first: refused,
      // the lever here is worked and the move tried again; levers elsewhere are `openerPlan`'s, after a try at the door.
      const held = gate.lever?.filter((o) => "tries" in judgeOpener(o, who));
      // Its key, carried (travel-route-keys): `use <key> <dir>` unlocks it whatever the odds, so it goes before a pick or
      // a bash (owner s607), and a door no one can bash is passable with it.
      const key = keyHeld(gate.key, who);
      if (stuck && key) return step("door", { retry: [`open ${dir}`, key(dir)] });
      if (stuck && gate.key && !gate.lever && !gate.remote) return who.items ? fails(`needs ${gate.key}`) : unknown(`needs ${gate.key}`);
      if (stuck && gate.lever) {
        if (held?.length) return step("door", pulls([held[0]], who));
        const v = judgeOpener(gate.lever[0], who);
        return "unknown" in v ? unknown(v.unknown) : "fail" in v ? fails(v.fail) : fails(DOOR_ODDS_WHY);
      }
      if (stuck && gate.remote) return who.opened?.has(gate.remote.id) || lenient === 2 ? step("door") : remoteRefusal(gate.remote, who, REMOTE_DOOR_WHY);
      if (odds && odds.bash <= 0 && odds.pick <= 0) return key ? step("door", { retry: [`open ${dir}`, key(dir)] }) : fails(DOOR_ODDS_WHY);
      const pick = odds ? odds.pick > 0 : who.picklock;
      const bash = !odds || odds.bash > 0;
      const lever = held?.length ? [held[0].phrase] : [];
      const door = step("door", { retry: [...lever, `open ${dir}`, ...(key ? [key(dir)] : []), ...(pick ? [`picklock ${dir}`] : []), ...(bash ? [`bash ${dir}`] : [])] });
      // A harder door (a negative bash / pick modifier) costs more, so an easier way of near length wins; not with its key.
      return gate.mod && gate.mod < 0 && !key && "move" in door ? { ...door, cost: door.cost - gate.mod / 50 } : door;
    }
    case "locked": {
      const odds = doorOdds(gate.mod ?? 0, who);
      const can = odds ? who.picklocks! > 0 : who.picklock;
      // Its key, carried (travel-route-keys): tried first, then a pick when the odds allow; an unlock leaves it closed.
      const key = keyHeld(gate.key, who);
      if (key) return step("door", { retry: [key(dir), ...(can && !(odds && odds.pick <= 0) ? [`picklock ${dir}`] : [])] });
      if (gate.key && !who.items && !can) return unknown(`needs ${gate.key}`);
      if (can === undefined) return unknown("a locked door");
      if (!can) return fails(gate.key ? `a locked door: picklock or the ${gate.key} opens it` : "a locked door: picklock opens it");
      return odds && odds.pick <= 0 ? fails(gate.key ? `${LOCK_ODDS_WHY}; the ${gate.key} opens it` : LOCK_ODDS_WHY) : step("door", { retry: [`picklock ${dir}`] });
    }
    case "hidden": {
      if (gate.search) {
        // Too dark when the room's light plus the searcher's sight is under the engine's floor (`canSee`).
        const tooDark = gate.dark !== undefined && !seesIn(gate.dark, who.sight);
        if (!tooDark || who.light !== false) return step("search", { retry: [`search ${dir}`] });
        // A carried light bright enough (nav-light-buy-on-way): lit before the search; "already lit" costs nothing.
        const lamp = who.lamp && seesIn(gate.dark!, who.sight, who.lamp.light) ? who.lamp : undefined;
        return lamp ? step("search", { retry: [`light ${lamp.item}`, `search ${dir}`] }) : fails(DARK_SEARCH_WHY);
      }
      if (gate.remote) return who.opened?.has(gate.remote.id) || lenient === 2 ? step("hidden") : remoteRefusal(gate.remote, who, REMOTE_WHY);
      if (!gate.open) return step("hidden");
      // A concealed exit this room's phrases unlock (`concealedOpeners`): the move, and when it is refused, each phrase. A
      // room script's phrase is typed only once its tests pass, and a chance one again on a miss (owner s637 "use when earned").
      for (const o of gate.open) {
        const v = judgeOpener(o, who);
        if ("unknown" in v) return unknown(v.unknown);
        if ("fail" in v) return fails(v.fail);
      }
      return step("hidden", pulls(gate.open, who));
    }
    case "trap":
      return step("trap");
    case "spell":
      // A cast exit split by what is carried (travel-checkitem-teleport-edge): this edge is the outcome its needs pick.
      for (const need of gate.needs ?? []) {
        const v = judgeNeed(need, who);
        if (v === "pass") continue;
        return "unknown" in v ? unknown(v.unknown) : fails(v.fail);
      }
      return step("spell");
    case "key":
      if (!who.items) return unknown(`needs ${gate.item}`);
      return who.items.some((i) => sameName(i, gate.item)) ? step("key") : fails(`needs ${gate.item}`);
    case "toll":
      if (who.copper === undefined) return unknown(`a toll of ${gate.gold} gold`);
      return who.copper >= gate.gold * 100 ? step("toll") : fails(`a toll of ${gate.gold} gold`);
    case "class":
    case "race": {
      const mine = gate.k === "class" ? who.className : who.race;
      const what = gate.allow ? `${plural(gate.allow)} only` : `no ${plural(gate.deny ?? "")}`;
      if (!mine && (gate.k !== "class" || who.classId === undefined)) return unknown(what);
      const same = (name: string | undefined) => (gate.k === "class" ? isClass(who, gate.id, name) : sameName(mine, name));
      const ok = gate.allow ? same(gate.allow) : !same(gate.deny);
      return ok || lenient ? step("walk") : { refused: what, kin: true };
    }
    case "level": {
      const what = gate.max ? `levels ${gate.min || 1}–${gate.max}` : `level ${gate.min}+`;
      if (who.level === undefined) return unknown(what);
      const ok = (gate.min === 0 || who.level >= gate.min) && (gate.max === 0 || who.level <= gate.max);
      return ok ? step("walk") : fails(what);
    }
    case "alignment": {
      if (who.passesTests) return step("walk");
      const what = "an alignment gate";
      if (who.evil === undefined && who.evilBands) {
        const verdict = judgeAlignment(who.evilBands, gate.min, gate.max);
        return verdict === "open" ? step("walk") : verdict === "closed" ? fails(what) : unknown(what);
      }
      if (who.evil === undefined) return unknown(what);
      return who.evil >= gate.min && who.evil <= gate.max ? step("walk") : fails(what);
    }
  }
}

/** A binary min-heap on cost. */
class Heap {
  private items: { key: string; cost: number }[] = [];
  get size() {
    return this.items.length;
  }
  push(key: string, cost: number) {
    const a = this.items;
    a.push({ key, cost });
    for (let i = a.length - 1; i > 0; ) {
      const p = (i - 1) >> 1;
      if (a[p].cost <= a[i].cost) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop(): { key: string; cost: number } {
    const a = this.items;
    const top = a[0];
    const last = a.pop()!;
    if (a.length > 0) {
      a[0] = last;
      for (let i = 0; ; ) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l].cost < a[m].cost) m = l;
        if (r < a.length && a[r].cost < a[m].cost) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

/** The key of one exit, for `RouteOptions.avoidExits`. */
export const exitKey = (from: string, to: string) => `${from}>${to}`;
/**
 * The `avoidExits` key of a step: a room command's move (`use chime`) apart from the exit between the same rooms, so a
 * refused bolted door (1:1182 -> 1:65) leaves the chime that lands there too (`SYS-platform-beta/nav-chime-route-untested`).
 */
export const stepKey = (s: { from: string; to: string; command: string; kind: MoveKind }) =>
  s.kind === "command" || s.kind === "lever" ? `${s.from}>${s.to}>${s.command.trim().replace(/\s+/g, " ").toLowerCase()}` : exitKey(s.from, s.to);

export function search(graph: RoomGraph, from: string, goals: ReadonlySet<string>, who: Traveller, lenient: 0 | 1 | 2, opts: RouteOptions = {}, waive?: Waive): Route | null {
  const shared = sharedSearch(graph, from, goals, who, lenient, opts, waive);
  if (shared !== undefined) return shared;
  const { avoid, avoidExits, shut, maxCost = Infinity } = opts;
  const best = new Map<string, number>([[from, 0]]);
  const came = new Map<string, RouteStep>();
  const heap = new Heap();
  heap.push(from, 0);
  while (heap.size > 0) {
    const { key, cost } = heap.pop();
    if (cost > (best.get(key) ?? Infinity)) continue;
    if (goals.has(key)) {
      const steps: RouteStep[] = [];
      for (let at = key; at !== from; ) {
        const s = came.get(at)!;
        steps.push(s);
        at = s.from;
      }
      return { steps: steps.reverse(), to: key, cost };
    }
    const room = graph.rooms.get(key);
    if (!room) continue;
    for (const exit of lenient === 2 ? whyMoves(graph, room) : movesOf(room)) {
      const to = exitLands(exit);
      if (to === key || !graph.rooms.has(to)) continue;
      if (shut?.has(to) || (avoid?.has(to) && !goals.has(to))) continue;
      const judged = judgeExit(exit, who, lenient, waive);
      if (!("move" in judged)) continue;
      const at = judged.lands ?? to;
      if (judged.lands && (at === key || shut?.has(at) || (avoid?.has(at) && !goals.has(at)))) continue;
      if (avoidExits?.has(stepKey({ from: key, to: at, ...judged.move }))) continue;
      const next = cost + judged.cost;
      if (next > maxCost || next >= (best.get(at) ?? Infinity)) continue;
      best.set(at, next);
      came.set(at, { from: key, to: at, ...judged.move });
      heap.push(at, next);
    }
  }
  return null;
}

/** Added to a reason when a gate on the way was unknown rather than failed. */
/**
 * The refusal for an exit only openers in other rooms open: the need of the first one this character can't work, and where it
 * is ("needs more Strength (to open it from the Guardroom)"; `SYS-platform-beta/nav-remote-opener-why-text`), worded as the
 * local openers' needs are (`judgeOpener`). A lever that toggles a door counts when any one can be worked. When every opener
 * can be worked (the way to them is what's shut), the generic `fallback`.
 */
function remoteRefusal(remote: RemoteLock, who: Traveller, fallback: string): Judged {
  const verdicts = remote.via.map((o) => ({ o, v: judgeOpener(o, who) }));
  const bad = remote.toggle ? (verdicts.every((x) => !("tries" in x.v)) ? verdicts[0] : undefined) : verdicts.find((x) => !("tries" in x.v));
  if (!bad || "tries" in bad.v) return { refused: fallback };
  const unknown = "unknown" in bad.v;
  const need = "unknown" in bad.v ? bad.v.unknown : bad.v.fail;
  return { refused: `${need} (to open it from ${bad.o.place ?? "another room"})`, ...(unknown ? { unknown: true } : {}) };
}

/** The reason for a concealed exit that phrases in other rooms open, when no `openerPlan` can work them. */
export const REMOTE_WHY = "a hidden exit opened from another room";
/** The reason for a door only a lever in another room opens (`nav-remote-door-toggles`), when no `openerPlan` can reach one. */
export const REMOTE_DOOR_WHY = "a door a lever in another room opens";

/** The refusal's words for a roll on an Agility the client hasn't read yet; Travel then asks the game for `st` (`needsAgility`). */
export const AGILITY_UNKNOWN_WHY = "a roll on your Agility";

/** Whether a refusal waits only on the character's Agility (a jump's roll): Travel reads it from `st`, nav-jump-agility-needs-st. */
export const needsAgility = (why: string) => why.includes(AGILITY_UNKNOWN_WHY);

export const UNKNOWN_HINT = " (the client doesn't know enough about your character yet: type stat and i, then try again)";

/**
 * The cheapest route to the nearest of `goals`, or why there's none. When the character's gates are what
 * stand in the way, the reason names them, from the route that ignores them.
 */
export function planRoute(graph: RoomGraph, from: string, goals: string | Iterable<string>, who: Traveller, opts: RouteOptions = {}): Route | NoRoute {
  const goalSet = new Set(typeof goals === "string" ? [goals] : goals);
  if (!graph.rooms.has(from)) return { why: "the client doesn't know your room" };
  if (goalSet.has(from)) return { steps: [], to: from, cost: 0 };
  who = atStart(graph, from, who);
  const route = search(graph, from, goalSet, who, 0, opts);
  if (route) return route;
  // Why not: first with the character's gates waived, then with every gate waived.
  // Lazy (s650): the explaining searches cost 1.5-2x a plain one, and runners that only test for a route never read the reason.
  let why: string | undefined;
  return {
    get why() {
      if (why === undefined) {
        const loose = search(graph, from, goalSet, who, 1, opts);
        const fixable = () => (loose && search(graph, from, goalSet, who, 1, opts, notKin)) || search(graph, from, goalSet, who, 2, opts, notKin);
        const open = fixableFirst(graph, who, loose ?? search(graph, from, goalSet, who, 2, opts), fixable);
        why = whyBlocked(graph, narrowWhys(graph, from, goalSet, who, open, opts), who);
      }
      return why;
    },
  };
}

/**
 * The gate-waiving route with fewer class / race gates named, when its own names two or more: the Graveyard's
 * Shadowed Hall doors each let several classes on to the same Large Tomb hall, so a Paladin asking for the warlock
 * spirit was told "Druids only, Warlocks only" when a Warlock passes both. Each such refusal in turn is dropped from
 * the ones waived, and kept dropped when a route still exists without it (owner s650 beta report).
 */
function narrowWhys(graph: RoomGraph, from: string, goals: ReadonlySet<string>, who: Traveller, open: Route | null, opts: RouteOptions, waived?: (waive: ReadonlySet<string>) => Route | null): Route | null {
  const gated = (r: Route) => {
    const all = new Set<string>();
    const kin = new Set<string>();
    for (const s of r.steps) {
      const exit = whyMoves(graph, graph.rooms.get(s.from)!).find((e) => exitLands(e) === s.to && "refused" in judgeExit(e, who));
      if (!exit) continue;
      const why = (judgeExit(exit, who) as { refused: string }).refused;
      all.add(why);
      if (exit.gate?.k === "class" || exit.gate?.k === "race") kin.add(why);
    }
    return { all, kin };
  };
  if (!open) return open;
  let { all, kin } = gated(open);
  if (kin.size < 2) return open;
  for (const why of [...kin]) {
    if (kin.size < 2) break;
    const waive = new Set(all);
    waive.delete(why);
    const narrower = waived ? waived(waive) : search(graph, from, goals, who, 2, opts, waive);
    if (!narrower) continue;
    open = narrower;
    ({ all, kin } = gated(open));
  }
  return open;
}

/**
 * No route even with every gate waived: no exit on the map leads into the place from where the character is. It is reached
 * by a guild, gang or quest means, a script or item teleport Travel doesn't take, or never
 * (SYS-platform-beta/census-reason-unnamed-blocks, s746: one reason for both; wording = owner pick s747, rec A).
 */
export const NO_WALK_WHY = "no way to walk there";

/**
 * The way on from a lair whose room spell moves you only after a kill or a quest step (`heldShut`; SYS-platform-beta/nav-no-way-script-teleports):
 * Dark Cavern 17:2881 has no exit, and the death of monster 1013 opens its spell 1371 line to the Ancient Fortress
 * 17:2980. Travel never fights a boss on the way, so no plan takes it; the every-gate-waived search does, so the reason past it
 * names what holds it ("kill the <monster> first", or the quest step) instead of "no way to walk there".
 */
export const bossWhy = (boss: string) => `kill the ${boss} first`;
const heldMoves = new WeakMap<RoomNode, readonly RoomExit[]>();
function whyMoves(graph: RoomGraph, room: RoomNode): readonly RoomExit[] {
  let held = heldMoves.get(room);
  if (!held) {
    const out: RoomExit[] = [];
    const push = (likely: string, gate: ExitGate) => {
      const [map, dest] = likely.split(":").map(Number);
      const drift = graph.rooms.get(likely)?.drift;
      out.push({ direction: "special", destRoom: dest, destMap: map, exitType: -1, destKey: likely, gate, ...(drift ? { drift } : {}) });
    };
    for (const rule of room.drift?.rules ?? []) {
      if (!heldShut(rule) || !rule.likely) continue;
      push(rule.likely, { k: "never", why: rule.boss ? bossWhy(rule.boss) : QUEST_WHY });
    }
    // A room spell that sends each class its own way (SYS-platform-beta/nav-no-way-other-teleports): the Grand Chamber 17:3247's
    // Spell 1375 (tb4327) takes item 1975 (the trainer's key) and moves Missionaries, Ninjas, Thieves, Bards and Gypsies to the
    // Golden Passage 17:3304, Priests, Warlocks, Mages and Druids to the Ebony Passage 17:3325, the rest to the Crimson Passage.
    // One move per landing, judged per character: its classes and what the lines take (a Warrior reads only that item 1975 is needed
    // for the Crimson Passage, which also leads on).
    if (room.drift && !room.drift.classes) {
      const byLanding = new Map<string, { classes: string[]; ids: number[]; carry: Set<string> }>();
      for (const rule of room.drift.rules) {
        if (heldShut(rule) || !rule.likely || rule.p <= DRIFT_RARE) continue;
        const cls = rule.needs.flatMap((n) => (n.k === "class" && n.allow ? [{ name: n.allow, id: n.id }] : []));
        if (!cls.length) continue;
        const at = byLanding.get(rule.likely) ?? { classes: [], ids: [], carry: new Set<string>() };
        for (const c of cls) {
          if (c.id !== undefined ? at.ids.includes(c.id) : at.classes.includes(c.name)) continue;
          at.classes.push(c.name);
          if (c.id !== undefined) at.ids.push(c.id);
        }
        for (const n of rule.needs) if (n.k === "carry" && n.has) at.carry.add(n.item);
        byLanding.set(rule.likely, at);
      }
      for (const [likely, at] of byLanding) {
        // Ids ride only when every class has one, so `anyIds[i]` is `any[i]`'s.
        const ids = at.ids.length === at.classes.length ? { id: at.ids[0], anyIds: at.ids } : {};
        const needs: CommandNeed[] = [{ k: "class", allow: at.classes[0], any: at.classes, ...ids }, ...[...at.carry].map((item) => ({ k: "carry" as const, item, has: true }))];
        push(likely, { k: "command", phrase: "", needs });
      }
    }
    heldMoves.set(room, (held = out.length ? [...movesOf(room), ...out] : movesOf(room)));
  }
  return held;
}

/**
 * Every room the start reaches with every gate waived (SYS-platform-beta/nav-no-way-unsourced, main s795): each exit and room
 * command, the reason's own moves (`whyMoves`: a held lair's way on, a class-sorting room spell, an item used up) and wherever a
 * room spell may send you (`RoomDrift` rules' likely landing). A Travel destination none of whose rooms is in it has no way in
 * at all (an island, a shop room nothing enters), so it is left off the list (`catalog.ts`).
 */
export function waivedReach(graph: RoomGraph, start: string): Set<string> {
  const seen = new Set<string>(graph.rooms.has(start) ? [start] : []);
  const queue = [...seen];
  const visit = (to: string) => {
    if (seen.has(to) || !graph.rooms.has(to)) return;
    seen.add(to);
    queue.push(to);
  };
  while (queue.length) {
    const room = graph.rooms.get(queue.pop()!)!;
    for (const exit of whyMoves(graph, room)) visit(exitLands(exit));
    for (const rule of room.drift?.rules ?? []) if (rule.likely) visit(rule.likely);
  }
  return seen;
}

/** The refusals on a gate-waiving route: each step this character can't take, as `judgeExit` refuses it. */
function refusalsOn(graph: RoomGraph, open: Route, who: Traveller): { refused: string; unknown?: boolean; kin?: true }[] {
  const out: { refused: string; unknown?: boolean; kin?: true }[] = [];
  for (const s of open.steps) {
    const exit = whyMoves(graph, graph.rooms.get(s.from)!).find((e) => exitLands(e) === s.to && "refused" in judgeExit(e, who));
    if (exit) out.push(judgeExit(exit, who) as { refused: string; unknown?: boolean; kin?: true });
  }
  return out;
}

/** A gate-waiving search's waiver that leaves class and race rules shut (`fixableFirst`). */
const notKin: Waive = (_exit, strict) => !strict.kin;

/**
 * The reason names a way in this character can fix before a class or race rule they can never meet (main s795): when the
 * gate-waiving route is stopped by such a rule and another, with class and race rules left shut (every gate waived if need be),
 * is stopped at no more steps,
 * that one gives the reason. A Warrior without the training key asking for the demon imp's Marble Chamber 12:2382 was told
 * "Priests, Warlocks, Mages or Druids only" (the Ebony Passage), though the Crimson Passage leads there too and asks for item 1975.
 */
function fixableFirst(graph: RoomGraph, who: Traveller, open: Route | null, fixable: () => Route | null): Route | null {
  if (!open) return open;
  const blocks = refusalsOn(graph, open, who);
  if (!blocks.some((b) => b.kin)) return open;
  const other = fixable();
  return other && refusalsOn(graph, other, who).length <= blocks.length ? other : open;
}

/** The reason for no route, from the route that waives gates (`open`): the gates on it the character fails. */
function whyBlocked(graph: RoomGraph, open: Route | null, who: Traveller): string {
  if (!open) return NO_WALK_WHY;
  const blocks = new Set<string>();
  let unknown = false;
  for (const judged of refusalsOn(graph, open, who)) {
    blocks.add(judged.refused);
    if (judged.unknown) unknown = true;
  }
  if (blocks.size === 0) return "no way there";
  // A gate the client could not judge (no level, purse or items read yet) is not a refusal: say how to fix it
  // (SYS-platform-beta/nav-loop-silver-river-no-spawn, s357: a fresh character's loop read "levels 1–3").
  return rankWhys([...blocks]).join(", ") + (unknown ? UNKNOWN_HINT : "");
}

/**
 * Reasons nothing the player does can change: a quest stage the client has not seen reached, or one that rules the move out, a hidden exit with no opener,
 * a door no one can bash, a spell that may move you. They go after the ones a player can act on (a light, a level,
 * a key, a stat), so the reason read first is the one worth acting on (owner s637 follow-up).
 */
const DEAD_END_WHYS: readonly string[] = [QUEST_WHY, QUEST_OUT_WHY, NO_OPENER_WHY, "a door no one can bash open", "a spell that may move you elsewhere"];
export function rankWhys(whys: string[]): string[] {
  const dead = (w: string) => (DEAD_END_WHYS.includes(w) ? 1 : 0);
  return whys.map((w, i) => [w, i] as const).sort((a, b) => dead(a[0]) - dead(b[0]) || a[1] - b[1]).map(([w]) => w);
}

/** Every room's cheapest arrival from one start, and the order rooms were settled in (`search`'s pop order). */
interface RouteTree {
  came: Pick<ReadonlyMap<string, RouteStep>, "get">;
  best: Pick<ReadonlyMap<string, number>, "get">;
  settled: Pick<ReadonlyMap<string, number>, "get">;
}

/**
 * Compact search results (`SYS-platform-beta/travel-search-latency`). The catalogue build keeps one route tree per level and
 * one nearest-service map per kind and level (families.ts): as Maps of room keys, 67 trees and 126 maps held ~400 MB, past the
 * game-data worker's heap in the 1 GB engine container of v0.1.26 (now its own 512 MB cap, engine-map-build-oom; then: the worker died, /data/nav.json answered 503, Travel was
 * empty). Here each result is typed arrays over one shared index of the graph's rooms: the same answers, in the same order,
 * at about a fifth of the memory. A key the index lacks (a drift landing off the map) gets an id of its own.
 */
interface RoomIndex {
  keys: readonly string[];
  at: ReadonlyMap<string, number>;
}
const roomIndexes = new WeakMap<RoomGraph, RoomIndex>();
function roomIndexOf(graph: RoomGraph): RoomIndex {
  let ix = roomIndexes.get(graph);
  // A graph that grew gets a fresh index; results built on the old one keep it.
  if (!ix || ix.keys.length !== graph.rooms.size) {
    const keys = [...graph.rooms.keys()];
    ix = { keys, at: new Map(keys.map((k, i) => [k, i])) };
    roomIndexes.set(graph, ix);
  }
  return ix;
}

/** Ids for room keys: the shared index's, then this result's own for keys outside it. */
class RoomIds {
  private readonly extra = new Map<string, number>();
  private readonly extraKeys: string[] = [];
  constructor(private readonly ix: RoomIndex) {}
  /** The id of a key, made when `add`; undefined for a key never added that the index lacks. */
  id(key: string, add = false): number | undefined {
    const i = this.ix.at.get(key);
    if (i !== undefined) return i;
    let j = this.extra.get(key);
    if (j === undefined && add) {
      this.extra.set(key, (j = this.ix.keys.length + this.extraKeys.length));
      this.extraKeys.push(key);
    }
    return j;
  }
  key(id: number): string {
    return id < this.ix.keys.length ? this.ix.keys[id] : this.extraKeys[id - this.ix.keys.length];
  }
  get size(): number {
    return this.ix.keys.length + this.extraKeys.length;
  }
}

/** A read-only Map over ids: the entries `order` lists, in that (the source Map's insertion) order, each value read on demand. */
class DenseRoomMap<V> implements ReadonlyMap<string, V> {
  constructor(private readonly ids: RoomIds, private readonly order: Int32Array, private readonly read: (id: number) => V | undefined) {}
  get size(): number {
    return this.order.length;
  }
  get(key: string): V | undefined {
    const id = this.ids.id(key);
    return id === undefined ? undefined : this.read(id);
  }
  has(key: string): boolean {
    return this.get(key) !== undefined;
  }
  *entries(): MapIterator<[string, V]> {
    for (const id of this.order) yield [this.ids.key(id), this.read(id)!];
  }
  *keys(): MapIterator<string> {
    for (const id of this.order) yield this.ids.key(id);
  }
  *values(): MapIterator<V> {
    for (const id of this.order) yield this.read(id)!;
  }
  [Symbol.iterator](): MapIterator<[string, V]> {
    return this.entries();
  }
  forEach(fn: (value: V, key: string, map: ReadonlyMap<string, V>) => void, thisArg?: unknown): void {
    for (const id of this.order) fn.call(thisArg, this.read(id)!, this.ids.key(id), this);
  }
}

/** The ids of a Map's keys, in its order (each key given an id). */
function orderOf(ids: RoomIds, keys: Iterable<string>, size: number): Int32Array {
  const order = new Int32Array(size);
  let n = 0;
  for (const key of keys) order[n++] = ids.id(key, true)!;
  return order;
}

/** `routeTree`'s Maps packed: costs and settle order as typed arrays, each arrival as its parent's id and an interned move. */
function compactTree(graph: RoomGraph, tree: RouteTreeMaps): { tree: RouteTree; costs: ReadonlyMap<string, number> } {
  const ids = new RoomIds(roomIndexOf(graph));
  const order = orderOf(ids, tree.best.keys(), tree.best.size);
  const cost = new Float64Array(ids.size).fill(NaN);
  const settled = new Int32Array(ids.size).fill(-1);
  const parent = new Int32Array(ids.size).fill(-1);
  const moveOf = new Int32Array(ids.size).fill(-1);
  for (const [key, c] of tree.best) cost[ids.id(key)!] = c;
  for (const [key, at] of tree.settled) settled[ids.id(key)!] = at;
  // A step's move is one of a few dozen (a direction, a door, a phrase): kept once each, by its exact contents and key order.
  const moves: Omit<RouteStep, "from" | "to">[] = [];
  const moveIds = new Map<string, number>();
  for (const [key, step] of tree.came) {
    const { from, to: _to, ...move } = step;
    const text = JSON.stringify(move);
    let m = moveIds.get(text);
    if (m === undefined) moveIds.set(text, (m = moves.push(move) - 1));
    const id = ids.id(key)!;
    parent[id] = ids.id(from, true)!;
    moveOf[id] = m;
  }
  const lookup = <T,>(read: (id: number) => T | undefined) => ({
    get: (key: string): T | undefined => {
      const id = ids.id(key);
      return id === undefined ? undefined : read(id);
    },
  });
  const costOf = (id: number) => (Number.isNaN(cost[id]) ? undefined : cost[id]);
  return {
    costs: new DenseRoomMap(ids, order, costOf),
    tree: {
      best: lookup(costOf),
      settled: lookup((id) => (settled[id] < 0 ? undefined : settled[id])),
      came: lookup((id) => (moveOf[id] < 0 ? undefined : { from: ids.key(parent[id]), to: ids.key(id), ...moves[moveOf[id]] })),
    },
  };
}

export type RouteTreeMaps = { came: Map<string, RouteStep>; best: Map<string, number>; settled: Map<string, number> };

export function routeTree(graph: RoomGraph, from: string, who: Traveller, lenient: 0 | 1 | 2, waive?: Waive): RouteTreeMaps {
  const best = new Map<string, number>([[from, 0]]);
  const came = new Map<string, RouteStep>();
  const settled = new Map<string, number>();
  const heap = new Heap();
  heap.push(from, 0);
  while (heap.size > 0) {
    const { key, cost } = heap.pop();
    if (cost > (best.get(key) ?? Infinity)) continue;
    settled.set(key, settled.size);
    const room = graph.rooms.get(key);
    if (!room) continue;
    for (const exit of lenient === 2 ? whyMoves(graph, room) : movesOf(room)) {
      const to = exitLands(exit);
      if (to === key || !graph.rooms.has(to)) continue;
      const judged = judgeExit(exit, who, lenient, waive);
      if (!("move" in judged)) continue;
      const at = judged.lands ?? to;
      const next = cost + judged.cost;
      if (at === key || next >= (best.get(at) ?? Infinity)) continue;
      best.set(at, next);
      came.set(at, { from: key, to: at, ...judged.move });
      heap.push(at, next);
    }
  }
  return { came, best, settled };
}

/** The route `search` would return to the nearest goal: the goal it pops first, by the same heap, has the same arrivals. */
export function routeIn(tree: RouteTree, from: string, goals: readonly string[]): Route | null {
  let goal: string | null = null;
  for (const g of goals) {
    const at = tree.settled.get(g);
    if (at !== undefined && (goal === null || at < tree.settled.get(goal)!)) goal = g;
  }
  if (goal === null) return null;
  const steps: RouteStep[] = [];
  for (let at = goal; at !== from; ) {
    const s = tree.came.get(at)!;
    steps.push(s);
    at = s.from;
  }
  return { steps: steps.reverse(), to: goal, cost: tree.best.get(goal)! };
}

/**
 * Many routes from one start (s578, the catalogue's families: one approach per lap): the whole tree once, then each ask reads
 * it. Same routes as `planRoute` (same heap, same arrivals); `costs` is `distancesFrom` without a `maxCost`. A goal out of reach
 * gives null (no reason: callers that need one use `planRoute`).
 */
export interface RouteTreeFrom {
  costs: ReadonlyMap<string, number>;
  routeTo(goals: string | readonly string[]): Route | null;
}

export function routeTreeFrom(graph: RoomGraph, from: string, who: Traveller): RouteTreeFrom {
  who = atStart(graph, from, who);
  const { tree, costs } = compactTree(graph, graph.rooms.has(from) ? routeTree(graph, from, who, 0) : { came: new Map(), best: new Map([[from, 0]]), settled: new Map([[from, 0]]) });
  return { costs, routeTo: (goals) => routeIn(tree, from, typeof goals === "string" ? [goals] : goals) };
}

/**
 * `routeTreeFrom` at many levels for one traveller otherwise (the catalogue's floor search halves over levels): levels whose
 * every exit judges alike share one tree. An exit whose judging never reads `level` judges alike at every level (its path to
 * a verdict never meets the level), so only the exits that read it, and the start's own drift, tell two levels apart. The
 * readers are found once per adrift state by judging every exit with a `who` that notes any look at `level`.
 */
export function routeTreesByLevel(graph: RoomGraph, from: string, base: Traveller): (level: number) => RouteTreeFrom {
  const byLevel = new Map<number, RouteTreeFrom>();
  const bySig = new Map<string, RouteTreeFrom>();
  const readers = new Map<boolean, RoomExit[]>();
  const readersOf = (who: Traveller): RoomExit[] => {
    const adrift = !!who.adrift;
    let list = readers.get(adrift);
    if (!list) readers.set(adrift, (list = levelReaders(graph, who)));
    return list;
  };
  return (level) => {
    const had = byLevel.get(level);
    if (had) return had;
    const who = atStart(graph, from, { ...base, level });
    const sig = `${!!who.adrift}|${readersOf(who).map((e) => JSON.stringify(judgeExit(e, who))).join("\n")}`;
    let tree = bySig.get(sig);
    if (!tree) bySig.set(sig, (tree = routeTreeFrom(graph, from, { ...base, level })));
    byLevel.set(level, tree);
    return tree;
  };
}

/** The exits whose judging for `who` reads `level` (found by judging every exit with a `who` that notes any look at it). */
function levelReaders(graph: RoomGraph, who: Traveller): RoomExit[] {
  const list: RoomExit[] = [];
  let read = false;
  const look = new Proxy(who, {
    get: (t, p, r) => { if (p === "level") read = true; return Reflect.get(t, p, r); },
    has: (t, p) => { if (p === "level") read = true; return Reflect.has(t, p); },
    ownKeys: (t) => { read = true; return Reflect.ownKeys(t); },
    getOwnPropertyDescriptor: (t, p) => { if (p === "level") read = true; return Reflect.getOwnPropertyDescriptor(t, p); },
  });
  for (const [key, room] of graph.rooms) {
    for (const exit of movesOf(room)) {
      const to = exitLands(exit);
      if (to === key || !graph.rooms.has(to)) continue;
      read = false;
      judgeExit(exit, look);
      if (read) list.push(exit);
    }
  }
  return list;
}

/**
 * A `nearestOfEach` answer kept compact (travel-search-latency): the catalogue build holds one per service kind and level.
 * Summed backwards, the float costs drift (96.49999 for a forward 96.5): settled to the forward sum's value. Built outside
 * `nearestOfEach` so the map's reader holds only these arrays: inside it, the reader kept that call's reverse-move table and
 * search maps alive, ~140 MB over the vanilla build (SYS-platform-beta/map-build-heap-scales-with-world).
 */
function denseNearest(graph: RoomGraph, sources: readonly string[], best: ReadonlyMap<string, { cost: number; src: number }>): ReadonlyMap<string, { room: string; cost: number }> {
  const ids = new RoomIds(roomIndexOf(graph));
  const order = orderOf(ids, best.keys(), best.size);
  const src = new Int32Array(ids.size).fill(-1);
  const cost = new Float64Array(ids.size);
  for (const [k, v] of best) {
    const id = ids.id(k)!;
    src[id] = v.src;
    cost[id] = Math.round(v.cost * 1e6) / 1e6;
  }
  return new DenseRoomMap(ids, order, (id) => (src[id] < 0 ? undefined : { room: sources[src[id]], cost: cost[id] }));
}

/**
 * `nearestOfEach` at many levels for one traveller otherwise (the catalogue's services per lap level): levels whose every exit
 * judges alike share one answer, as `routeTreesByLevel` shares trees (only the exits that read `level` can tell two apart).
 */
export function nearestOfEachByLevel(graph: RoomGraph, lists: readonly (readonly string[])[], base: Traveller, maxCost = Infinity): (level: number) => ReadonlyMap<string, { room: string; cost: number }>[] {
  const byLevel = new Map<number, ReadonlyMap<string, { room: string; cost: number }>[]>();
  const bySig = new Map<string, ReadonlyMap<string, { room: string; cost: number }>[]>();
  let readers: RoomExit[] | undefined;
  return (level) => {
    const had = byLevel.get(level);
    if (had) return had;
    const who = { ...base, level };
    readers ??= levelReaders(graph, who);
    const sig = readers.map((e) => JSON.stringify(judgeExit(e, who))).join("\n");
    let found = bySig.get(sig);
    if (!found) bySig.set(sig, (found = nearestOfEach(graph, lists, who, maxCost)));
    byLevel.set(level, found);
    return found;
  };
}

/**
 * For every room within `maxCost`, the nearest of `sources` by the cost of walking from that room to it (s578: a lap's
 * nearest bank, temple and trainer, one search per kind instead of one per lap). A reverse search over the moves this
 * traveller may take; at equal cost the source listed first wins, as a forward search that keeps the first strict best does.
 */
export function nearestOf(graph: RoomGraph, sources: readonly string[], who: Traveller, maxCost = Infinity): ReadonlyMap<string, { room: string; cost: number }> {
  return nearestOfEach(graph, [sources], who, maxCost)[0];
}

/** `nearestOf` for several lists of sources at once (a level's bank, temple and trainer): the reverse moves are judged once. */
export function nearestOfEach(graph: RoomGraph, lists: readonly (readonly string[])[], who: Traveller, maxCost = Infinity): ReadonlyMap<string, { room: string; cost: number }>[] {
  const back = new Map<string, { from: string; cost: number }[]>();
  for (const [key, room] of graph.rooms) {
    for (const exit of movesOf(room)) {
      const to = exitLands(exit);
      if (to === key || !graph.rooms.has(to)) continue;
      const judged = judgeExit(exit, who);
      if (!("move" in judged)) continue;
      const at = judged.lands ?? to;
      if (at === key) continue;
      let list = back.get(at);
      if (!list) back.set(at, (list = []));
      list.push({ from: key, cost: judged.cost });
    }
  }
  return lists.map((sources) => {
    const best = new Map<string, { room: string; cost: number; src: number }>();
    // (cost, source index) order: a heap keyed on cost alone would break ties by push order.
    const heap: { key: string; cost: number; src: number }[] = [];
    const less = (a: (typeof heap)[0], b: (typeof heap)[0]) => a.cost < b.cost || (a.cost === b.cost && a.src < b.src);
    const push = (x: (typeof heap)[0]) => {
      heap.push(x);
      for (let i = heap.length - 1; i > 0; ) {
        const p = (i - 1) >> 1;
        if (!less(heap[i], heap[p])) break;
        [heap[p], heap[i]] = [heap[i], heap[p]];
        i = p;
      }
    };
    const pop = () => {
      const top = heap[0];
      const last = heap.pop()!;
      if (heap.length > 0) {
        heap[0] = last;
        for (let i = 0; ; ) {
          const l = 2 * i + 1, r = l + 1;
          let m = i;
          if (l < heap.length && less(heap[l], heap[m])) m = l;
          if (r < heap.length && less(heap[r], heap[m])) m = r;
          if (m === i) break;
          [heap[m], heap[i]] = [heap[i], heap[m]];
          i = m;
        }
      }
      return top;
    };
    const better = (cost: number, src: number, had: { cost: number; src: number } | undefined) => !had || cost < had.cost || (cost === had.cost && src < had.src);
    sources.forEach((room, src) => {
      if (!graph.rooms.has(room) || !better(0, src, best.get(room))) return;
      best.set(room, { room, cost: 0, src });
      push({ key: room, cost: 0, src });
    });
    while (heap.length > 0) {
      const { key, cost, src } = pop();
      const had = best.get(key)!;
      if (had.cost !== cost || had.src !== src) continue;
      for (const e of back.get(key) ?? []) {
        const next = cost + e.cost;
        if (next > maxCost || !better(next, src, best.get(e.from))) continue;
        best.set(e.from, { room: sources[src], cost: next, src });
        push({ key: e.from, cost: next, src });
      }
    }
    return denseNearest(graph, sources, best);
  });
}

/**
 * `planRoute`'s reason for many unreachable entries at once (`SYS-platform-beta/nav-travel-overlay-responsive`): the two
 * gate-waiving searches run once from `from` as whole trees, built on the first ask, instead of once per entry. The caller
 * has already found the entry unreachable (`distancesFrom`); the answer is the same text `planRoute(...).why` gives.
 */
export type NoRouteExplainer = ((goals: readonly string[]) => string) & {
  /** Builds the next of the two shared trees ahead of the first ask; false once both are built (nav-search-first-key-explainer-trees). */
  warm(): boolean;
};
export function noRouteExplainer(graph: RoomGraph, from: string, who: Traveller): NoRouteExplainer {
  who = atStart(graph, from, who);
  const trees: (RouteTree | undefined)[] = [];
  const tree = (lenient: 1 | 2) => (trees[lenient] ??= routeTree(graph, from, who, lenient));
  // narrowWhys' searches (nav-search-first-key-residual): a waived set's first ask is one search that stops at the goal; a set
  // asked again gets a whole tree that answers every later row (most sets are asked once: a tree each cost ~0.4 s at 4x).
  const narrowTrees = new Map<string, RouteTree | null>();
  const narrowed = (goals: readonly string[]) => (waive: ReadonlySet<string>): Route | null => {
    const key = [...waive].sort().join("\n");
    const had = narrowTrees.get(key);
    if (had === undefined) { narrowTrees.set(key, null); return search(graph, from, new Set(goals), who, 2, {}, waive); }
    let t = had;
    if (!t) narrowTrees.set(key, (t = routeTree(graph, from, who, 2, waive)));
    return routeIn(t, from, goals);
  };
  // fixableFirst's search, one per waiving level: as narrowed, a search on the first ask, a whole tree after.
  const fixTrees: (RouteTree | null | undefined)[] = [];
  const fixIn = (lenient: 1 | 2, goals: readonly string[]): Route | null => {
    const had = fixTrees[lenient];
    if (had === undefined) { fixTrees[lenient] = null; return search(graph, from, new Set(goals), who, lenient, {}, notKin); }
    return routeIn(had ?? (fixTrees[lenient] = routeTree(graph, from, who, lenient, notKin)), from, goals);
  };
  // As planRoute: the character-waiving level first when it found the way, then every gate waived.
  const fixable = (loose: boolean, goals: readonly string[]) => (): Route | null => (loose && fixIn(1, goals)) || fixIn(2, goals);
  const explain = (goals: readonly string[]) => {
    if (!graph.rooms.has(from)) return "the client doesn't know your room";
    const loose = routeIn(tree(1), from, goals);
    const open = fixableFirst(graph, who, loose ?? routeIn(tree(2), from, goals), fixable(!!loose, goals));
    return whyBlocked(graph, narrowWhys(graph, from, new Set(goals), who, open, {}, narrowed(goals)), who);
  };
  const warm = () => {
    if (!graph.rooms.has(from)) return false;
    const next = trees[1] ? (trees[2] ? null : 2) : 1;
    if (next) tree(next);
    return !trees[2];
  };
  return Object.assign(explain, { warm });
}

/**
 * The cost to every room this character can reach from `from`, in one pass: the overlay's route lengths
 * ("38 steps") and its Nearest picks, without a search per entry.
 */
/**
 * The graph's exits read backwards, for `costHome`: an exit by the room it leads to, and apart the exits into a moving room
 * (`exit.drift`), the only ones whose judged move may land elsewhere (`judgeExitAt` `lands`).
 */
type BackExit = { from: string; to: string; exit: RoomExit };
const backExitsOf = new WeakMap<RoomGraph, { into: ReadonlyMap<string, readonly BackExit[]>; drifting: readonly BackExit[] }>();
function backExits(graph: RoomGraph): { into: ReadonlyMap<string, readonly BackExit[]>; drifting: readonly BackExit[] } {
  let found = backExitsOf.get(graph);
  if (found) return found;
  const into = new Map<string, BackExit[]>();
  const drifting: BackExit[] = [];
  for (const [from, room] of graph.rooms) {
    for (const exit of movesOf(room)) {
      const to = exitLands(exit);
      if (to === from || !graph.rooms.has(to)) continue;
      if (exit.drift) drifting.push({ from, to, exit });
      else {
        let list = into.get(to);
        if (!list) into.set(to, (list = []));
        list.push({ from, to, exit });
      }
    }
  }
  backExitsOf.set(graph, (found = { into, drifting }));
  return found;
}

/**
 * The cost of `planRoute(graph, x, home, who, { avoid })` for any `x`, Infinity for no route: one backward search from `home`,
 * grown only as far as each question needs (SYS-platform-beta/nav-data-build-time). A room whose start sets `adrift`
 * (`atStart`) moves as another traveller, so it gets its own forward search.
 */
export function costHome(graph: RoomGraph, home: string, who: Traveller, avoid?: ReadonlySet<string>): (x: string) => number {
  const { into, drifting } = backExits(graph);
  // The moving-room exits, judged once: where each lands for `who` and its cost.
  const landed = new Map<string, { from: string; to: string; cost: number }[]>();
  for (const e of drifting) {
    const judged = judgeExit(e.exit, who, 0);
    if (!("move" in judged)) continue;
    const at = judged.lands ?? e.to;
    if (judged.lands && at === e.from) continue;
    let list = landed.get(at);
    if (!list) landed.set(at, (list = []));
    list.push({ from: e.from, to: e.to, cost: judged.cost });
  }
  const best = new Map<string, number>([[home, 0]]);
  const settled = new Map<string, number>();
  const heap = new Heap();
  heap.push(home, 0);
  const blocked = (room: string) => room !== home && !!avoid?.has(room);
  const relax = (from: string, to: string, cost: number) => {
    if (blocked(to) || from === home || cost >= (best.get(from) ?? Infinity)) return;
    best.set(from, cost);
    heap.push(from, cost);
  };
  return (x) => {
    if (!graph.rooms.has(x)) return Infinity;
    if (atStart(graph, x, who) !== who) {
      const r = planRoute(graph, x, home, who, avoid ? { avoid } : {});
      return isRoute(r) ? r.cost : Infinity;
    }
    while (!settled.has(x) && heap.size > 0) {
      const { key, cost } = heap.pop();
      if (settled.has(key) || cost > (best.get(key) ?? Infinity)) continue;
      settled.set(key, cost);
      if (blocked(key)) continue; // a room to avoid is never entered, so only a route's own start may be one: nothing leads on
      for (const e of into.get(key) ?? []) {
        if (blocked(e.to) || e.from === home || settled.has(e.from)) continue;
        const judged = judgeExit(e.exit, who, 0);
        if ("move" in judged) relax(e.from, e.to, cost + judged.cost);
      }
      for (const e of landed.get(key) ?? []) relax(e.from, e.to, cost + e.cost);
    }
    return settled.get(x) ?? Infinity;
  };
}

export function distancesFrom(graph: RoomGraph, from: string, who: Traveller, opts: RouteOptions = {}): Map<string, number> {
  const best = new Map<string, number>([[from, 0]]);
  if (!graph.rooms.has(from)) return best;
  who = atStart(graph, from, who);
  const heap = new Heap();
  heap.push(from, 0);
  while (heap.size > 0) {
    const { key, cost } = heap.pop();
    if (cost > (best.get(key) ?? Infinity)) continue;
    const room = graph.rooms.get(key);
    for (const exit of room ? movesOf(room) : []) {
      const to = exitLands(exit);
      if (to === key || !graph.rooms.has(to) || opts.avoid?.has(to) || opts.shut?.has(to)) continue;
      const judged = judgeExit(exit, who);
      if (!("move" in judged)) continue;
      const at = judged.lands ?? to;
      if (at === key || (judged.lands && (opts.avoid?.has(at) || opts.shut?.has(at)))) continue;
      const next = cost + judged.cost + (opts.price?.(at) ?? 0);
      if (next > (opts.maxCost ?? Infinity) || next >= (best.get(at) ?? Infinity)) continue;
      best.set(at, next);
      opts.cameFrom?.set(at, key);
      heap.push(at, next);
    }
  }
  return best;
}

export function isRoute(r: Route | NoRoute): r is Route {
  return "steps" in r;
}

/** Every lock that phrases in other rooms open (`RemoteLock`, on a concealed exit or a lever-toggled door); cached per graph. */
const remoteLocksOf = new WeakMap<RoomGraph, readonly RemoteLock[]>();
export function remoteLocks(graph: RoomGraph): readonly RemoteLock[] {
  let locks = remoteLocksOf.get(graph);
  if (!locks) {
    const byId = new Map<string, RemoteLock>();
    for (const n of graph.rooms.values()) {
      for (const e of n.exits) {
        const r = e.gate?.k === "hidden" || e.gate?.k === "door" ? e.gate.remote : undefined;
        if (r) byId.set(r.id, r);
      }
    }
    locks = [...byId.values()];
    remoteLocksOf.set(graph, locks);
  }
  return locks;
}

/**
 * Why no plan reaches `goals`, naming only the gates that still block once every fix a plan can make is granted
 * (`SYS-platform-beta/travel-why-blocked-passable-gates`): a key item or door key a shop sells at a price the purse
 * covers (`keySales`), a key a source offers (`offered`: a floor seen, a lair, a guard), every lock whose openers this
 * character can work, a drop or a jump the player may accept. The Paved Walkway is "a locked door: picklock or the
 * black serpent key opens it", not also "needs skeleton key" (the Thieves' Guild past that door sells it). Null when
 * those fixes together reach the goal (only a combination no plan makes: keep the plain reason), or nothing is named.
 */
export function blockingWhy(graph: RoomGraph, from: string, goals: readonly string[], who: Traveller, opts: RouteOptions, offered: readonly string[]): string | null {
  // A shop the purse covers (travel-why-cheapest-seller: the Village Store's rope and grapple is 11 gold, the dearest shop's 280).
  const sold = [...keySales(graph)].filter(([, s]) => who.copper === undefined || s.least <= who.copper).map(([k]) => k);
  const items = who.items ? [...who.items, ...sold, ...offered] : undefined;
  const helped: Traveller = { ...who, ...(items ? { items } : {}), drops: true, jumps: true };
  const opened = new Set(who.opened ?? []);
  for (const lock of remoteLocks(graph)) {
    const works = (o: RemoteOpener) => "tries" in judgeOpener(o, helped);
    if (lock.toggle ? lock.via.some(works) : lock.via.every(works)) opened.add(lock.id);
  }
  const w = atStart(graph, from, { ...helped, opened });
  const goalSet = new Set(goals);
  if (!graph.rooms.has(from) || goalSet.has(from) || search(graph, from, goalSet, w, 0, opts)) return null;
  // As `planRoute` explains, but a way through gates a player can act on before one through a gate no one passes (a door no
  // one can bash, a spell that may move you): the Bone Room says it needs item 1536, not "a spell that may move you".
  const loose = search(graph, from, goalSet, w, 1, opts);
  const open = loose ?? search(graph, from, goalSet, w, 2, opts, notNever) ?? search(graph, from, goalSet, w, 2, opts);
  // A way this character can fix before a class rule (fixableFirst), in the same order: never gates last.
  const fixable = () =>
    (loose && search(graph, from, goalSet, w, 1, opts, notKin)) ||
    search(graph, from, goalSet, w, 2, opts, (e, strict) => notNever(e) && !strict.kin) ||
    search(graph, from, goalSet, w, 2, opts, notKin);
  const why = whyBlocked(graph, narrowWhys(graph, from, goalSet, w, fixableFirst(graph, w, open, fixable), opts), w);
  return why === "no way there" || why === NO_WALK_WHY ? null : why;
}

/** Each special move on the route, by kind and count, for the confirmation ("bashes a door"). */
export function specialMoves(route: Route): Partial<Record<MoveKind, number>> {
  const out: Partial<Record<MoveKind, number>> = {};
  for (const s of route.steps) if (s.kind !== "walk") out[s.kind] = (out[s.kind] ?? 0) + 1;
  return out;
}

/**
 * A loop lap's steps as this character meets them (`SYS-platform-beta/nav-loop-gated-steps`). A recorded step carries
 * only its recorded fallback, so a plain walk through a door, key, toll or spell exit is judged here from the graph,
 * as the runner judges it when the move is refused (travel.ts `refused`). `blocks`: why an exit on the lap won't
 * let this character through; the runner re-plans round it when it gets there.
 */
/** The graph's exit a recorded lap step walks: the one its command names, else any that lands there. */
export function lapExit(graph: RoomGraph, s: RouteStep): RoomExit | undefined {
  const room = graph.rooms.get(s.from);
  const exits = room ? movesOf(room).filter((e) => exitLands(e) === s.to) : [];
  const cmd = s.command.toLowerCase();
  return exits.find((e) => SHORT[e.direction.toLowerCase()] === cmd || (e.gate?.k === "command" && e.gate.phrase === cmd)) ?? exits[0];
}

/**
 * Why this character can't take a recorded lap step's exit, or null (`SYS-platform-beta/nav-loop-level-cap`): the
 * gates `lapGates` names as blocks. The runner walks round such a step instead of sending it.
 */
export function lapStepRefused(graph: RoomGraph, s: RouteStep, who: Traveller): string | null {
  // Whatever the recording called the step (1:2146 w is a recorded "hidden" step), the graph's gate decides.
  if (s.to === s.from) return null;
  const exit = lapExit(graph, s);
  if (!exit || !mayRefuse(exit) || exit.gate?.k === "never") return null;
  const judged = judgeExit(exit, who);
  return "refused" in judged ? judged.refused : null;
}

/**
 * Whether a lap walks through an exit or into a room this character has outgrown (a level gate's top, `roomLevelCaps`; SYS-platform-beta/travel-list-gated-loop-dead-start):
 * a level only rises, so no errand ever opens it. Nearby and For You leaves such a loop out: a level 12 at the Crypt's door was
 * offered the levels 1-10 Crypt and Start refused it. An unknown level bars nothing.
 */
export function lapOutgrown(graph: RoomGraph, steps: readonly RouteStep[], level: number | undefined): boolean {
  if (level === undefined) return false;
  return steps.some((s) => {
    const exit = s.to === s.from ? undefined : lapExit(graph, s);
    if (!exit) return false;
    if (exit.gate?.k === "level" && exit.gate.max > 0 && level > exit.gate.max) return true; // the exit's own level range (the Crypt's door)
    return exit.roomMax !== undefined && exit.gate?.k !== "trap" && exit.gate?.k !== "command" && level > exit.roomMax;
  });
}

/**
 * The traveller a loop's lap is judged as: with a bank in reach on the purse held now, the runner tops the purse up for
 * the lap's tolls before it walks (`TravelRunner` toll top-up, s260), so a toll is no block (rbnkloop from the Bank of
 * Rhudaur with 1 gold, `SYS-platform-beta/nav-live-pass6-residuals`). An empty bank stops the run then, as the game says.
 */
export function lapTraveller(graph: RoomGraph, here: string, banks: readonly string[], who: Traveller, opts?: RouteOptions): Traveller {
  if (who.copper === undefined || banks.length === 0) return who;
  return isRoute(planRoute(graph, here, banks, who, opts)) ? { ...who, copper: Number.MAX_SAFE_INTEGER } : who;
}

/** Why a lap can't be walked by this character: a step it can't take with no way round to the next room; else null. */
export function lapNoWayRound(graph: RoomGraph, steps: readonly RouteStep[], who: Traveller): string | null {
  for (const s of steps) {
    if (!lapStepRefused(graph, s, who)) continue;
    const r = planRoute(graph, s.from, [s.to], who);
    if (!isRoute(r)) return r.why;
  }
  return null;
}

/**
 * Each key item the graph's shops sell (lower-cased): its dearest price (copper), its cheapest (`least`), the rooms selling
 * it, and its uses when they run out (the room ticket's 1). Built once per graph.
 */
const salesOf = new WeakMap<RoomGraph, Map<string, { copper: number; least: number; rooms: string[]; uses?: number }>>();
export function keySales(graph: RoomGraph): ReadonlyMap<string, { copper: number; least: number; rooms: readonly string[]; uses?: number }> {
  let out = salesOf.get(graph);
  if (!out) {
    out = new Map();
    for (const n of graph.rooms.values()) {
      for (const sale of n.sells ?? []) {
        const k = sale.item.toLowerCase();
        const was = out.get(k);
        const uses = sale.uses ?? was?.uses;
        out.set(k, { copper: Math.max(was?.copper ?? 0, sale.copper), least: Math.min(was?.least ?? sale.copper, sale.copper), rooms: [...(was?.rooms ?? []), n.key], ...(uses ? { uses } : {}) });
      }
    }
    salesOf.set(graph, out);
  }
  return out;
}

export function lapGates(graph: RoomGraph, steps: readonly RouteStep[], who: Traveller): { specials: Partial<Record<MoveKind, number>>; blocks: string[] } {
  const specials: Partial<Record<MoveKind, number>> = {};
  const blocks = new Set<string>();
  for (const s of steps) {
    if (s.kind !== "walk") {
      const why = lapStepRefused(graph, s, who);
      if (why) blocks.add(why);
      else specials[s.kind] = (specials[s.kind] ?? 0) + 1;
      continue;
    }
    const exit = lapExit(graph, s);
    if (!exit || !mayRefuse(exit)) continue;
    // The recording walked it: a concealed exit an earlier room action opens, or a spell that may move you
    // (lcssloop 16:2273 e). Only the gates that turn on the character are blocks.
    if (exit.gate?.k === "never") {
      if (exit.exitType === 0x16) specials.spell = (specials.spell ?? 0) + 1;
      continue;
    }
    const judged = judgeExit(exit, who);
    if ("refused" in judged) blocks.add(judged.refused);
    else if (judged.move.kind !== "walk") specials[judged.move.kind] = (specials[judged.move.kind] ?? 0) + 1;
  }
  return { specials, blocks: [...blocks] };
}
