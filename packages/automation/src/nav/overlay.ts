import type { Destination, DestinationKind } from "./destinations.js";
import type { LoopEntry } from "./loops.js";
import type { MoveKind } from "./route.js";
import { isClass, type ClassOf } from "./classId.js";
import { WINDOW_BELOW, WINDOW_OVER_RANGE } from "./classWindow.js";

/** A Travel pick kept in the recent and pinned lists (was in web-client `nav/useTravel.ts`; SYS-platform-beta/pkg-automation). */
export interface RecentPick {
  kind: "destination" | "loop";
  id: string;
}


/**
 * The pure parts of the travel overlay (`SYS-platform-beta/nav-overlay`, spec
 * `mmud/docs/systems/client-navigation.md` §2): search matching, level bands, the Nearest picks and the
 * wording for special moves. Kept out of the component so they can be unit-tested without a DOM.
 */

/** Silvermere is pinned first in the Destinations list (spec §2). */
export const HOME_AREA = "Silvermere";

/** What each kind answers to in the search box, besides its own word. */
const KIND_WORDS: Record<DestinationKind, string> = {
  bank: "bank", shop: "shop store", trainer: "trainer training", temple: "temple healer", guild: "guild", square: "town square", other: "",
};

/** A text, its letters and digits run together, and where in `run` each word began: "Dragon's Dark-elf" has four words. */
interface Text { text: string; run: string; at: ReadonlySet<number> }
interface Haystack { shown: Text; hidden: readonly Text[] }
const haystacks = new WeakMap<object, Haystack>();

const wordsOf = (s: string): string[] => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

function textOf(s: string): Text {
  const at = new Set<number>();
  let run = "";
  for (const w of wordsOf(s)) { at.add(run.length); run += w; }
  return { text: s.toLowerCase(), run, at };
}

/** A row's haystack, made once: catalogue rows never change, and a search reads every one at each key. */
function haystackOf(row: object, shown: () => string, hidden: readonly string[] = []): Haystack {
  let h = haystacks.get(row);
  if (!h) haystacks.set(row, (h = { shown: textOf(shown()), hidden: hidden.map(textOf) }));
  return h;
}

/** A typed word from the start of a word in a text, run on over the next ones: "shadowfist" is in "Shadow Fist", "rat" not in "Pirate" (travel-search-mid-word). */
function has(t: Text, word: string): boolean {
  for (let i = t.run.indexOf(word); i >= 0; i = t.run.indexOf(word, i + 1)) if (t.at.has(i)) return true;
  return false;
}

/**
 * How well a row answers a search, every typed word required (travel-search-words); lower ranks are listed first.
 *
 * | the typed words                                                      | rank |
 * |----------------------------------------------------------------------|------|
 * | all in the words the row shows                                       | 0    |
 * | the rest together in one hidden word ("small pyramid" in one room)   | 1    |
 * | the rest spread over hidden words                                    | 2    |
 * | one is only inside a word ("yard" in "Graveyard")                    | 3    |
 * | one is nowhere, or only punctuation is typed                         | null |
 */
export type SearchRank = 0 | 1 | 2 | 3 | null;
function rank(h: Haystack, query: string): SearchRank {
  const raw = query.toLowerCase().split(/\s+/).filter((w) => wordsOf(w).length);
  const typed = raw.map((w) => wordsOf(w).join(""));
  if (!typed.length && query.trim()) return null;
  const rest = typed.filter((w) => !has(h.shown, w));
  if (!rest.length) return 0;
  if (h.hidden.some((t) => rest.every((w) => has(t, w)))) return 1;
  if (rest.every((w) => h.hidden.some((t) => has(t, w)))) return 2;
  const texts = [h.shown, ...h.hidden];
  return typed.every((w, i) => texts.some((t) => has(t, w) || t.text.includes(raw[i]!))) ? 3 : null;
}

export function destinationRank(d: Destination, query: string): SearchRank {
  return rank(haystackOf(d, () => `${d.name} ${d.area} ${KIND_WORDS[d.kind]} ${d.forClass ?? ""}`, d.aka), query);
}

export function loopRank(l: LoopEntry, query: string): SearchRank {
  return rank(haystackOf(l, () => `${l.name} ${l.area} loop ${l.monsters.join(" ")}`, l.words), query);
}

export const matchesDestination = (d: Destination, query: string): boolean => destinationRank(d, query) !== null;
export const matchesLoop = (l: LoopEntry, query: string): boolean => loopRank(l, query) !== null;

/** A search's groups, best answers first: within each group, then the groups by their best row; ties keep their order. */
export function rankGroups<G extends { entries: unknown[] }>(groups: readonly G[], rankOf: (e: G["entries"][number]) => SearchRank): G[] {
  const of = (e: G["entries"][number]) => rankOf(e) ?? 4;
  const ranked = groups.map((g) => ({ ...g, entries: [...g.entries].sort((a, b) => of(a) - of(b)) }));
  return ranked.sort((a, b) => of(a.entries[0]!) - of(b.entries[0]!));
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

/** Destinations by area: Silvermere first, then the others alphabetically; entries alphabetical within each. */
export function groupDestinations(list: readonly Destination[]): { area: string; entries: Destination[] }[] {
  const by = new Map<string, Destination[]>();
  for (const d of list) by.set(d.area, [...(by.get(d.area) ?? []), d]);
  const areas = [...by.keys()].sort((a, b) => (a === HOME_AREA ? -1 : b === HOME_AREA ? 1 : a.localeCompare(b)));
  return areas.map((area) => ({ area, entries: by.get(area)!.sort(byName) }));
}

/** The closest of `entries` by route length; unreachable ones never win. */
function closest(entries: readonly Destination[], distanceTo: (rooms: readonly string[]) => number | null): Destination | null {
  let best: Destination | null = null;
  let bestD = Infinity;
  for (const e of entries) {
    const d = distanceTo(e.rooms);
    if (d !== null && d < bestD) { best = e; bestD = d; }
  }
  return best;
}

/**
 * The player's trainer: the closest one of their class that trains their next level (a level-3 ninja to the Ninja
 * Training Room, a level-10 one to the ninja spirit); past their class's trainers, the closest open-to-all one that does
 * (a level-15 ninja to a level 12-20 trainer, as `trainersFor` judges); else the closest one of their class.
 */
function classTrainer(destinations: readonly Destination[], distanceTo: (rooms: readonly string[]) => number | null, who: ClassOf, level?: number): Destination | null {
  const trainers = destinations.filter((d) => d.kind === "trainer");
  const mine = trainers.filter((d) => !!d.forClass && isClass(who, d.forClassId, d.forClass));
  const next = level === undefined ? null : level + 1;
  const fits = (d: Destination) => next !== null && (d.min ?? 1) <= next && next <= (d.max ?? 999);
  return closest(mine.filter(fits), distanceTo) ?? closest(trainers.filter((d) => !d.forClass && fits(d)), distanceTo) ?? closest(mine, distanceTo);
}

/** The Nearest quick picks: bank, temple, the player's class trainer, and town square. */
export function nearest(
  destinations: readonly Destination[],
  distanceTo: (rooms: readonly string[]) => number | null,
  className: string,
  level?: number,
  classId?: number,
): { label: string; entry: Destination }[] {
  const cls = className.trim() ? { className, classId } : null;
  const picks: [string, Destination | null][] = [
    ["Bank", closest(destinations.filter((d) => d.kind === "bank"), distanceTo)],
    ["Temple", closest(destinations.filter((d) => d.kind === "temple"), distanceTo)],
    ["Trainer", cls ? classTrainer(destinations, distanceTo, cls, level) : null],
    ["Town Square", closest(destinations.filter((d) => d.kind === "square"), distanceTo)],
  ];
  return picks.flatMap(([label, entry]) => (entry ? [{ label, entry }] : []));
}

/**
 * A saved loop id (a pin, a recent pick, the last loop) as the catalogue has it now (`SYS-platform-beta/nav-family-parts-coverage`,
 * owner s758): a family's part 2 or 3 ("…-2") and its "(complete)" ("…:complete") became the family's one loop, and a one-group
 * area's Complete ("family:<area>:complete") became that group's loop. A group's door-only loop ("…:door", owner s760: a gate
 * is no reason to split a loop) became the group's one loop. Any other id is kept as it is.
 */
export function loopIdNow(id: string, ids: ReadonlySet<string>): string {
  if (ids.has(id) || !id.startsWith("family:")) return id;
  const base = id.replace(/:(complete|door)$/, "").replace(/-\d+$/, "");
  if (ids.has(base)) return base;
  const area = /^family:([^:]+):complete$/.exec(id)?.[1];
  const own = area ? [...ids].filter((k) => k.startsWith(`family:${area}:`)) : [];
  return own.length === 1 ? own[0] : id;
}

/** Recent picks resolved against the catalogue; ids no longer in it are dropped. */
export function resolveRecent(
  recent: readonly RecentPick[], destinations: readonly Destination[], loops: readonly LoopEntry[],
): ({ kind: "destination"; entry: Destination } | { kind: "loop"; entry: LoopEntry })[] {
  type Resolved = { kind: "destination"; entry: Destination } | { kind: "loop"; entry: LoopEntry };
  return recent.flatMap((r): Resolved[] => {
    if (r.kind === "destination") {
      const entry = destinations.find((d) => d.id === r.id);
      return entry ? [{ kind: "destination" as const, entry }] : [];
    }
    const id = loopIdNow(r.id, new Set(loops.map((l) => l.id)));
    const entry = loops.find((l) => l.id === id);
    return entry ? [{ kind: "loop" as const, entry }] : [];
  });
}

/**
 * Pinned entries in pin order, and the rest without them (`SYS-platform-beta/nav-pins`): pinned rows sit above
 * everything else in their list, so the grouped list leaves them out. Pins no longer in the catalogue are dropped.
 */
export function splitPinned<T extends { id: string }>(
  pins: readonly RecentPick[], kind: RecentPick["kind"], all: readonly T[], shown: readonly T[],
): { pinned: T[]; rest: T[] } {
  const byId = new Map(all.map((e) => [e.id, e]));
  const known = new Set(byId.keys());
  const ids = [...new Set(pins.filter((p) => p.kind === kind).map((p) => (kind === "loop" ? loopIdNow(p.id, known) : p.id)))];
  const pinned = ids.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
  const set = new Set(ids);
  return { pinned, rest: shown.filter((e) => !set.has(e.id)) };
}

/** A loop's level for sorting and banding: the stated minimum, else the estimate, else unrated. */
export function loopLevel(l: LoopEntry): number | null {
  return l.level?.min ?? l.estimate ?? null;
}

export function loopLevelLabel(l: LoopEntry): string {
  if (l.level) {
    const { min, max } = l.level;
    return max === undefined ? `${min}+` : max === min ? `${min}` : `${min}–${max}`;
  }
  return l.estimate !== undefined ? `~L${l.estimate} est.` : "No Level";
}

/** The band a level falls in: 0 for 1–5, 1 for 6–10, …; null for unrated. */
export function bandOf(level: number | null): number | null {
  return level === null ? null : Math.max(0, Math.floor((level - 1) / 5));
}

/** One area of the Loops list (look c, owner s759 pick; `SYS-platform-beta/nav-family-parts-coverage` slice 2). */
export interface LoopArea {
  /** The loops' place (`loopPlace`): a built-in loop's place name, else its area; "" for none (a recorded path off the map's areas). */
  area: string;
  /** Whole Area first, then by level, then by name. */
  entries: LoopEntry[];
  /** The area row's line: "2 bands · boss: kobold king", "boss: <name>", or "". */
  sub: string;
  /** The area row's count: "3 loops", or a one-loop area's rooms ("214 rooms"). */
  count: string;
}

/** The area's own loop of all its groups ("<Area>: Whole Area", `families.ts` `COMPLETE_NAME.area`). */
const isWhole = (l: LoopEntry) => l.why?.family?.kind === "complete";

/**
 * A loop's name inside its area's group: the area never repeats (Whole Area; a band's monster names), and a band's name
 * drops the trailing more-monsters tail `familyLabel` adds (owner s759: fewer words). Other loops keep their name.
 */
export function loopShortName(l: LoopEntry): string {
  const place = loopPlace(l);
  const head = `${place}: `;
  if (!place || !l.name.startsWith(head)) return l.name;
  return l.name.slice(head.length).replace(/ and more\b/, "");
}

/**
 * The place a loop is listed under: a built-in group loop's own place name, the part of its name before ": " (`families.ts`
 * names a lap "<place>: <label>"; a place whose name two areas share carries its town or way in, "Graveyard (Silvermere)",
 * while `area` stays "Graveyard"), so two places never merge into one row. Other loops: their area.
 */
export function loopPlace(l: LoopEntry): string {
  if (!l.why?.family) return l.area;
  const at = l.name.indexOf(": ");
  return at > 0 ? l.name.slice(0, at) : l.area;
}

/**
 * The Loops list by area (look c): one row per area, opening to its loops. Areas go by their lowest loop level (unrated
 * last), then name. `bands` counts the area's group loops.
 */
export function groupLoopsByArea(loops: readonly LoopEntry[]): LoopArea[] {
  const by = new Map<string, LoopEntry[]>();
  for (const l of loops) {
    const place = loopPlace(l);
    by.set(place, [...(by.get(place) ?? []), l]);
  }
  const low = (ls: readonly LoopEntry[]) => Math.min(...ls.map((l) => loopLevel(l) ?? Infinity));
  const areas = [...by.entries()].map(([area, ls]) => {
    const entries = [...ls].sort((a, b) => Number(isWhole(b)) - Number(isWhole(a))
      || (loopLevel(a) ?? Infinity) - (loopLevel(b) ?? Infinity) || a.name.localeCompare(b.name));
    const bands = entries.filter((l) => l.why?.family?.kind === "family").length;
    const boss = (entries.find(isWhole) ?? entries.find((l) => l.why?.family?.boss))?.why?.family?.boss?.name;
    const sub = [bands >= 2 ? `${bands} bands` : "", boss ? `boss: ${boss}` : ""].filter(Boolean).join(" · ");
    const rooms = entries.length === 1 ? entries[0].why?.family?.rooms.on : undefined;
    const count = entries.length > 1 ? `${entries.length} loops` : rooms ? `${rooms} rooms` : "1 loop";
    return { area, entries, sub, count, low: low(entries) };
  });
  areas.sort((a, b) => (a.area === "" ? 1 : 0) - (b.area === "" ? 1 : 0) || a.low - b.low || a.area.localeCompare(b.area));
  return areas.map(({ low: _low, ...a }) => a);
}

/**
 * Fits my level: keeps a band within one of the player's. Unrated loops stay (nothing says they don't fit),
 * and an unknown level (not yet read from `stats`) hides nothing.
 */
export function fitsLevel(band: number | null, playerLevel: number): boolean {
  if (band === null || playerLevel <= 0) return true;
  return Math.abs(band - (bandOf(playerLevel) as number)) <= 1;
}

/** Whether a loop's level lies in the Suggested group's window (`suggestedLoops`). */
export function inHuntWindow(loop: LoopEntry, playerLevel: number, over: number, below: number): boolean {
  const lv = loopLevel(loop);
  return lv !== null && lv <= playerLevel + over && lv >= playerLevel - below;
}

/**
 * The Suggested group's loops (`SYS-platform-beta/nav-smart-suggestions`, owner request 12): rated or estimated loops from
 * four levels below the player (`below`, `WINDOW_BELOW`) to the class's ceiling above (`over`: nav/classWindow.ts, -1 for a Mage or
 * Priest to +2 for a Warrior or Witchunter, both ends lower for a full caster, `huntWindow`; `SYS-platform-beta/nav-planner-class-window`, owner s541), tighter than Fits my
 * level's bands, which keep a level-2 loop for a level-10 player, reachable from here. A loop whose ordinary fight costs a
 * character of the player's level more HP than it can lose and walk away comes after every other (`LoopWhy.fightsFrom`,
 * `SYS-platform-beta/nav-suggested-deadly-top`); a full caster (`frail`) is judged by its own mark (`LoopWhy.frailFrom`).
 * No loop is left out for its danger (owner 2026-12-22). Loops at or below the player's level come first, then those above it
 * (`SYS-platform-beta/nav-suggested-above-level`: a nearer levels 16-20 loop topped a level-15 list and killed the
 * character); within each, a starved lap after the others (`LoopWhy.starved`, `SYS-platform-beta/nav-loop-small-area-audit`:
 * the Sewer Tunnel's 3 rooms beside Slum Street), then the most experience a minute (`LoopWhy.exp`; owner s555,
 * `SYS-platform-beta/loop-coverage-talk`: a level-10 pair belongs on the Crypt's lower floors, not floor 1; a loop without
 * the estimate after those with it; `worthOf`: that figure for this character and its monster rules, `loopWorth`), then nearest first, then closest in level. Unrated loops and an unknown level suggest
 * nothing, nor does a loop worth nothing (`SYS-platform-beta/loop-worth-counts-calm`: a town whose people a run does not fight).
 * With no loop in that window, or only ones too hard, the loops under it join in the same order (`SYS-platform-beta/suggested-loops-empty-past-54`:
 * a Warrior had none from level 55 to 75); if those are all too hard as well, the window's own stay.
 */
export function suggestedLoops(
  loops: readonly LoopEntry[], playerLevel: number, distanceOf: (l: LoopEntry) => number | null, most = 3,
  over: number = WINDOW_OVER_RANGE.most, below: number = WINDOW_BELOW, frail = false,
  worthOf: (l: LoopEntry) => number | undefined = (l) => l.why?.exp,
): { entry: LoopEntry; steps: number }[] {
  if (playerLevel <= 0) return [];
  const reached = (under: number) => loops.flatMap((entry) => {
    const lv = loopLevel(entry);
    if (!inHuntWindow(entry, playerLevel, over, under) || lv === null) return [];
    const steps = distanceOf(entry);
    if (steps === null) return [];
    const exp = worthOf(entry);
    return exp === 0 ? [] : [{ entry, steps, from: (frail ? entry.why?.frailFrom : undefined) ?? entry.why?.fightsFrom ?? 0, above: lv > playerLevel, starved: entry.why?.starved !== undefined, gap: Math.abs(lv - playerLevel), exp: exp ?? -1 }];
  });
  const hard = (l: ReturnType<typeof reached>[number]) => l.from > playerLevel;
  let fit = reached(below);
  if (fit.every(hard)) { // true of an empty window too
    const lower = reached(Infinity);
    if (!fit.length || !lower.every(hard)) fit = lower;
  }
  fit.sort((a, b) => Number(hard(a)) - Number(hard(b)) || Number(a.above) - Number(b.above) || Number(a.starved) - Number(b.starved) || b.exp - a.exp || a.steps - b.steps || a.gap - b.gap || a.entry.name.localeCompare(b.entry.name));
  return fit.slice(0, most).map(({ entry, steps }) => ({ entry, steps }));
}

/**
 * Special moves in plain words (spec §2 Confirmation). The manual lists every word here (sections4to5.test.ts);
 * `drop` is the one-way drop (SYS-platform-beta/nav-drift-fall-as-move).
 */
export const SPECIAL_WORDS: Record<Exclude<MoveKind, "walk">, string> = {
  door: "opens or bashes a door",
  search: "searches for a hidden exit",
  toll: "pays a toll",
  key: "uses a key or ticket",
  text: "types a phrase (climb, go…)",
  trap: "crosses a trapped exit",
  spell: "crosses a spell exit",
  hidden: "uses a secret exit",
  drop: "drops down a one-way fall",
  command: "uses a room's command (go portal, push panel…)",
  lever: "works a lever or button in another room (pull lever…)",
};

export function specialsText(specials: Partial<Record<MoveKind, number>>): string[] {
  return (Object.keys(SPECIAL_WORDS) as (keyof typeof SPECIAL_WORDS)[])
    .filter((k) => (specials[k] ?? 0) > 0)
    .map((k) => `${SPECIAL_WORDS[k]}${(specials[k] ?? 0) > 1 ? ` (×${specials[k]})` : ""}`);
}

/** Route cost is fractional (special moves cost more); the player sees whole steps. */
export const stepsText = (cost: number | null) => (cost === null ? "" : `${Math.round(cost)} step${Math.round(cost) === 1 ? "" : "s"}`);

/**
 * SYS-platform-beta/ux-loop-row-two-line-steps (canvas #8): a loop row's steps as two lines, the walk there over the lap,
 * "18 steps away" over "60-step lap". At the loop already, the first line says "You are here" (the run confirmation's map
 * word).
 */
export function loopStepsLines(cost: number, lapSteps: number): [away: string, lap: string] {
  return [Math.round(cost) === 0 ? "You are here" : `${stepsText(cost)} away`, `${lapSteps}-step lap`];
}

/**
 * The room sets the Travel lists' rows ask about, each once, in list order (SYS-platform-beta/nav-travel-search-cold-first-key):
 * destinations by group as the Destinations tab draws them, then each loop's start rooms as its row asks.
 */
export function listRoomSets(destinations: readonly Destination[], loops: readonly LoopEntry[]): (readonly string[])[] {
  const seen = new Set<string>();
  const sets: (readonly string[])[] = [];
  const add = (rooms: readonly string[]) => {
    const key = rooms.join(",");
    if (!seen.has(key)) { seen.add(key); sets.push(rooms); }
  };
  for (const g of groupDestinations(destinations)) g.entries.forEach((d) => add(d.rooms));
  loops.forEach((l) => add(l.steps.map((s) => s.from)));
  return sets;
}

/** The memoized per-row answers a Travel row reads (web-client `useTravel`). */
export interface RowAnswers {
  distanceTo(rooms: readonly string[]): number | null;
  buyOnTheWay(rooms: readonly string[]): unknown;
  leversOnTheWay(rooms: readonly string[]): unknown;
  whyNoRoute(rooms: readonly string[]): string | null;
}

/**
 * Answers the next row with no route the way the row itself would (its buy, else its lever way, and its reason), so the
 * answers are memoized before a search draws the row; rows with a route cost a lookup and are passed in the same step
 * (SYS-platform-beta/nav-travel-search-cold-first-key). True while rows are left.
 */
export function warmNextRow(cursor: { sets: readonly (readonly string[])[]; next: number }, a: RowAnswers): boolean {
  while (cursor.next < cursor.sets.length) {
    const rooms = cursor.sets[cursor.next++]!;
    if (a.distanceTo(rooms) !== null) continue;
    if (!a.buyOnTheWay(rooms)) a.leversOnTheWay(rooms);
    a.whyNoRoute(rooms);
    return cursor.next < cursor.sets.length;
  }
  return false;
}
