import { logError } from "@lazarus/protocol/log";

export interface Subsystem {
  name: string;
  cadence: number;
  update(tick: number): void;
  /**
   * The DLL module-timer cycle this subsystem is part of (`GameLoop.registerCycle`). A member runs inside its cycle's kick, in
   * registration order, on each fire of the cycle (every Nth fire for a cadence of N periods); a member whose cadence is shorter than the cycle's period also runs on
   * the other ticks its cadence divides, after the kicks. Unknown or absent = a plain subsystem (after the kicks, by cadence).
   */
  cycle?: string;
}

/**
 * The DLL's module timer queue: `my_rtkick` and `perform_kicks`, run by `background_fast` once per
 * fast tick after `kicktick++`. A node is due at `delay + kicktick`; it is linked in after the last node due strictly
 * earlier, so AHEAD of nodes due the same tick, except when the head itself is due then (it goes right after the head). Due nodes are
 * popped from the front (at most 1000 a tick); the running node stays at the head, so a cycle re-arming itself links in behind it.
 * Net effect for the background cycles, which re-arm at the end of their bodies: of the cycles due in one second the most recently
 * armed runs first (medium, then create / energy alternating every 5 s, then slow). Driven 2026-10-24 (`_BACKGROUND_FAST` x 130 with
 * the status call marked, SYS-spells/medium-same-second-order).
 */
export class KickQueue {
  private q: { when: number; name: string }[] = [];

  arm(name: string, delay: number, now: number): void {
    // `when` is an unsigned long and the delay is sign-extended into it (driven: a delay of -32536 reads back 0xFFFF80E9)
    const node = { when: (now + delay) >>> 0, name };
    if (this.q.length === 0 || this.q[0].when > node.when) {
      this.q.unshift(node);
      return;
    }
    let prev = 0;
    for (let cur = 0; cur < this.q.length && this.q[cur].when < node.when; cur++) prev = cur;
    this.q.splice(prev + 1, 0, node);
  }

  /** Runs every node due at `now`, front first; `run` may re-arm. */
  perform(now: number, run: (name: string) => void): void {
    for (let cnt = 0; this.q.length > 0 && this.q[0].when <= now && cnt < 1000; cnt++) {
      const node = this.q[0];
      run(node.name);
      this.q.splice(0, this.q.indexOf(node) + 1); // `kickqueue = node->next`
    }
  }

  pending(): readonly { when: number; name: string }[] {
    return this.q;
  }

  /** Drops every pending node of one routine (ADR-0026: the stay-online cleanup re-arms the exit relocks from scratch). */
  cancel(name: string): void {
    this.q = this.q.filter((n) => n.name !== name);
  }
}

export class GameLoop {
  private tick = 0;
  private readonly fires = new Map<string, number>();
  private subsystems: Subsystem[] = [];
  private kicks = new KickQueue();
  private cycles = new Map<string, number>();
  /** One-shot routines armed with `armKick` (the DLL's `my_rtkick` callers that are not background cycles), by node name. */
  private routines = new Map<string, () => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly intervalMs: number;
  /** The wall-clock deadline of the next tick (`now()` units). */
  private nextAt = 0;
  /** Failures per subsystem, so a subsystem that throws every tick logs 1, 2, 4, 8, … times, not every tick. */
  private failures = new Map<string, number>();
  /** SYS-platform-beta/metrics-collect: each timed tick's run time and how late its timer fired (ms); not on a direct `step()`. */
  onStep?: (stepMs: number, lateMs: number) => void;
  /** SYS-platform-beta/perf-bench: each subsystem or kick routine run's time (ms), by name; host metric, no game effect. */
  onSubsystem?: (name: string, ms: number) => void;
  /**
   * The tick boundary: runs after every step, the subsystems and kicks done (SYS-platform-beta/save-writer-background: the
   * player DB hands the tick's queued saves to its writer here). A throw is logged; the next tick still runs.
   */
  afterStep?: () => void;
  /** `now()` at the last step; -Infinity before the first (SYS-platform-beta/observability health). */
  private lastStepAt = Number.NEGATIVE_INFINITY;

  /**
   * `now` is the host's monotonic clock (platform scheduling, not game logic). Each tick is scheduled against an
   * absolute deadline, so a late callback does not push every later tick back: `setInterval` re-arms from the late run
   * and lost ~7 s an hour in the 2026-10-18 soak (SYS-platform-beta/soak-test). A whole tick or more behind, the missed
   * ticks are dropped, never replayed (vanilla; see `schedule`).
   */
  constructor(intervalMs: number = 1000, private readonly now: () => number = () => performance.now()) {
    this.intervalMs = intervalMs;
  }

  register(sub: Subsystem): void {
    this.subsystems.push(sub);
  }

  /**
   * Arms a DLL background cycle on the kick queue at the current tick (call in the DLL's boot order
   * create, other, slow, medium, energy, inactivity). Its members (subsystems with `cycle: name`) run when it fires; it re-arms
   * itself after them, every `period` ticks.
   */
  registerCycle(name: string, period: number): void {
    this.cycles.set(name, period);
    this.kicks.arm(name, period, this.tick);
  }

  /**
   * Names a one-shot timer routine for `armKick` (the exit relock, `_BACKGROUND_UPDATE_EXITS`: `add_exit_to_list` arms one kick per
   * call). The routine runs when its node reaches the front of the queue, in the DLL's order against the cycles
   * unlike a cycle it is not re-armed (the routine arms its own follow-ups).
   */
  registerKick(name: string, routine: () => void): void {
    this.routines.set(name, routine);
  }

  /** `my_rtkick(delay, routine)` at the current tick: a node due `delay` ticks from now. */
  /** Drops a `registerKick` routine's pending kicks (the nightly restart's fresh timer queue, ADR-0026). */
  cancelKicks(name: string): void {
    this.kicks.cancel(name);
  }

  armKick(name: string, delay: number): void {
    this.kicks.arm(name, delay, this.tick);
  }

  start(): void {
    if (this.timer) return;
    this.nextAt = this.now() + this.intervalMs;
    this.schedule();
  }

  private schedule(): void {
    this.timer = setTimeout(() => {
      const startedAt = this.now(), lateMs = startedAt - this.nextAt;
      this.nextAt += this.intervalMs;
      this.step();
      const doneAt = this.now();
      // SYS-platform-beta/tick-overload-catchup (owner 2026-11-16): a full tick or more behind, the missed ticks are dropped and
      // the clock restarts from now, as vanilla's fast cycle re-arms rtkick(secfast) only after its work (
      // background_fast); replaying them back to back would land several combat rounds with no chance to act between them.
      if (this.nextAt <= doneAt) this.nextAt = doneAt + this.intervalMs;
      this.onStep?.(doneAt - startedAt, lateMs);
      if (this.timer) this.schedule();
    }, Math.max(0, this.nextAt - this.now()));
  }

  stop(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  step(): void {
    this.tick++;
    this.lastStepAt = this.now();
    const ran = new Set<Subsystem>();
    this.kicks.perform(this.tick, (name) => {
      const routine = this.routines.get(name);
      if (routine) {
        this.runRoutine(name, routine);
        return;
      }
      // A member runs on every fire of its cycle, or every Nth fire when its cadence is N periods (restock: 21 slow cycles), counted
      // in fires, not by the absolute tick: `perform_kicks` runs the node whenever it comes due. A fire that came
      // a tick late (a throw out of an earlier node) used to leave `tick % cadence` never true again, and the energy members (the
      // refill) never ran: an L65 walk's fight with the Demon Lord 1015 had no round for 4 million ticks (SYS-slice-i-ship/
      // demon-lord-fight-stall). The node re-arms even when a member throws.
      const period = this.cycles.get(name)!;
      const fire = (this.fires.get(name) ?? 0) + 1;
      this.fires.set(name, fire);
      try {
        for (const sub of this.subsystems) {
          if (sub.cycle !== name) continue;
          if (sub.cadence % period === 0 ? fire % (sub.cadence / period) !== 0 : this.tick % sub.cadence !== 0) continue;
          ran.add(sub);
          this.run(sub);
        }
      } finally {
        this.kicks.arm(name, period, this.tick);
      }
    });
    for (const sub of this.subsystems) {
      if (ran.has(sub) || this.tick % sub.cadence !== 0) continue;
      if (sub.cycle !== undefined && this.cycles.has(sub.cycle) && sub.cadence >= this.cycles.get(sub.cycle)!) continue;
      this.run(sub);
    }
    if (this.afterStep) this.runRoutine("after_step", this.afterStep);
  }

  private runRoutine(name: string, routine: () => void): void {
    const timed = this.onSubsystem, startedAt = timed ? this.now() : 0;
    try {
      routine();
    } catch (err) {
      const n = (this.failures.get(name) ?? 0) + 1;
      this.failures.set(name, n);
      try { if ((n & (n - 1)) === 0) logError("subsystem_failed", err, { subsystem: name, tick: this.tick, failures: n }); } catch { /* as run */ }
    }
    timed?.(name, this.now() - startedAt);
  }

  private run(sub: Subsystem): void {
    // SYS-platform-beta/error-isolation: one subsystem's exception is logged and the rest of the tick still runs.
    const timed = this.onSubsystem, startedAt = timed ? this.now() : 0;
    try {
      sub.update(this.tick);
    } catch (err) {
      const n = (this.failures.get(sub.name) ?? 0) + 1;
      this.failures.set(sub.name, n);
      // A log that throws (formatting a stack-overflow's stack) must not break the tick either.
      try { if ((n & (n - 1)) === 0) logError("subsystem_failed", err, { subsystem: sub.name, tick: this.tick, failures: n }); } catch { /* the failure count stands */ }
    }
    timed?.(sub.name, this.now() - startedAt);
  }

  /** The timer queue's pending nodes, front first (`name` is a cycle or a `registerKick` routine). For tests that read the queue. */
  /** The registered subsystems by name and cycle, in run order (editor-sandbox-play S1: the pinned boot order; read-only). */
  subsystemLayout(): { name: string; cycle?: string; cadence: number }[] {
    return this.subsystems.map((s) => ({ name: s.name, ...(s.cycle ? { cycle: s.cycle } : {}), cadence: s.cadence }));
  }

  pendingKicks(): readonly { when: number; name: string }[] {
    return this.kicks.pending();
  }

  currentTick(): number {
    return this.tick;
  }

  /** Milliseconds since the last step (Infinity before the first): the health endpoint's staleness signal. */
  msSinceStep(): number {
    return this.now() - this.lastStepAt;
  }

  isRunning(): boolean {
    return this.timer !== null;
  }
}
