/**
 * One-way exits and jumps on a planned route (`SYS-platform-beta/nav-route`): a drop or skill jump with no
 * way back, what it costs to take one, and the player's one-way choice. Split from `route.ts` (client-runner-pure-modules).
 */

import { exitLands, movesOf, roomKey, type RoomExit, type RoomGraph } from "../model/stream/room-graph.js";
import type { CommandNeed, ExitGate, SkillMiss } from "./gates.js";
import { hurtAt, leastAt, mergeStays, stayWords } from "./roomDrift.js";
import { chancePct, type Drop, isRoute, judgeDrift, keySales, lapStepRefused, planRoute, type Route, type RouteStep, skillChance, statName, statOf, type Traveller } from "./route.js";

/**
 * The drop a route step takes (`kind: "drop"`): the exit out of `from` whose moving room sends this character to `to`. The
 * runner rests before it (its `hurt`) and takes the drift room it shows on the way as the landing (`nav/travel.ts`).
 */
export function dropOf(graph: RoomGraph, step: RouteStep, who: Traveller): (Drop & { exit: RoomExit }) | null {
  if (step.kind !== "drop") return null;
  const room = graph.rooms.get(step.from);
  for (const exit of room ? movesOf(room) : []) {
    if (!exit.drift) continue;
    const v = judgeDrift(exit.drift, { ...who, drops: true });
    if (v !== "pass" && "drop" in v && v.drop.lands === step.to) return { ...v.drop, exit };
  }
  return null;
}

/**
 * What a route's one-way drops ask the player to accept (`SYS-platform-beta/nav-drift-fall-as-move`, owner s583: the
 * confirmation warns before a run takes one): the drop rooms' names, the worst fall at this character's level, what the
 * way back needs (a harness, or a rope plus a grapple) and the nearest shop past the drop that sells it. Null when the
 * route takes no drop.
 */
export interface OneWay {
  rooms: string[];
  hurt: number;
  /** The least the worst fall takes (its lowest roll at this character's level). */
  least: number;
  /** The fall can kill this character even at full health (`hurt` at or over `Traveller.maxHp`; owner s585: warn, still offer). */
  lethal?: boolean;
  /** The fall will kill this character even at full health: even its lowest roll (`least`) is at or over `Traveller.maxHp` (owner s587: say so, still offer). */
  certain?: boolean;
  needs: string;
  /** The nearest room past the last drop selling an item the way back needs (`keySales`), and that item. */
  seller?: { room: string; name: string; item: string };
}

/**
 * What the player chose on the one-way confirmation (`nav/useTravel.ts` plan `oneWay`): take the drop (`drops`), or buy the
 * gear that keeps the room from moving them first (`buyGear`). Carried by the run (`OfflineRunSpec.oneWay`, the reload
 * record) so a re-plan, a resume, autopilot and a reload keep the choice.
 */
export type OneWayChoice = "drop" | "gear" | "light" | "jump" | "cast";

/** Every `OneWayChoice`, for the records that carry one (the reload record, the autopilot spec). */
export const ONE_WAY_CHOICES: readonly OneWayChoice[] = ["drop", "gear", "light", "jump", "cast"];

/** The traveller as a run with this one-way choice plans (`OneWayChoice`); unchanged without one. */
export function withOneWay(who: Traveller, choice: OneWayChoice | undefined): Traveller {
  return choice === "drop" ? { ...who, drops: true } : choice === "gear" ? { ...who, buyGear: true } : choice === "light" ? { ...who, buyLight: true } : choice === "jump" ? { ...who, jumps: true } : choice === "cast" ? { ...who, casts: true } : who;
}

/**
 * What a route's jumps ask the player to accept (`SYS-platform-beta/nav-sweep-unknown-ability-check`, owner s637 "ask each
 * time"): the rooms jumped from, the worst odds at this character's stat, the rooms a miss drops you in, and the most HP that
 * fall takes at this level. Null when the route takes no jump that can miss.
 */
export interface Jump {
  rooms: string[];
  /** The worst jump's odds, a whole percent (`chancePct`), and the stat it rolls on ("Agility"). */
  pct: number;
  stat: string;
  value: number;
  lands: string[];
  hurt: number;
  /** The fall's lowest damage at this level: equal to `hurt` for a fixed-damage fall, which reads as one number. */
  least: number;
}

/**
 * The command gate a step types through: a planned `command` step, or a recorded loop's typed step (`loops.ts` `kindOf`
 * reads any non-direction as `text`, so a recorded `jump north` is kind text; SYS-platform-beta/nav-jump-loop-real-loops).
 * Null for any other step, or a phrase no command exit of that room to that room takes.
 */
export function commandGateOf(graph: RoomGraph, step: RouteStep): Extract<ExitGate, { k: "command" }> | null {
  if (step.kind !== "command" && step.kind !== "text") return null;
  const node = graph.rooms.get(step.from);
  const typed = step.command.trim().replace(/\s+/g, " ").toLowerCase();
  const move = node && movesOf(node).find((e) => e.gate?.k === "command" && e.gate.phrase === typed && exitLands(e) === step.to);
  return move?.gate?.k === "command" ? move.gate : null;
}

/** The jump a command step takes: its `skill` need whose miss moves the typist (`SkillMiss`), or null for any other step. */
export function jumpNeedOf(graph: RoomGraph, step: RouteStep): Extract<CommandNeed, { k: "skill" }> | null {
  return commandGateOf(graph, step)?.needs.find((n): n is Extract<CommandNeed, { k: "skill" }> => n.k === "skill" && !!n.miss) ?? null;
}

/** Where a missed jump drops you (`SkillMiss`), for the runner's look after it (`nav/travel.ts`); null for any other step. */
export function jumpMissOf(graph: RoomGraph, step: RouteStep): SkillMiss | null {
  return jumpNeedOf(graph, step)?.miss ?? null;
}

/** The most HP a jump step's miss can take at this character's level, 0 when it can't miss (or isn't a jump). */
export function jumpHurt(graph: RoomGraph, step: RouteStep, who: Traveller): number {
  const need = jumpNeedOf(graph, step);
  const value = need ? statOf(need.stat, who) : undefined;
  if (!need?.miss?.hurt || (value !== undefined && skillChance(need, value) >= 1)) return 0;
  return hurtAt(need.miss.hurt, who.level ?? 0);
}

export function jumpOf(graph: RoomGraph, route: Route, who: Traveller): Jump | null {
  const jumps = route.steps.flatMap((st) => {
    const need = jumpNeedOf(graph, st);
    const value = need ? statOf(need.stat, who) : undefined;
    const p = need && value !== undefined ? skillChance(need, value) : 1;
    return need && value !== undefined && p > 0 && p < 1 ? [{ st, need, p, value }] : [];
  });
  if (!jumps.length) return null;
  const name = (key: string) => graph.rooms.get(key)?.name ?? key;
  const worst = jumps.reduce((a, b) => (b.p < a.p ? b : a));
  const falls = jumps.map(({ need }) => (need.miss!.hurt && who.level !== undefined ? { hurt: hurtAt(need.miss!.hurt, who.level), least: leastAt(need.miss!.hurt, who.level) } : { hurt: 0, least: 0 }));
  const { hurt, least } = falls.reduce((a, b) => (b.hurt > a.hurt ? b : a));
  const lands = jumps.map(({ need }) => name(roomKey(need.miss!.lands.map, need.miss!.lands.room)));
  return { rooms: [...new Set(jumps.map(({ st }) => name(st.from)))], pct: chancePct(worst.p), stat: statName(worst.need.stat), value: worst.value, lands: [...new Set(lands)], hurt, least };
}

/**
 * The jumps a loop's lap takes that have no way round (`SYS-platform-beta/nav-jump-loop-laps-ask`, owner s638 "ask once per
 * loop"): the lap's recorded steps this character is refused and can't walk round, read as one route. Null when the lap
 * takes no jump that can miss. The one confirmation covers every lap.
 */
export function lapJumpOf(graph: RoomGraph, steps: readonly RouteStep[], who: Traveller): Jump | null {
  const needed = steps.filter((s) => lapStepRefused(graph, s, who) && !isRoute(planRoute(graph, s.from, [s.to], who)));
  return needed.length ? jumpOf(graph, { steps: needed, to: needed[needed.length - 1].to, cost: 0 }, who) : null;
}

/** Two jumps' warnings as one: the worse odds, the harder fall, every room jumped from and every room a miss lands in. */
export function mergeJumps(a: Jump | null, b: Jump | null): Jump | null {
  if (!a || !b) return a ?? b;
  const worst = b.pct < a.pct ? b : a;
  const fall = b.hurt > a.hurt ? b : a;
  return { rooms: [...new Set([...a.rooms, ...b.rooms])], pct: worst.pct, stat: worst.stat, value: worst.value, lands: [...new Set([...a.lands, ...b.lands])], hurt: fall.hurt, least: fall.least };
}

export function oneWayOf(graph: RoomGraph, route: Route, who: Traveller): OneWay | null {
  const drops = route.steps.flatMap((st) => {
    const d = dropOf(graph, st, who);
    return d ? [{ d, step: st }] : [];
  });
  if (!drops.length) return null;
  const rooms = [...new Set(drops.map(({ d }) => graph.rooms.get(exitLands(d.exit))?.name ?? exitLands(d.exit)))];
  const items = [...new Set(drops.flatMap(({ d }) => (d.exit.drift?.stay?.carry ?? []).flat()))];
  const needs = stayWords(mergeStays(drops.map(({ d }) => d.exit.drift?.stay)) ?? {}).replace(/^carrying /, "");
  const worst = drops.reduce((a, b) => (b.d.hurt > a.d.hurt ? b : a)).d;
  const { hurt, least } = worst;
  const kills = (n: number) => n > 0 && who.maxHp !== undefined && who.maxHp <= n;
  const certain = drops.some(({ d }) => kills(d.least));
  const out: OneWay = { rooms, hurt, least, ...(kills(hurt) ? { lethal: true } : {}), ...(certain ? { certain: true } : {}), needs };
  const sales = keySales(graph);
  const shops = items.flatMap((it) => (sales.get(it)?.rooms ?? []).map((room) => ({ room, item: it })));
  const last = drops[drops.length - 1].step.to;
  const near = shops.length ? planRoute(graph, last, shops.map((x) => x.room), { ...who, drops: false }) : null;
  if (near && isRoute(near)) {
    const at = shops.find((x) => x.room === near.to)!;
    const item = graph.rooms.get(at.room)?.sells?.find((sl) => sl.item.toLowerCase() === at.item)?.item ?? at.item;
    out.seller = { room: at.room, name: graph.rooms.get(at.room)?.name ?? at.room, item };
  }
  return out;
}

/**
 * What a route's casting phrases ask the player to accept (SYS-platform-beta/nav-gated-loop-altar-exit-cast, owner s768 "ask
 * once", as the rooftop jump): the rooms typed in, each phrase and the spell it casts on you (black gem: blind and confused for
 * a while). Null when the route types none. Go Anyway runs with the "cast" choice (`Traveller.casts`).
 */
export interface CastExit {
  rooms: string[];
  phrases: string[];
  spells: string[];
  /** What the spells do, as the warning words it (`castDoes`: blindness 107, confusion 71), when the data names it. */
  does: string[];
}

export function castOf(graph: RoomGraph, route: Route): CastExit | null {
  const hits = route.steps.flatMap((st) => {
    const gate = commandGateOf(graph, st);
    const need = gate?.needs.find((n): n is Extract<CommandNeed, { k: "opaque" }> => n.k === "opaque" && !!n.cast);
    return gate && need ? [{ st, phrase: gate.phrase, spell: need.cast!, does: need.castDoes }] : [];
  });
  if (!hits.length) return null;
  const uniq = (xs: string[]) => [...new Set(xs)];
  return { rooms: uniq(hits.map(({ st }) => graph.rooms.get(st.from)?.name ?? st.from)), phrases: uniq(hits.map((h) => h.phrase)), spells: uniq(hits.map((h) => h.spell)), does: uniq(hits.flatMap((h) => (h.does ? [h.does] : []))) };
}
