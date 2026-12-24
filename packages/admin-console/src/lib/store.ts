// SYS-platform-beta/console-live-view in React: one store for what every page and the top bar share. One stream
// (GET /api/live) pushes `status`, `container`, `update`, `restore` and `queue` when they change; while it is down, timers
// poll the same sources (status 10 s, container 30 s, version 10 min), as the old console did.
import { useSyncExternalStore } from "react";
import { api, cli, cliReply, errText, isCliRaw, pj } from "./api";
import { arrOf, isBool, isNum, isQueued, isStr, lit, opt, shape, type Guard } from "./reply";
import { isContainerView, isStatusView, type ContainerView, type OnlinePlayer, type StatusView } from "./types";
import { setZone, zoneNow } from "./zone";

export interface Shared {
  /** The last `status` (null until the first answer); `statusError` when the game server did not answer. */
  status: StatusView | null;
  statusError?: string;
  /** When `status` arrived (ms), for counting a restart down between polls. */
  statusAt: number;
  container: ContainerView | null;
  containerError?: string;
  /** The live stream's raw `update` / `restore` / `queue` values; pages read them through their own types. */
  update: unknown;
  restore: unknown;
  queue: unknown;
  /** Why the first read of `queue` failed (cleared by a later list); the Sysop actions card shows it instead of grey bars. */
  queueError?: string;
  /** The console build this page was loaded from, and true once the server has a newer one. */
  version: string | null;
  newVersion: boolean;
  live: boolean;
  /** Nav badges: pages that load the counts hand them here (open tester issues, bug reports and requests not dealt
   *  with, unreviewed avatar gear). */
  badges: Partial<Record<BadgeKey, number>>;
  /** SYS-platform-beta/console-time-zone: the zone every time shows in (lib/zone.ts), and what the server said about it. */
  zone: string;
  zoneInfo: ZoneInfo | null;
  /** SYS-platform-beta/console-instant-reads: the console's channel to the engine (null until the stream says), the write
   *  rows it accepted and has not finished, and a count that moves on every finished row (pages re-read on it). */
  engine: EngineChannel | null;
  pending: PendingRow[];
  doneSeq: number;
}
export type EngineChannel = "up" | "stopping" | "down" | "replaced" | "refused" | "off";
export interface PendingRow { row: number; words: string }
/** GET /api/time-zone and the stream's `zone`: the zone in use, the one saved ("" = none), and the server's own. */
export interface ZoneInfo { zone: string; saved: string; server: string; unknown?: boolean }
/** Engine adminConsole.ts ZoneView (types.contract.test.ts). */
export const isZoneInfo: Guard<ZoneInfo> = shape({ zone: isStr, saved: isStr, server: isStr, unknown: opt(isBool) });
const isPendingRow: Guard<PendingRow> = shape({ row: isNum, words: isStr });
const isEngineFrame = shape({ channel: opt(lit("up", "stopping", "down", "replaced", "refused", "off")) });
export type BadgeKey = "issues" | "bugs" | "requests" | "gear";

let state: Shared = { status: null, statusAt: 0, container: null, update: undefined, restore: undefined, queue: undefined, version: null, newVersion: false, live: false, badges: {},
  zone: setZone(cachedZone()), zoneInfo: null, engine: null, pending: [], doneSeq: 0 };
const subs = new Set<() => void>();
const set = (patch: Partial<Shared>) => {
  state = { ...state, ...patch };
  for (const f of subs) f();
};
export const getShared = () => state;
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => subs.delete(f);
};

/** The zone the last visit used, so the first paint is already in it (a per-browser convenience; the server decides). */
function cachedZone(): string | undefined {
  try { return localStorage.getItem("console.zone") ?? undefined; } catch { return undefined; }
}
/** The server's answer about the zone: every time on the page follows it at once (App keys the page on `zone`). */
export function applyZone(z: unknown): void {
  zoneSeq++; // any in-flight refreshZone() read started before this answer, so it must not land over it
  if (!isZoneInfo(z)) return;
  // `unknown`: the game's settings could not be read (the game server is down): the zone this browser last used stands.
  const zone = setZone(z.unknown ? cachedZone() : z.saved, z.server, z.zone);
  try { localStorage.setItem("console.zone", zone); } catch { /* private window: the next visit asks again */ }
  set({ zoneInfo: z, zone: zoneNow() });
}
/** The console's zone; a component that keeps time words in its own state reads it to write them again on a change. */
export const useZone = (): string => useShared((s) => s.zone);
let zoneSeq = 0;
export async function refreshZone(): Promise<void> {
  const mine = ++zoneSeq;
  try {
    const z = await api(isZoneInfo, "/api/time-zone");
    // A save or a stream frame (applyZone) or a newer refresh happened while this read was out: its answer is older. Under
    // load the old read could land last and put the card back on the zone it just left (console-timezone-e2e-flake).
    if (mine === zoneSeq) applyZone(z);
  } catch {
    /* the page keeps the zone it has; the stream or the next load tries again */
  }
}

/** The shared state, or one slice of it (a page re-renders only when its slice changes). */
export function useShared(): Shared;
export function useShared<T>(pick: (s: Shared) => T): T;
export function useShared<T>(pick?: (s: Shared) => T): T | Shared {
  const get = () => (pick ? pick(state) : state);
  return useSyncExternalStore(subscribe, get, get);
}

/** SYS-platform-beta/console-instant-reads: a number that moves when an admin row finishes or the engine's channel comes
 *  back. A page puts it in its useLoad deps to re-read what a write may have changed. */
export const useDoneSeq = (): number => useShared((s) => s.doneSeq);

/** The online players by account name (lower case). */
export const onlineByAccount = (s: StatusView | null): Map<string, OnlinePlayer> =>
  new Map((s?.players ?? []).filter((p) => p.account).map((p) => [p.account!.toLowerCase(), p]));

function applyStatus(r: unknown) {
  if (!isQueued(r) || r.result === null) return set({ statusError: "Game server not answering" });
  const s = pj(r.result);
  if (!isStatusView(s)) return set({ statusError: "Online count unknown" });
  set({ status: s, statusAt: Date.now(), statusError: undefined });
}

export async function refreshStatus(): Promise<void> {
  try {
    applyStatus(await cli("status"));
  } catch (e) {
    set({ statusError: errText(e) });
  }
}

/** Engine restarts: listeners re-read what is now in use (Settings' pending changes). */
const restartListeners = new Set<() => void>();
export const onEngineRestart = (f: () => void) => {
  restartListeners.add(f);
  return () => restartListeners.delete(f);
};
let engineStartedAt: string | undefined;
function applyContainer(c: unknown) {
  if (!isContainerView(c)) return set({ containerError: "The console could not read the game server's state. Reload the page." });
  if (c.error) return set({ containerError: c.error });
  if (c.startedAt && engineStartedAt && c.startedAt !== engineStartedAt) for (const f of restartListeners) f();
  if (c.startedAt) engineStartedAt = c.startedAt;
  set({ container: c, containerError: undefined });
}
export async function refreshContainer(): Promise<void> {
  try {
    applyContainer(await api(isContainerView, "/api/container"));
  } catch (e) {
    set({ containerError: errText(e) });
  }
}

function seeVersion(version: string | undefined) {
  if (!version) return;
  if (state.version === null) set({ version });
  else if (version !== state.version && !state.newVersion) set({ newVersion: true });
}
async function checkVersion() {
  try {
    const r = await fetch("/api/console-version", { cache: "no-store" });
    if (r.ok) seeVersion(((await r.json()) as { version?: string }).version);
  } catch {
    /* offline or restarting: the next check tries again */
  }
}

/** Pages that need `queue` before the stream sends it load it themselves and hand it here. */
export const setQueue = (queue: unknown) => set({ queue });

let source: EventSource | null = null;
function openLive() {
  if (typeof EventSource === "undefined") return;
  source = new EventSource("/api/live");
  const topic = (name: string, apply: (v: unknown) => void) =>
    source!.addEventListener(name, (ev) => {
      try {
        apply(JSON.parse((ev as MessageEvent<string>).data) as unknown);
      } catch {
        /* a malformed frame: the next one repaints */
      }
    });
  topic("hello", (v) => {
    set({ live: true });
    seeVersion(shape({ version: opt(isStr) })(v) ? v.version : undefined);
  });
  topic("status", (r) => {
    try {
      if (!isCliRaw(r)) return; // a frame in another shape: the next one (or the poll) repaints
      applyStatus(cliReply(r, ["status"]));
    } catch (e) {
      set({ statusError: errText(e) });
    }
  });
  topic("container", (c) => applyContainer(c));
  topic("zone", (z) => applyZone(z));
  topic("engine", (v) => {
    if (!isEngineFrame(v)) return;
    const engine = v.channel ?? null;
    // Back from a restart: pages re-read (doneSeq) what may have changed while the channel was away.
    const back = engine === "up" && (state.engine === "stopping" || state.engine === "down");
    set(back ? { engine, doneSeq: state.doneSeq + 1 } : { engine });
  });
  topic("pending", (v) => set({ pending: arrOf(isPendingRow)(v) ? v : [] }));
  topic("done", () => set({ doneSeq: state.doneSeq + 1 }));
  topic("update", (v) => set({ update: v }));
  topic("restore", (v) => set({ restore: v }));
  topic("queue", (r) => {
    try {
      if (isCliRaw(r)) set({ queue: cliReply(r, ["queue", "list"]), queueError: undefined });
    } catch {
      /* the queue card shows the last list */
    }
  });
  source.addEventListener("error", () => {
    set({ live: false });
    // A refused connection retries by itself; a bad reply (a proxy's 502 while the console restarts) or a 401 closes the
    // stream for good, so open a new one later. The timers cover the gap.
    const s = source!;
    if (s.readyState === EventSource.CLOSED) setTimeout(() => { if (!state.live && s.readyState === EventSource.CLOSED) openLive(); }, 15000);
  });
}

let started = false;
/** Start the stream and the fallback timers once (main.tsx). */
export function startShared(): void {
  if (started) return;
  started = true;
  void refreshContainer();
  void refreshStatus();
  void checkVersion();
  void refreshZone();
  openLive();
  setInterval(() => { if (!state.live) void refreshContainer(); }, 30_000);
  setInterval(() => { if (!state.live) void refreshStatus(); }, 10_000);
  setInterval(() => { if (!state.live) void checkVersion(); }, 10 * 60_000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && !state.live) {
      void refreshStatus();
      void checkVersion();
    }
  });
}

/** Recent sysop actions: load the list now (an action just ran; the stream also pushes it while it is up). */
export async function refreshQueue(): Promise<void> {
  try {
    set({ queue: await cli("queue", "list", "100", "--json"), queueError: undefined });
  } catch (e) {
    // the card keeps the last list; with none yet it says why (SYS-platform-beta/console-skeleton-failed-first-read)
    if (state.queue === undefined) set({ queueError: errText(e) });
  }
}

export const setBadge = (k: BadgeKey, n: number | undefined) => {
  if (state.badges[k] !== n) set({ badges: { ...state.badges, [k]: n } });
};
