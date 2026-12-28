/**
 * SYS-platform-beta/map-data-ready-gate (owner s594): the engine opens to players (sends the edge its `hello`, or takes
 * WebSocket sign-ins with no edge) only once the world is loaded AND the web page's map data is built, so a player who comes
 * in at a restart waits on the restart screen instead of on a page with no map (the edge holds them while the build moves:
 * the gated link's `starting` beats, below). The gate reads those two explicit signals, never CPU load.
 *
 * Fail open (SYS-platform-beta/update-progress-not-clock, s608): a failed build opens at once; a build that reports no
 * progress for `stallMs` (5 min; a slow host only takes longer, a stuck one stops moving), or still no data past
 * `backstopMs` (30 min), opens anyway (the caller logs it loudly and the admin console shows it; ClientGameData keeps retrying the build).
 * Once open it stays open for the process: the nightly restart (in-process, the data kept) is never gated again.
 * SYS-platform-beta/edge-hold-build-progress: while shut, the engine's link answers the edge with `starting` and a beat on each
 * progress report (GameServer.startingBeat); the edge holds its players while beats come at most LINK_STARTING_HOLD_MS (6 min,
 * past READY_GATE_STALL_MS) apart, so this gate's fail-open, not the edge, decides when they get in.
 *
 * Host plumbing, no game effect (ADR-0021). The clock and the timer are injectable (tests).
 */

/** With the world loaded and the map data still building, no progress for this long opens the game anyway. */
// cap: engineering ready-gate stall wait
export const READY_GATE_STALL_MS = 5 * 60_000;
/** However the build is going, the game opens past this (the updater's backstop, deploy START_BACKSTOP_MS, is the same). */
// cap: engineering ready-gate backstop, same as deploy START_BACKSTOP_MS
export const READY_GATE_BACKSTOP_MS = 30 * 60_000;

/** `stalled`: no build progress for `stallMs`; `timeout`: past `backstopMs`. */
export type ReadyGateReason = "ready" | "build-failed" | "stalled" | "timeout";

/** A build's last progress report (ClientGameData `onProgress`): `done` of `total` over the whole build, `at` epoch ms. */
export interface ReadyGateProgress {
  step: "layout" | "catalogue";
  done: number;
  total: number;
  at: number;
}

/** The gate as the admin console reads it (the `status` verb's `host.mapData`). Times are epoch ms. */
export interface ReadyGateView {
  /** `waiting`: not open yet (players wait on the restart screen); `open`: players can sign in. */
  state: "waiting" | "open";
  /** Why it opened: the data was built (`ready`), or it opened without it (`build-failed`, `stalled`, `timeout`). */
  reason: ReadyGateReason | null;
  /** The map data is built now (false after a fail-open until a retry succeeds). */
  dataReady: boolean;
  /** The last build error, cleared when a build succeeds. */
  dataError: string | null;
  /** The running build's last progress; null before it reports, and for a cache hit (no build). */
  progress: ReadyGateProgress | null;
  since: number;
  openedAt: number | null;
}

export interface ReadyGateOptions {
  clock: { now(): number };
  stallMs?: number;
  backstopMs?: number;
  /** Runs `fn` after `ms`; returns a cancel. Default: an unref'd setTimeout. */
  schedule?: (fn: () => void, ms: number) => () => void;
  /** Called once, when the gate opens (the caller logs it: info for `ready`, an error for a fail-open). */
  onOpen?: (view: ReadyGateView) => void;
  /** Called when the map data is built after a fail-open (the caller logs that the trouble is over). */
  onLateReady?: (view: ReadyGateView) => void;
}

const defaultSchedule = (fn: () => void, ms: number): (() => void) => {
  const t = setTimeout(fn, ms);
  t.unref();
  return () => clearTimeout(t);
};

export class ReadyGate {
  private world = false;
  private dataReady = false;
  private dataError: string | null = null;
  private expired: "stalled" | "timeout" | null = null;
  private reason: ReadyGateReason | null = null;
  private openedAt: number | null = null;
  private progressAt: ReadyGateProgress | null = null;
  private readonly since: number;
  private readonly waiters: (() => void)[] = [];
  private readonly schedule: (fn: () => void, ms: number) => () => void;
  private readonly cancelBackstop: () => void;
  private cancelStall: () => void;

  constructor(private readonly o: ReadyGateOptions) {
    this.since = o.clock.now();
    this.schedule = o.schedule ?? defaultSchedule;
    this.cancelBackstop = this.schedule(() => this.expire("timeout"), o.backstopMs ?? READY_GATE_BACKSTOP_MS);
    this.cancelStall = this.armStall();
  }

  get isOpen(): boolean {
    return this.openedAt !== null;
  }

  /** The world is loaded (the first boot's `boot()` returned). */
  worldLoaded(): void {
    this.world = true;
    this.check();
  }

  /** The build moved (ClientGameData `onProgress`): the stall window starts again while the gate waits. */
  progress(p: Omit<ReadyGateProgress, "at">): void {
    this.progressAt = { step: p.step, done: p.done, total: p.total, at: this.o.clock.now() };
    if (this.isOpen || this.expired) return;
    this.cancelStall();
    this.cancelStall = this.armStall();
  }

  /** One build attempt's result (ClientGameData `onBuilt`). A failure opens a closed gate; a success after it is noted. */
  dataBuilt(r: { error: string } | { ok: true }): void {
    if ("error" in r) {
      if (this.dataReady) return; // a good build is final
      this.dataError = r.error;
    } else {
      const late = this.isOpen && !this.dataReady;
      this.dataReady = true;
      this.dataError = null;
      if (late) this.o.onLateReady?.(this.view());
    }
    this.check();
  }

  /** Runs `fn` when the gate opens, or now if it is open. */
  whenOpen(fn: () => void): void {
    if (this.isOpen) fn();
    else this.waiters.push(fn);
  }

  view(): ReadyGateView {
    return {
      state: this.isOpen ? "open" : "waiting", reason: this.reason, dataReady: this.dataReady, dataError: this.dataError,
      progress: this.progressAt, since: this.since, openedAt: this.openedAt,
    };
  }

  private armStall(): () => void {
    return this.schedule(() => this.expire("stalled"), this.o.stallMs ?? READY_GATE_STALL_MS);
  }

  private expire(why: "stalled" | "timeout"): void {
    if (this.isOpen) return;
    this.expired ??= why;
    this.check();
  }

  private check(): void {
    if (this.isOpen || !this.world) return;
    const reason: ReadyGateReason | null = this.dataReady ? "ready" : this.dataError !== null ? "build-failed" : this.expired;
    if (!reason) return;
    this.reason = reason;
    this.openedAt = this.o.clock.now();
    this.cancelStall();
    this.cancelBackstop();
    this.o.onOpen?.(this.view());
    for (const fn of this.waiters.splice(0)) fn();
  }
}
