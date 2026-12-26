// The shapes the console server and the admin CLI send (mirrors packages/engine/src/platform/adminConsole.ts
// ContainerStatus / WatchdogSummary and the `status` verb, kept local so this page never type-checks engine code).
// Each shape has its guard (lib/reply.ts); types.contract.test.ts holds these to the engine's own types.
import { arrOf, isBool, isNum, isStr, lit, nul, opt, optNul, shape, type Guard } from "./reply";

export interface WatchdogSummary {
  lastPassAt?: string;
  lastAlert?: { title: string; at: string; url?: string; error?: string };
  unsent: number;
  unsentError?: string;
  open: number;
}
export const isWatchdogSummary: Guard<WatchdogSummary> = shape({
  lastPassAt: opt(isStr), lastAlert: opt(shape({ title: isStr, at: isStr, url: opt(isStr), error: opt(isStr) })),
  unsent: isNum, unsentError: opt(isStr), open: isNum,
});

/** One container's state (mirror of the engine's ServiceState). */
export interface ServiceView {
  running: boolean;
  health: string;
  startedAt?: string;
  image?: string;
  restartCount: number;
}
export const isServiceView: Guard<ServiceView> = shape({ running: isBool, health: isStr, startedAt: opt(isStr), image: opt(isStr), restartCount: isNum });

export interface ContainerView {
  target?: string;
  /** The edge (players' connections), C4; absent on an install from before it. */
  edge?: ServiceView;
  available: boolean;
  exists?: boolean;
  running?: boolean;
  health?: string;
  startedAt?: string;
  image?: string;
  restartCount?: number;
  maintenance?: boolean;
  maintenanceSince?: string;
  maintenanceReason?: "stop" | "start" | "other";
  pendingStopAt?: string;
  pendingStopApply?: boolean;
  watchdog?: WatchdogSummary;
  detail?: string;
  error?: string;
}
/** GET /api/container and the live stream's `container`. */
export const isContainerView: Guard<ContainerView> = shape({
  target: opt(isStr), edge: opt(isServiceView), available: isBool, exists: opt(isBool), running: opt(isBool), health: opt(isStr),
  startedAt: opt(isStr), image: opt(isStr), restartCount: opt(isNum), maintenance: opt(isBool), maintenanceSince: opt(isStr),
  maintenanceReason: opt(lit("stop", "start", "other")), pendingStopAt: opt(isStr), pendingStopApply: opt(isBool),
  watchdog: opt(isWatchdogSummary), detail: opt(isStr), error: opt(isStr),
});

/** engine net/server/admin.ts the `status` verb's `players` (account is null when the session has no account id). */
export interface OnlinePlayer {
  name: string;
  account?: string | null;
  level: number;
  [k: string]: unknown;
}
export const isOnlinePlayer: Guard<OnlinePlayer> = shape({ name: isStr, account: optNul(isStr), level: isNum });

export interface Rates {
  expMultiplier: number;
  cashMultiplier: number;
  /** SYS-platform-beta/everyday-rates: drops, spawns, regen (the everyday rate times any event; an older engine sends none). */
  dropMultiplier?: number;
  spawnMultiplier?: number;
  regenMultiplier?: number;
  bannerLabel?: string;
  notice?: string;
  [k: string]: unknown;
}
export const isRates: Guard<Rates> = shape({
  expMultiplier: isNum, cashMultiplier: isNum, dropMultiplier: opt(isNum), spawnMultiplier: opt(isNum), regenMultiplier: opt(isNum),
  bannerLabel: opt(isStr), notice: opt(isStr),
});

/** SYS-platform-beta/map-data-ready-gate: engine platform/readyGate.ts ReadyGateView (the `status` verb's `host.mapData`). */
export interface MapDataView {
  state: "waiting" | "open";
  /** `stalled`: no build progress for 5 minutes; `timeout`: the 30-minute backstop (update-progress-not-clock). */
  reason: "ready" | "build-failed" | "stalled" | "timeout" | null;
  dataReady: boolean;
  dataError: string | null;
  /** The build's last progress, `done` of `total`; null before it reports or on a saved build; absent from an older engine. */
  progress?: { step: "layout" | "catalogue"; done: number; total: number; at: number } | null;
  since: number;
  openedAt: number | null;
}
export const isMapDataView: Guard<MapDataView> = shape({
  state: lit("waiting", "open"), reason: lit("ready", "build-failed", "stalled", "timeout", null), dataReady: isBool, dataError: nul(isStr),
  progress: opt(nul(shape({ step: lit("layout", "catalogue"), done: isNum, total: isNum, at: isNum }))), since: isNum, openedAt: nul(isNum),
});

/** SYS-platform-beta/map-build-heap-scales-with-world: engine platform/mapBuildHeap.ts (the `status` verb's `host.mapBuild`). */
export interface MapBuildView {
  rooms: number;
  /** The most rooms the game server's memory gives the map build its full room for. */
  roomsMax: number;
  tight: boolean;
}
export const isMapBuildView: Guard<MapBuildView> = shape({ rooms: isNum, roomsMax: isNum, tight: isBool });

/** The `status` verb's result. */
export interface StatusView {
  players: OnlinePlayer[];
  restartIn: number | null;
  restartStop?: boolean;
  /** The pending restart resets the world (SYS-platform-beta/reset-world). */
  restartReset?: boolean;
  rates?: Rates;
  [k: string]: unknown;
}
/** The `status` verb's result (the queued reply's `result` JSON). */
export const isStatusView: Guard<StatusView> = shape({ players: arrOf(isOnlinePlayer), restartIn: nul(isNum), restartStop: opt(isBool), restartReset: opt(isBool), rates: opt(isRates) });
