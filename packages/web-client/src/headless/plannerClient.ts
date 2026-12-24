import type { PlanAnswer, PlanAsk } from "./planner.js";

/**
 * The runner worker's handle on the planner worker (ADR-0029 decision 3, SYS-platform-beta/bots-planner-worker). The
 * planner starts on the first ask, never before; it takes one ask at a time (the rest wait in order); an ask equal to one
 * already waiting or in flight shares its answer; a planner that errors or exits is replaced, and the ask it held goes to
 * the new one first, once (`PLAN_RETRIES`). A second death answers it with the error.
 */
export type ToPlanner = { id: number; ask: PlanAsk };
export type FromPlanner = { id: number; answer: PlanAnswer } | { id: number; error: string };

/** What the client needs of a worker: `node:worker_threads` `Worker` fits; tests pass an in-thread fake. */
export interface PlannerPort {
  postMessage(msg: ToPlanner): void;
  on(event: "message", fn: (msg: FromPlanner) => void): unknown;
  on(event: "error", fn: (err: Error) => void): unknown;
  on(event: "exit", fn: (code: number) => void): unknown;
  terminate(): unknown;
}

// The planner runs under an old-space cap (headless/worker.ts PLANNER_OLD_SPACE_MB). An ask that ran it out once lost its bot
// the run (s790; the cause, map text a plan never reads, is gone since s851). A fresh planner has a fresh heap; an ask that
// kills two planners is broken, not unlucky.
// cap: engineering one retry on a fresh planner
const PLAN_RETRIES = 1;

interface Waiting {
  key: string;
  /** Planners that died holding this ask. */
  deaths?: number;
  ask: PlanAsk;
  settle: { resolve: (a: PlanAnswer) => void; reject: (e: Error) => void }[];
}

export class PlannerClient {
  private port: PlannerPort | null = null;
  private readonly queue: Waiting[] = [];
  private current: (Waiting & { id: number }) | null = null;
  private nextId = 1;
  /** Planners started so far (the first, then one per respawn). */
  starts = 0;

  constructor(private readonly spawn: () => PlannerPort) {}

  plan(ask: PlanAsk): Promise<PlanAnswer> {
    const key = JSON.stringify(ask);
    return new Promise((resolve, reject) => {
      const same = this.current?.key === key ? this.current : this.queue.find((w) => w.key === key);
      if (same) same.settle.push({ resolve, reject });
      else this.queue.push({ key, ask, settle: [{ resolve, reject }] });
      this.pump();
    });
  }

  /** Asks waiting, the one in flight included. */
  get pending(): number {
    return this.queue.length + (this.current ? 1 : 0);
  }

  close(): void {
    const port = this.port;
    this.port = null;
    port?.terminate();
    this.fail(new Error("The planner closed."));
  }

  private pump(): void {
    if (this.current || this.queue.length === 0) return;
    const next = this.queue.shift()!;
    this.current = { ...next, id: this.nextId++ };
    try {
      this.ensure().postMessage({ id: this.current.id, ask: next.ask });
    } catch (err) {
      this.lost(this.port, err instanceof Error ? err : new Error(String(err)));
    }
  }

  private ensure(): PlannerPort {
    if (this.port) return this.port;
    const port = this.spawn();
    this.starts++;
    this.port = port;
    port.on("message", (msg) => {
      if (this.port !== port || !this.current || msg.id !== this.current.id) return;
      const done = this.current;
      this.current = null;
      for (const s of done.settle) "answer" in msg ? s.resolve(msg.answer) : s.reject(new Error(msg.error));
      this.pump();
    });
    port.on("error", (err) => this.lost(port, err));
    port.on("exit", (code) => this.lost(port, new Error(`The planner stopped (exit ${code}).`)));
    return port;
  }

  /** The planner died: the ask it held goes first to a new planner (once), or fails; the next ask starts a new one. */
  private lost(port: PlannerPort | null, err: Error): void {
    if (this.port !== port) return;
    this.port = null;
    port?.terminate();
    const held = this.current;
    this.current = null;
    if (held) {
      const deaths = (held.deaths ?? 0) + 1;
      if (deaths <= PLAN_RETRIES) this.queue.unshift({ key: held.key, ask: held.ask, settle: held.settle, deaths });
      else for (const s of held.settle) s.reject(err);
    }
    this.pump();
  }

  private fail(err: Error): void {
    const all = [...(this.current ? [this.current] : []), ...this.queue.splice(0)];
    this.current = null;
    for (const w of all) for (const s of w.settle) s.reject(err);
  }
}
