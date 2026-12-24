/**
 * SYS-platform-beta/test-census-baseline-gate (s656): the Travel census as a gate. Pure: a graph, the destinations and the
 * travellers in, a row per (destination, traveller) out, with the invariants every plan must hold and a stable reason code
 * for every no-route. `scripts/travel-census.ts` runs it on the operator's BYO data and compares it with an approved
 * baseline (`.census/baseline.json`, untracked: it names game content). Nothing game-derived lives in this file.
 */
import type { RoomGraph, RoomExit } from "../model/stream/room-graph.js";
import { guardOffers, scriptOffers } from "./keyDetour.js";
import { planTrip, type TripPlan } from "./planTrip.js";
import { judgeExit, NO_WALK_WHY, type Traveller } from "./route.js";
import { withOneWay } from "./routeJumps.js";

export interface CensusDest { id: string; name: string; area?: string; kind: string; rooms: string[]; avoid?: string[] }
export interface CensusWho {
  className: string;
  race: string;
  /** Can pick locks: the class or race carries the Picklocks ability (the caller reads it from the data). Default false. */
  picklock?: boolean;
}
export interface CensusRow {
  /** Destination id and traveller label: the baseline's key. */
  key: string;
  dest: string;
  area: string;
  kind: string;
  who: string;
  routed: boolean;
  /** No route: the stable category of the reason (`reasonCode`). */
  code?: string;
  /** No route: the reason as the Travel window words it (names game content: never tracked). */
  why?: string;
  /** Invariant violations, each a short stable string. */
  violations: string[];
}

/** The traveller's label in a row: its class, with the race when not a Human. */
export const whoLabel = (w: CensusWho) => (w.race === "Human" ? w.className : `${w.className}/${w.race}`);
export const rowKey = (destId: string, who: string) => `${destId}|${who}`;

/** Every category whose pattern the reason text holds. The code is those categories sorted, joined by "+". */
const CATEGORIES: readonly [string, RegExp][] = [
  ["no-way", /\bno way there\b/],
  // Says why there is none (census-reason-unnamed-blocks, s746): not a violation.
  ["no-walk", new RegExp(NO_WALK_WHY.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))],
  ["level", /\blevels? \d+/],
  ["class-race", /\b\w+ only\b/],
  ["needs-item", /\bneeds (?!\d)/],
  ["locked-door", /a locked door/],
  ["door-odds", /a (?:door|lock) too (?:strong|hard)|no one can bash/],
  ["alignment", /an alignment gate/],
  ["fall", /\bfall: up to\b/],
  ["quest", /a quest step/],
  ["hidden-exit", /a hidden exit/],
  ["moving-room", /a room that moves you/],
  ["roll", /a roll on your/],
  ["trap", /a shut trap/],
  ["spell", /a spell that may move you/],
  ["portal-command", /"[^"]+" may do something else/],
  ["key-unseen", /^The way there needs/],
  ["unknown-stats", /the client doesn't know enough/],
];

/** A stable category for a no-route reason: which kinds of block it names, not the words. "other" when none matches. */
export function reasonCode(why: string): string {
  const hit = CATEGORIES.filter(([, re]) => re.test(why)).map(([c]) => c);
  return hit.length ? [...new Set(hit)].sort().join("+") : "other";
}

/**
 * Everything the graph's gates spell out (items, keys, phrases), lower-cased: a named item "exists" when it appears here. Exit
 * gates, and the reason's own moves (route.ts whyMoves): a room spell's needs (the Grand Chamber's `takeitem` of the training
 * key) and an item's use move (the potion of levitation at Mossy Cave's waterfall; nav-no-way-other-teleports, s800).
 */
export function gateText(graph: RoomGraph): string {
  const parts: string[] = [];
  for (const r of graph.rooms.values()) {
    for (const e of r.exits) if (e.gate) parts.push(JSON.stringify(e.gate));
    for (const rule of r.drift?.rules ?? []) parts.push(JSON.stringify(rule.needs));
    for (const u of r.useMoves ?? []) if (u.gate) parts.push(JSON.stringify(u.gate));
  }
  return parts.join("\n").toLowerCase();
}

/**
 * The item names a reason says are carried ("needs X", "The way there needs the X."), comma lists included. "needs X here"
 * is a command's room item (`specialCommands.ts` roomitem), not an exit gate's: it is left out (s657).
 */
export function neededItems(why: string): string[] {
  const out: string[] = [];
  for (const m of why.matchAll(/\bneeds (?:the )?([^,.(]+?)( here)?(?=[,.(]|$)/g)) if (!m[2]) out.push(m[1].trim());
  return out;
}

/**
 * Invariant (b), a no-route reason names a real block: not the bare "no way there", not an unrecognised reason, and every
 * item it says is needed appears in some gate of the graph.
 */
export function reasonViolations(why: string, text: string): string[] {
  const code = reasonCode(why);
  const v: string[] = [];
  if (code === "no-way") v.push("reason-unnamed");
  if (code === "other") v.push("reason-unknown");
  for (const item of neededItems(why)) if (!text.includes(item.toLowerCase())) v.push("reason-phantom-item");
  return [...new Set(v)];
}

const exitsTo = (graph: RoomGraph, from: string, to: string): RoomExit[] => graph.rooms.get(from)?.exits.filter((e) => e.destKey === to) ?? [];

/**
 * Invariant (a), walkable: every step of a routed plan is one `judgeExit` (the planner's own pass check) lets this
 * traveller take, as the plan's confirmations grant it (a drop, a jump, a cast, bought gear and light, the items it buys or fetches).
 * Lever phrases and typed commands are not exit moves and are not judged. A step that starts where the last did not end is a
 * broken chain.
 */
export function walkViolations(graph: RoomGraph, plan: TripPlan, who: Traveller): string[] {
  const items = [...(who.items ?? []), ...(plan.buy ? [plan.buy.item] : []), ...(plan.fetch ?? []).map((f) => f.item)];
  const granted: Traveller = { ...withOneWay(withOneWay(withOneWay(withOneWay(withOneWay(who, "drop"), "gear"), "light"), "jump"), "cast"), items };
  const v = new Set<string>();
  // The lever phrases the plan typed so far, by room: a concealed exit another room opens is open once the plan typed its
  // openers (all of them; one for a toggle), as `openerPlan` marks it in `Traveller.opened` (s657 census-gate-accepted-findings).
  const typed = new Set<string>();
  const openedBy = (e: RoomExit): string[] => {
    const lock = e.gate && "remote" in e.gate ? e.gate.remote : undefined;
    if (!lock) return [];
    const done = lock.via.filter((o) => typed.has(`${o.at}\n${o.phrase}`)).length;
    return (lock.toggle ? done > 0 : done === lock.via.length) ? [lock.id] : [];
  };
  let at: string | undefined;
  for (const s of plan.route.steps) {
    if (!graph.rooms.has(s.from)) v.add("walk-unknown-room");
    else if (at !== undefined && at !== s.from) v.add("walk-broken-chain");
    // A probe (`toggleLegs`) is a try at a lever-toggled door before the lever walk: refused, the route goes on from the door
    // (travel-census-picklock-classes: every Picklocks row the walk check failed was one). The door step after the lever is judged.
    if (s.probe) { at = s.from; continue; }
    at = s.to;
    if (s.kind === "lever") typed.add(`${s.from}\n${s.command}`);
    if (s.kind === "lever" || s.kind === "command" || s.kind === "text") continue;
    const exits = exitsTo(graph, s.from, s.to);
    // A drop or a spell lands elsewhere than the exit's room: the exit is then any exit of the room the step left.
    const cand = exits.length || (s.kind !== "drop" && s.kind !== "spell") ? exits : (graph.rooms.get(s.from)?.exits ?? []);
    if (!cand.length) { v.add("walk-no-exit"); continue; }
    const opened = new Set(cand.flatMap(openedBy));
    if (!cand.some((e) => "move" in judgeExit(e, opened.size ? { ...granted, opened } : granted))) v.add("walk-refused");
  }
  return [...v];
}

export interface CensusInput {
  graph: RoomGraph;
  start: string;
  destinations: readonly CensusDest[];
  who: readonly CensusWho[];
  level?: number;
  /** Plan only destinations i, i+n, ... */
  shard?: [number, number];
  /** Called after each destination, with the milliseconds it took. */
  progress?: (dest: CensusDest, ms: number) => void;
}

/** Plans every destination for every traveller from the start room, as the Travel window does, and checks the invariants. */
export function runCensus({ graph, start, destinations, who, level = 1, shard = [0, 1], progress }: CensusInput): CensusRow[] {
  const offers = [...guardOffers(graph), ...scriptOffers(graph)];
  const text = gateText(graph);
  const rows: CensusRow[] = [];
  destinations.filter((_, i) => i % shard[1] === shard[0]).forEach((dest) => {
    const t0 = Date.now();
    for (const w of who) {
      const traveller: Traveller = { className: w.className, race: w.race, level, copper: 10_000_000, items: [], picklock: w.picklock ?? false };
      const opts = dest.avoid ? { avoid: new Set(dest.avoid) } : {};
      const p = planTrip({ graph, here: start, goals: dest.rooms, who: traveller, opts, offers: () => offers, dropsMode: "seen" });
      const base = { key: rowKey(dest.id, whoLabel(w)), dest: dest.name, area: dest.area ?? "", kind: dest.kind, who: whoLabel(w) };
      if (typeof p === "string") rows.push({ ...base, routed: false, code: reasonCode(p), why: p, violations: reasonViolations(p, text) });
      else rows.push({ ...base, routed: true, violations: walkViolations(graph, p, traveller) });
    }
    progress?.(dest, Date.now() - t0);
  });
  return rows;
}

/** What the baseline keeps per row: routed, or the reason code; plus the violations the owner accepted. */
export interface Baseline {
  level: number;
  rows: Record<string, { r: string; v?: string[] }>;
}

export const baselineOf = (rows: readonly CensusRow[], level: number): Baseline => ({
  level,
  rows: Object.fromEntries(rows.map((r) => [r.key, { r: r.routed ? "routed" : r.code!, ...(r.violations.length ? { v: [...r.violations].sort() } : {}) }])),
});

export interface Comparison {
  /** Routed in the baseline, no route now. */
  regressions: string[];
  /** No route both times, the reason code changed. */
  changed: string[];
  /** No route in the baseline, routed now. */
  improvements: string[];
  /** Violations the baseline didn't hold. */
  violations: string[];
  /** In the baseline, not planned now; and the reverse. */
  missing: string[];
  added: string[];
}

export function compareBaseline(base: Baseline, rows: readonly CensusRow[]): Comparison {
  const c: Comparison = { regressions: [], changed: [], improvements: [], violations: [], missing: [], added: [] };
  const seen = new Set<string>();
  for (const r of rows) {
    seen.add(r.key);
    const b = base.rows[r.key];
    const now = r.routed ? "routed" : r.code!;
    const fresh = r.violations.filter((x) => !b?.v?.includes(x));
    if (fresh.length) c.violations.push(`${r.key}: ${fresh.join(", ")}`);
    if (!b) { c.added.push(r.key); continue; }
    if (b.r === now) continue;
    if (b.r === "routed") c.regressions.push(`${r.key}: routed -> ${now}`);
    else if (now === "routed") c.improvements.push(`${r.key}: ${b.r} -> routed`);
    else c.changed.push(`${r.key}: ${b.r} -> ${now}`);
  }
  for (const k of Object.keys(base.rows)) if (!seen.has(k)) c.missing.push(k);
  return c;
}

/** The comparison fails the gate: a regression, a changed reason, a new violation, or a plan that vanished. */
export const gateFails = (c: Comparison): boolean => c.regressions.length + c.changed.length + c.violations.length + c.missing.length > 0;
