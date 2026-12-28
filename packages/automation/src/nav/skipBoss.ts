/**
 * Skip the Boss (`SYS-platform-beta/nav-family-parts-coverage` slice 2, owner s759 pick c; `SYS-platform-beta/skip-boss-own-room`,
 * owner 2026-12-15; mmud/docs/ideas/skip-boss-own-room.md): a loop with a boss (`FamilyWhy.boss`, the s573 rule) has a per-loop
 * box, ticked by default. Most bosses are listed in exactly one room in the world (95 of 130 on the 2026-12-15 spawn table): that
 * room is the boss's own, and a ticked lap goes around it (`bossLap`). A boss listed in two rooms or more roams: the run treats it as
 * Leave on Sight (the existing `leave` rule: go the moment it shows, keep out of that room for a while). When the boss's room is the
 * only way to other rooms of the lap, the lap still passes through and the card says so; where that way is a lever that works only
 * with the room empty, the rooms behind it are off the lap while the boss stands (`leverCut`). The `leave` rule stays on every boss: one can
 * be met away from its room. The player's own rule for that name wins (owner s571, `nav-loop-monster-rules`): its room stays on the lap.
 * A Whole Area passes several groups, each with its own boss (`FamilyWhy.bosses`): the box covers every one of them.
 *
 * The lap is cut when a run is planned or started, never in the catalogue: the box and the player's rules decide it, and the loop keeps
 * its one id, so saved ticks, Resume Run, a reload and Autopilot all name the same loop.
 *
 * Choose Bosses (`SYS-platform-beta/loop-choose-bosses`, owner s847; mmud/docs/ideas/party-tab-and-choose-bosses-s847.md): a loop
 * with two or more bosses keeps a list of the ones to fight (`fights`, by loop id). A boss on it is treated as one the player has a
 * rule for: no `leave` is added and its room stays on the lap. The list only counts while the box is ticked; with none saved the
 * box does what it always did.
 */

import type { NavCatalog, SpawnTable } from "./catalog.js";
import { movesOf, type RoomGraph } from "../model/stream/room-graph.js";
import type { MonsterRule } from "./travel.js";
import type { LoopEntry } from "./loops.js";
import { frontDoorKit, withLap } from "./families.js";
import { isRoute, planRoute, type RouteStep, type Traveller } from "./route.js";

/** The loop's boss by the data rule, when it has one. */
export function loopBoss(l: Pick<LoopEntry, "why"> | null | undefined): { name: string; level: number | null } | undefined {
  return l?.why?.family?.boss;
}

/** Every boss the loop's lap passes: the named one first, then the other groups' (strongest first). */
export function loopBosses(l: Pick<LoopEntry, "why"> | null | undefined): { name: string; level: number | null }[] {
  const f = l?.why?.family;
  return f ? [...(f.boss ? [f.boss] : []), ...(f.bosses ?? [])] : [];
}

/** Whether Skip the Boss is ticked for this loop: on unless the player unticked it. */
export function skipsBoss(choices: Readonly<Record<string, boolean>> | undefined, loopId: string): boolean {
  return choices?.[loopId] !== false;
}

/** The bosses of a loop, each name once: the list Choose Bosses shows (two or more, or there is no list). */
export function bossNames(l: Pick<LoopEntry, "why"> | null | undefined): string[] {
  return [...new Set(loopBosses(l).map((b) => b.name))];
}

/** The bosses the player chose to fight on this loop (Choose Bosses), lower-cased. */
export function fightsOf(fights: Readonly<Record<string, readonly string[]>> | undefined, loopId: string): string[] {
  return (fights?.[loopId] ?? []).map((n) => n.toLowerCase());
}

/**
 * The monster rules a run uses: the player's, plus `boss -> leave` for every boss the loop passes while it runs with the box
 * ticked, unless the player has a rule for that name or chose to fight it (`fights`). Returns the same object when nothing is added.
 */
export function runRules(
  rules: Readonly<Record<string, MonsterRule>>,
  loop: Pick<LoopEntry, "id" | "why"> | null | undefined,
  choices: Readonly<Record<string, boolean>> | undefined,
  fights?: Readonly<Record<string, readonly string[]>>,
): Record<string, MonsterRule> {
  if (!loop || !skipsBoss(choices, loop.id)) return rules as Record<string, MonsterRule>;
  const fought = new Set(fightsOf(fights, loop.id));
  const add = [...new Set(loopBosses(loop).map((b) => b.name.toLowerCase()))].filter((k) => !(k in rules) && !fought.has(k));
  if (!add.length) return rules as Record<string, MonsterRule>;
  return { ...rules, ...Object.fromEntries(add.map((k) => [k, "leave" as const])) };
}

const homes = new WeakMap<SpawnTable, ReadonlyMap<string, string>>();
/** Each monster (lower-cased name) listed in exactly one room in the world, and that room. */
export function onlyRooms(table: SpawnTable): ReadonlyMap<string, string> {
  let out = homes.get(table);
  if (!out) {
    const at = new Map<string, string | null>(); // null: in more than one
    for (const [room, si] of Object.entries(table.rooms)) {
      for (const name of new Set(table.sets[si].m.map((i) => table.monsters[i].name.toLowerCase()))) at.set(name, at.has(name) ? null : room);
    }
    homes.set(table, (out = new Map([...at].filter((e): e is [string, string] => e[1] !== null))));
  }
  return out;
}

/** What Skip the Boss does on one loop, ticked: which bosses it goes around, passes through, or leaves on sight. */
export interface BossSkip {
  /** Bosses whose own room the lap leaves out. */
  around: string[];
  /** Bosses whose own room is the only way to other rooms of the lap: passed through, left on sight. */
  through: string[];
  /** Bosses that roam, or whose room the lap never had: left on sight. */
  leave: string[];
  /** The rooms left off the lap (`map:room`): the walk there and the trips off it go around them too, when they can. */
  rooms: string[];
  /** Bosses the player chose to fight (Choose Bosses): their rooms stay on the lap. Absent when none. */
  fight?: string[];
  /**
   * Bosses whose room the lap steps into, where the way on is a lever that works only with the room empty: the rooms behind it are
   * walked only when the boss is gone (`leverCut`; Castle's dark-elf queen). Never also in `through`. Absent when none.
   */
  wait?: string[];
  /**
   * Bosses whose room has no way out but such a lever: a run that stepped in would be shut in with the boss, so the room and the
   * rooms behind it are off the lap (Inner Sanctum's rotting beholder). Never also in `around`. Absent when none.
   */
  sealed?: string[];
  /** The rooms off the lap behind those levers (`map:room`); the lever rooms themselves are in `rooms`. Absent when none. */
  behind?: string[];
}

/** Whether a lap step is taken by a phrase the game refuses while any monster is in the room (`nomonsters`). */
function needsClear(graph: RoomGraph, step: RouteStep): boolean {
  const room = graph.rooms.get(step.from);
  const gate = room && movesOf(room).find((e) => e.destKey === step.to && (e.gate?.k !== "command" || e.gate.phrase === step.command))?.gate;
  const clear = (needs: readonly { k: string }[] | undefined) => !!needs?.some((n) => n.k === "nomonsters");
  if (gate?.k === "command") return clear(gate.needs);
  if (gate?.k !== "door" || !gate.lever?.length) return false;
  // A door only its lever opens: every phrase the step would type is refused with a monster here.
  const typed = gate.lever.filter((l) => step.retry?.includes(l.phrase));
  return typed.length > 0 && typed.every((l) => clear(l.needs)) && !step.retry!.some((c) => /^(bash|picklock|use) /.test(c));
}

/**
 * A lap that has to pass boss room `room`, when the way on from it is a lever the game refuses while a monster is there
 * (`SYS-platform-beta/skip-boss-through-room-lever`, owner 2026-12-18): the lap without the rooms only that lever reaches. Where
 * the lap comes back to the room (`kind: "wait"`), the room stays and the step after carries the stretch as `behind`, for the
 * runner to walk when the room is clear. Where it doesn't, the room goes too (`kind: "sealed"`). Null when no such lever is on
 * the lap, or the rest can't be joined without it.
 */
export function leverCut(graph: RoomGraph, steps: readonly RouteStep[], room: string, who: Traveller, floor = 0): { steps: RouteStep[]; kind: "wait" | "sealed"; behind: string[] } | null {
  const n = steps.length;
  const lever = steps.findIndex((s) => s.from === room && needsClear(graph, s));
  const before = steps.find((s) => s.to === room && s.from !== room)?.from;
  if (lever < 0 || before === undefined) return null;
  // The stretch after the lever, as far as its rooms can be reached no other way: a fact of the map, so judged for a walker
  // every door opens for, at the loop's own level at least (`floor`): a door or a level gate this character can't pass is not
  // what puts a room behind the lever.
  const opener: Traveller = { ...frontDoorKit(graph), level: Math.max(who.level ?? 0, floor), copper: 1e6, passesTests: true };
  const shut = new Set([room]), behind = new Set<string>();
  let last = lever;
  for (let k = 0; k < n; k++) {
    const to = steps[(lever + k) % n].to;
    if (to === room || (!behind.has(to) && isRoute(planRoute(graph, before, to, opener, { avoid: shut })))) break;
    behind.add(to);
    last = (lever + k + 1) % n;
  }
  if (!behind.size) return null;
  if (steps[last].to === room && steps[last].from !== room) {
    const cut = new Set<number>(), stretch: RouteStep[] = [];
    for (let i = lever; ; i = (i + 1) % n) { cut.add(i); stretch.push(steps[i]); if (i === last) break; }
    const next = (last + 1) % n;
    if (cut.size < n && steps[next].from === room) {
      return { steps: steps.flatMap((s, i) => (cut.has(i) ? [] : [i === next ? { ...s, behind: stretch } : s])), kind: "wait", behind: [...behind] };
    }
  }
  // Never the room with no way out: where this character has no way round (a door they can't open), the lap is joined as the
  // map allows, and the run's own planning says what they lack.
  const off = new Set([room, ...behind]);
  let lap = lapAround(graph, steps, off, who);
  if (lap.through.size) lap = lapAround(graph, steps, off, opener);
  return lap.through.size ? null : { steps: lap.steps, kind: "sealed", behind: [...behind] };
}

/**
 * `steps` without the rooms in `shut`: each stretch through them is dropped (a dead end) or replaced by a way round to the lap's next
 * room. A shut room with no way round is opened again and returned in `through`, so no other room of the lap is ever lost.
 */
export function lapAround(graph: RoomGraph, steps: readonly RouteStep[], shut: ReadonlySet<string>, who: Traveller): { steps: RouteStep[]; through: Set<string> } {
  const closed = new Set(shut), through = new Set<string>();
  const open = (rooms: Iterable<string>) => { for (const r of rooms) { closed.delete(r); through.add(r); } };
  for (;;) {
    const first = steps.findIndex((s) => !closed.has(s.from));
    if (first < 0) { open([...closed]); continue; }
    const turned = first === 0 ? steps : [...steps.slice(first), ...steps.slice(0, first)];
    const out: RouteStep[] = [];
    let stuck: string[] | null = null;
    for (let i = 0; i < turned.length && !stuck; i++) {
      if (!closed.has(turned[i].to)) { out.push(turned[i]); continue; }
      const from = turned[i].from, met = new Set<string>();
      for (; closed.has(turned[i].to); i++) met.add(turned[i].to);
      const to = turned[i].to;
      if (from === to) continue;
      const way = planRoute(graph, from, to, who, { avoid: closed });
      if (isRoute(way)) { out.push(...way.steps); continue; }
      // One of several boss rooms in a row may be enough (the other a dead end behind it).
      const one = met.size > 1 ? [...met].find((r) => isRoute(planRoute(graph, from, to, who, { avoid: new Set([...closed].filter((k) => k !== r)) }))) : undefined;
      stuck = one ? [one] : [...met];
    }
    if (stuck) { open(stuck); continue; }
    if (out.length === 0 && steps.length > 0) { open([...closed]); continue; } // one room left is no lap
    return { steps: out, through };
  }
}

/** The world a lap is cut in: the map and the catalogue's spawn table (with its dark rooms, for the card). */
export type BossWorld = Partial<Pick<NavCatalog, "spawnTable" | "dark" | "darkLight" | "startRoom">>;

/**
 * The loop without `rooms` (Autopilot and the headless runner, which are sent the rooms the tab's lap left out). The list comes
 * from the client, so only a room that is the one home of a boss of this loop is taken out: anything else in it is ignored, and
 * the cut costs no more than the tab's own.
 */
export function withoutRooms(loop: LoopEntry, rooms: readonly string[], graph: RoomGraph, world: BossWorld | null | undefined, who: Traveller): LoopEntry {
  if (!rooms.length || !world?.spawnTable) return loop;
  const homes = onlyRooms(world.spawnTable);
  const own = new Set(loopBosses(loop).map((b) => homes.get(b.name.toLowerCase())));
  const on = new Set(loop.steps.map((s) => s.from));
  const shut = new Set(rooms.filter((r) => on.has(r) && own.has(r)));
  if (!shut.size) return loop;
  const lap = lapAround(graph, loop.steps, shut, who);
  let steps: readonly RouteStep[] = lap.through.size === shut.size ? loop.steps : lap.steps;
  // A room that had to stay: its lever may still keep the rooms behind it off the lap (`leverCut`).
  for (const r of lap.through) steps = leverCut(graph, steps, r, who, loop.level?.min)?.steps ?? steps;
  return steps === loop.steps ? loop : withLap(loop, [...steps], graph, { ...world, spawnTable: world.spawnTable });
}

/**
 * The lap Skip the Boss walks on `loop` when ticked, and what it does about each boss; null for a loop with no boss. `rules`: the
 * player's own (a boss they have a rule for is left out of it all). `who`: the character, so a way round is one they can walk.
 * `fight`: the bosses chosen to fight on this loop (`fightsOf`), kept on the lap as a ruled boss is.
 */
export function bossLap(
  loop: LoopEntry, rules: Readonly<Record<string, MonsterRule>>, graph: RoomGraph | null, world: BossWorld | null | undefined, who: Traveller,
  fight: readonly string[] = [],
): { entry: LoopEntry; skip: BossSkip } | null {
  const names = bossNames(loop);
  if (!names.length) return null;
  const fought = names.filter((n) => !(n.toLowerCase() in rules) && fight.includes(n.toLowerCase()));
  const mine = names.filter((n) => !(n.toLowerCase() in rules) && !fought.includes(n));
  const home = world?.spawnTable ? onlyRooms(world.spawnTable) : new Map<string, string>();
  const on = new Set(loop.steps.map((s) => s.from));
  const roomOf = (n: string) => { const r = home.get(n.toLowerCase()); return graph && r !== undefined && on.has(r) ? r : undefined; };
  const shut = [...new Set(mine.map(roomOf).filter((r): r is string => r !== undefined))];
  // A boss the player has a rule for may share the room: their rule keeps it on the lap.
  const kept = new Set(names.filter((n) => !mine.includes(n)).map(roomOf));
  const cut = shut.filter((r) => !kept.has(r));
  const entry = graph ? withoutRooms(loop, cut, graph, world, who) : loop;
  const walked = new Set(entry.steps.map((s) => s.from));
  // A lever room keeps the rooms behind it off the lap: it stays (the stretch waits on a step from it) or goes with them.
  const waits = new Set(entry.steps.filter((s) => s.behind).map((s) => s.from));
  const behind = entry === loop ? [] : [...on].filter((r) => !walked.has(r) && !cut.includes(r));
  const sealed = new Set(behind.length ? cut.filter((r) => !walked.has(r) && graph && leverCut(graph, loop.steps, r, who, loop.level?.min)?.kind === "sealed") : []);
  const lever = [...waits, ...sealed];
  // `rooms` goes to the runner's own cut (`withoutRooms`), which takes boss rooms only: a lever room that stays is named too.
  const skip: BossSkip = { around: [], through: [], leave: [], rooms: shut.filter((r) => !walked.has(r) || waits.has(r)), ...(fought.length ? { fight: fought } : {}) };
  const wait: string[] = [], shutIn: string[] = [];
  for (const n of mine) {
    const r = roomOf(n);
    (r === undefined || kept.has(r) ? skip.leave : waits.has(r) ? wait : sealed.has(r) ? shutIn : walked.has(r) ? skip.through : skip.around).push(n);
  }
  if (wait.length) skip.wait = wait;
  if (shutIn.length) skip.sealed = shutIn;
  if (lever.length && behind.length) skip.behind = behind;
  return { entry, skip };
}

const own = (names: readonly string[]) => (names.length === 1 ? `${the(names[0])}'s room` : `the rooms of ${the(names[0])} and ${the(names[1])}`);
/** "the kobold king", monster 486: a name with a capital stands on its own. */
const the = (name: string) => (/[A-Z]/.test(name) ? name : `the ${name}`);

/** The box's hint (owner 2026-12-15): which bosses the lap goes around, which it has to pass, which it leaves on sight. */
export function skipHint(skip: BossSkip): string {
  const { around, through, leave, fight = [], wait = [], sealed = [] } = skip;
  const all = around.length + through.length + leave.length + wait.length + sealed.length;
  if (!all && !fight.length) return "Set by your monster rule";
  const said: string[] = [];
  if (fight.length) said.push(!all ? "Fights every boss you chose." : fight.length <= 2 ? `Fights ${fight.map(the).join(" and ")}.` : `Fights the ${fight.length} bosses you chose.`);
  if (around.length) said.push(around.length <= 2 ? `Goes around ${own(around)}.` : `Goes around the rooms of ${around.length === all + fight.length ? "its" : around.length} bosses.`);
  if (through.length) said.push(through.length <= 2
    ? `Goes through ${own(through)}, and leaves when the boss shows up.`
    : `Goes through the rooms of ${through.length} bosses, and leaves when one shows up.`);
  // A lever that works only with the room empty (skip-boss-through-room-lever, owner 2026-12-18): the rooms behind it wait.
  if (wait.length) said.push(`Rooms behind ${wait.length <= 2 ? own(wait) : "those bosses' rooms"} wait until the boss is gone.`);
  if (sealed.length) said.push(`Leaves out ${sealed.length <= 2 ? own(sealed) : "those bosses' rooms"} and the rooms behind it: no way out past the boss.`);
  if (leave.length) said.push(leave.length <= 2
    ? `Leaves the room when ${leave.map(the).join(" or ")} shows up.`
    : `Leaves the room when any of its ${leave.length === all + fight.length ? "" : "other "}bosses shows up.`);
  return said.join(" ");
}
