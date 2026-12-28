import { loadGameData } from "../gameData.js";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import { type NavCatalog, type RoundDanger, roundDangers } from "@lazarus/automation/nav/catalog";
import { type Destination } from "@lazarus/automation/nav/destinations";
import type { LoopEntry } from "@lazarus/automation/nav/loops";
import { lapGates, type MoveKind, type Route, type RouteStep } from "@lazarus/automation/nav/route";
import { type CastExit, type Jump } from "@lazarus/automation/nav/routeJumps";
import { lapKeyBuy } from "@lazarus/automation/nav/routeKeys";
import { lapGearAhead } from "@lazarus/automation/nav/routeGear";
import { type LootList, type LootTrade } from "@lazarus/automation/nav/travel";
import { type DarkPlan, type OneWayPlan, type PlanBuy, type PlanFetch } from "@lazarus/automation/nav/planTrip";
import { bossLap, type BossSkip } from "@lazarus/automation/nav/skipBoss";
import { lapRooms } from "./tripDangers.js";

/**
 * A planned trip for the confirmation screen: its shape, its deadly rooms by name, and the lists a plan is made from.
 * Moved whole out of `useTravel.ts` (`SYS-platform-beta/hot-file-splits-second-tier`); no React.
 */

/**
 * The names of the rooms on a run where a monster can `kill` the character in one round, or only knock it out (`roundDangers`;
 * ADR-0021's fourth reveal exception and "Knock-outs too", owner s775 "Warn only"), in walking order, the way there first,
 * then the lap's; each name once, under the worse of the two. Null when the run has none. The confirmation names them before
 * Go (nav-route-lethal-warn-placement, owner s775 "Plan card + short line").
 */
export function planLethal(graph: { rooms: ReadonlyMap<string, { name: string }> }, killers: ReadonlyMap<string, RoundDanger>, ...legs: readonly (readonly { to: string }[])[]): DeadlyRooms | null {
  const worst = new Map<string, RoundDanger>();
  for (const leg of legs) for (const s of leg) {
    const danger = killers.get(s.to);
    if (!danger) continue;
    const name = graph.rooms.get(s.to)?.name ?? s.to;
    if (worst.get(name) !== "kill") worst.set(name, danger);
  }
  const of = (danger: RoundDanger) => [...worst].filter(([, d]) => d === danger).map(([name]) => name);
  return worst.size ? { kill: of("kill"), knockout: of("knockout") } : null;
}

/** A run's deadly rooms by name: where a monster can kill the character in one round, and where one can only knock it out. */
export type DeadlyRooms = Readonly<Record<RoundDanger, readonly string[]>> & { /** This player leads a party: the words never say for whom. */ readonly party?: true };
/** Step Back's question (way-round-every-trip): its plan has no safe way. `from` = the room it was asked in, `to` = the room back. */
export interface BackAsk { from: string | null; to: string; plan: TravelPlan; lethal: DeadlyRooms }

/** Why a plan with `noSafeWay` starts nothing without the player's yes (way-round-every-trip). */
export const NO_SAFE_WAY = "Every way there goes through deadly rooms.";

/** Go Around Deadly Rooms on a plan: ticked or not, and whether the loop's own lap walks deadly rooms, which it never misses. */
export interface WayRound { on: boolean; lap?: true }

/**
 * A loop's plan with Go Around Deadly Rooms (loop-go-around-deadly-rooms, ADR-0021 opt-in way round). When the plain way there
 * crosses rooms where a monster can kill the character in one round (`killers`), it is planned again with those rooms shut, the
 * lap's own left open. A way found so puts the box on the plan, and is the plan when the box is `ticked`; ticked with none found
 * is `noSafeWay`.
 */
export function loopWayRound<P extends { route: Route }>(plain: P, lap: readonly RouteStep[], killers: { has(room: string): boolean; keys(): Iterable<string> }, ticked: boolean,
  planShut: (shut: ReadonlySet<string>) => P | string): P & { wayRound?: WayRound; noSafeWay?: true } {
  const own = lapRooms({ kind: "loop", steps: lap });
  const crosses = (p: P) => p.route.steps.some((s) => killers.has(s.to) && !own.has(s.to));
  if (!crosses(plain)) return plain;
  const round = planShut(new Set([...killers.keys()].filter((k) => !own.has(k))));
  // An errand's shop or key room can be deadly itself: that way doesn't miss them, so it isn't offered.
  if (typeof round === "string" || crosses(round)) return ticked ? { ...plain, noSafeWay: true } : plain;
  const walksOwn = lap.some((s) => killers.has(s.to)) ? { lap: true as const } : {};
  return ticked ? { ...round, wayRound: { on: true, ...walksOwn } } : { ...plain, wayRound: { on: false, ...walksOwn } };
}

/** A picked entry, planned from the player's room, for the confirmation screen. */
export type TravelPlan =
  | {
      kind: "destination"; entry: Destination; route: Route; specials: Partial<Record<MoveKind, number>>;
      /** A key item the way needs, bought on the way first (`keyBuyPlan`, key-item-auto-buy): `route` runs through the shop. */
      buy?: PlanBuy;
      /** Doors' keys fetched on the way, in order (travel-key-detour): `route` runs by each floor, lair or guard. */
      fetch?: PlanFetch[];
      /** The route takes a one-way drop: the confirmation asks first (`OneWayPlan`). */
      oneWay?: OneWayPlan;
      /** The only way takes a jump that can miss: the confirmation asks first, with the odds (`Jump`, owner s637). */
      jump?: Jump;
      /** The only way types a phrase that casts a lasting state on you: the confirmation asks first (`CastExit`, owner s768). */
      cast?: CastExit;
      /** A shorter way, or the only one, needs a light: the confirmation asks first (`DarkPlan`). */
      dark?: DarkPlan;
      /** Rooms on the way where a monster can kill the character in one round, or knock it out (`planLethal`): the confirmation warns, Travel goes through. */
      lethal?: DeadlyRooms;
      /**
       * A way that misses every deadly room exists (nav-route-lethal-way-round, ADR-0021 opt-in way round, owner s778):
       * the confirmation offers the box; `on` = ticked, and `route` is that way.
       */
      wayRound?: WayRound;
      /** Go Around Deadly Rooms is ticked and no way misses them all (the goal's own room counts): `start` needs the player's yes. */
      noSafeWay?: true;
    }
  | {
      kind: "loop"; entry: LoopEntry; route: Route; specials: Partial<Record<MoveKind, number>>;
      /** As a destination's: the way to the loop takes a one-way drop. */
      oneWay?: OneWayPlan;
      /** As a destination's: the way to the loop takes a jump that can miss. */
      jump?: Jump;
      /** As a destination's: the way to the loop types a phrase that casts on you (the Black Fortress amulet's altar exit). */
      cast?: CastExit;
      /** As a destination's, with the lap's own dark searches counted: a light bought before the loop. */
      dark?: DarkPlan;
      /** As a destination's, the lap's rooms counted too. */
      lethal?: DeadlyRooms;
      /** A loop with a boss: what Skip the Boss does about each, ticked (`nav/skipBoss.ts` bossLap). */
      boss?: BossSkip;
      /** Skip the Boss ticked: the boss rooms `entry`'s lap leaves out. */
      skipRooms?: string[];
      /** As a destination's, for the walk to the loop (loop-go-around-deadly-rooms); `lap`: the lap walks deadly rooms of its own. */
      wayRound?: WayRound;
      /** As a destination's, for the walk to the loop; the lap's own deadly rooms don't count. */
      noSafeWay?: true;
      /** Why exits on the lap won't let this character through (`lapGates`); the runner goes round them. */
      lapBlocks: string[];
      /**
       * The loop's way in can't be met by this character (the gated lap's plan failed with this reason), so `entry` is the
       * loop's open side (`openSideOf`, owner s761 "Fall back to open loop").
       */
      openSide?: string;
      /** A key item the way to the loop needs, bought on the way first (as a destination's `buy`). */
      buy?: PlanBuy;
      /** Doors' keys fetched on the way, in order (travel-key-detour): `route` runs by each floor, lair or guard. */
      fetch?: PlanFetch[];
      /**
       * A key item a lap needs with no way round, bought before each lap that lacks it (`lapKeyBuy`,
       * key-item-auto-buy-loops): judged without the lap's own key items, since a one-use one is spent on the lap before.
       */
      lapBuy?: { item: string; copper: number };
      /**
       * A key the lap needs with no way round and no shop (`lapKeyFetch`, nav-gated-loop-lap-second-key): fetched when the lap
       * can't be walked, in order, as a destination's `fetch` (Huge Cave Whole Area: the werewolf's large iron key).
       */
      lapFetch?: PlanFetch[];
      /** Gear a lap's moving room wants that no shop in the lap's reach sells, bought before the way (`lapGearAhead`, nav-lap-gear-before-one-way). */
      lapGear?: { item: string; copper: number };
    };

export async function loadCatalog(): Promise<NavCatalog> {
  // Built by the game server from the operator's BYO data (gameData.ts); absent without it.
  return loadGameData<NavCatalog>("/data/nav.json", { destinations: [], loops: [] });
}

/** The account's item list with the catalogue's weights (heaviest of a shared name). */
export function lootList(names: readonly string[], catalog: NavCatalog | null, limits: Record<string, number> = {}, trade: Record<string, LootTrade> = {}): LootList {
  const weights = new Map<string, number>();
  for (const it of catalog?.items ?? []) {
    const n = it.name.toLowerCase();
    weights.set(n, Math.max(weights.get(n) ?? 0, it.weight));
  }
  const mark = (k: keyof LootTrade) => new Map(Object.entries(trade).flatMap(([n, t]) => (t[k] === undefined ? [] : [[n, t[k]!] as [string, number]])));
  return { wanted: new Set(names), weights, limits: new Map(Object.entries(limits)), sellOver: mark("sellOver"), restockTo: mark("restockTo"), restockAt: mark("restockAt") };
}

/** Items and keys held as of the last `i`, by lower-case name. */
export function carriedCounts(state: GameState): Map<string, number> {
  const out = new Map<string, number>();
  for (const it of [...state.inventory, ...state.keys]) {
    const n = it.name.toLowerCase();
    out.set(n, (out.get(n) ?? 0) + it.quantity);
  }
  return out;
}
