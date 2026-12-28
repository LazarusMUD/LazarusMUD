/**
 * Where character saves are written (SYS-platform-beta/save-writer-background, plan edge-and-load §11). Host plumbing under
 * ADR-0015: the same row images reach the DB in the same order as when the tick thread wrote them itself; only the thread
 * that runs the statements changes.
 *
 * - `InlineSaveWriter` writes on the calling thread, at once: `:memory:` DBs, tests, the harness, the admin CLI's and the
 *   backup restore's own connections, and `SAVE_WRITER=inline` on a host (the rollback switch). This is the old save path.
 * - `WorkerSaveWriter` hands each batch to a `worker_threads` worker with its own connection to the file. The tick thread
 *   queues snapshots and submits them once per tick boundary; `flush()` is the read barrier.
 */
import { Worker } from "node:worker_threads";
import type Database from "better-sqlite3";
import { log, logError } from "@lazarus/protocol/log";
import { FROM_SOURCE } from "../platform/workerBundles.js";
import { trackWorker } from "../platform/threadStats.js";
import {
  ACK_CLOSED, ACK_EXITED, ACK_SEQ, ACK_SLOTS, prepareSaveStatements, writeBatch, writeSnapshot, type PlayerSnapshot, type SaveBatch, type SaveFailure, type SaveStatements,
} from "./saveWrite.js";
import type { FromSaveWorker, SaveCrash, SaveWorkerData, ToSaveWorker } from "./saveWriterWorker.js";

export type SaveWriterKind = "inline" | "worker";

/** `SAVE_WRITER=inline` forces the inline writer on a host (the rollback switch); anything else leaves the worker. */
export function saveWriterKind(env: Record<string, string | undefined>): SaveWriterKind {
  return env.SAVE_WRITER?.trim().toLowerCase() === "inline" ? "inline" : "worker";
}

/** A batch's report once written: the rows that failed, and the write's time in ms. */
export type SaveDone = (seq: number, failed: SaveFailure[], ms: number) => void;

export interface SaveWriter {
  readonly kind: SaveWriterKind;
  /** True: snapshots wait in the queue for the tick boundary. False: each save is written as it is asked for. */
  readonly batched: boolean;
  /** Hand a batch over; its report (`SaveDone`) comes when it is written (at once, inline). */
  submit(batch: SaveBatch): void;
  /** Block until every submitted batch is written (bounded). Nothing outstanding: returns at once. */
  flush(): void;
  /** Flush, then release the writer's connection. Idempotent. */
  close(): void;
  /**
   * The tick-boundary watchdog (SYS-platform-beta/save-writer-watchdog), called every tick with or without a batch: a worker
   * that has held its oldest batch past the barrier's bound is counted dead now, not at the next read barrier. Inline: no-op.
   */
  watch(): void;
}

export class InlineSaveWriter implements SaveWriter {
  readonly kind = "inline";
  readonly batched = false;
  private st: SaveStatements | null = null;

  constructor(private readonly db: Database.Database, private readonly onDone: SaveDone) {}

  private statements(): SaveStatements {
    return (this.st ??= prepareSaveStatements(this.db));
  }

  /** Write a batch now, as one transaction; returns the rows that failed. */
  write(batch: SaveBatch): SaveFailure[] {
    return writeBatch(this.statements(), batch);
  }

  /** Write one snapshot now (an event save on the inline path); throws what the statements throw, nothing written. */
  writeOne(s: PlayerSnapshot): void {
    const st = this.statements();
    st.db.transaction(() => writeSnapshot(st, s)).immediate();
  }

  submit(batch: SaveBatch): void {
    const started = performance.now();
    const failed = this.write(batch);
    this.onDone(batch.seq, failed, performance.now() - started);
  }

  flush(): void {}

  close(): void {}

  watch(): void {}
}

export interface WorkerSaveWriterOptions {
  dbPath: string;
  /** Writes a batch on the main connection: the fallback after the worker's second death. */
  inline: (batch: SaveBatch) => SaveFailure[];
  /** Every batch's report once written (async, from the worker; at once after the fallback to inline). */
  onDone: SaveDone;
  /** The longest the barrier waits on one worker before it counts the worker dead (default 10 s; busy_timeout is 5 s). */
  flushTimeoutMs?: number;
  /** Tests only: let `submitCrash` inject a crash into the worker. */
  testHooks?: boolean;
}

/** A barrier wait is sliced so a worker that exits is seen within one slice even if its exit flag's notify was missed. */
const WAIT_SLICE_MS = 50;

export class WorkerSaveWriter implements SaveWriter {
  readonly batched = true;
  private worker: Worker | null = null;
  private ack = new Int32Array(new SharedArrayBuffer(4 * ACK_SLOTS));
  /** Submitted, not yet acked, oldest first: resent to a restarted worker (the rows are whole-row images). */
  private sent: SaveBatch[] = [];
  /** When the oldest batch in `sent` was posted to the current worker (performance.now; host timing), null when none is. */
  private oldestPostedAt: number | null = null;
  private deaths = 0;
  /** Set after the second death: every later batch is written inline. */
  private down = false;
  private closed = false;
  private readonly timeoutMs: number;

  constructor(private readonly opts: WorkerSaveWriterOptions) {
    this.timeoutMs = opts.flushTimeoutMs ?? 10_000;
    this.start();
  }

  get kind(): SaveWriterKind {
    return this.down ? "inline" : "worker";
  }

  /** How many times the worker died (tests and the status line). */
  get deathCount(): number {
    return this.deaths;
  }

  submit(batch: SaveBatch): void {
    if (this.down || this.closed) {
      this.writeInline(batch);
      return;
    }
    this.sent.push(batch);
    this.oldestPostedAt ??= performance.now();
    this.post({ t: "batch", batch });
  }

  watch(): void {
    if (this.down || this.closed || this.oldestPostedAt === null) return;
    this.settleAcked();
    if (this.oldestPostedAt !== null && performance.now() - this.oldestPostedAt > this.timeoutMs) this.died("watchdog");
  }

  /** Tests only: submit a batch the worker crashes in (`how` = this thread or the whole process) before row `afterRows`. */
  submitCrash(batch: SaveBatch, crash: SaveCrash): void {
    if (!this.opts.testHooks) throw new Error("submitCrash needs testHooks");
    this.sent.push(batch);
    this.oldestPostedAt ??= performance.now();
    this.post({ t: "batch", batch, crash });
  }

  flush(): void {
    let deadline = performance.now() + this.timeoutMs;
    while (this.sent.length) {
      this.settleAcked();
      if (!this.sent.length) return;
      if (this.down) {
        this.writeSentInline();
        return;
      }
      if (Atomics.load(this.ack, ACK_EXITED) === 1) {
        this.died("exited");
        deadline = performance.now() + this.timeoutMs; // the restarted worker gets its own bound
        continue;
      }
      const left = deadline - performance.now();
      if (left <= 0) {
        this.died("barrier timeout");
        deadline = performance.now() + this.timeoutMs;
        continue;
      }
      Atomics.wait(this.ack, ACK_SEQ, Atomics.load(this.ack, ACK_SEQ), Math.min(WAIT_SLICE_MS, left));
    }
  }

  close(): void {
    if (this.closed) return;
    this.flush();
    this.closed = true;
    const w = this.worker;
    this.worker = null;
    if (!w) return;
    // SYS-platform-beta/restore-chain-wal-flaky: the worker closes its own connection, and this waits for that, before the
    // caller's connection closes. Left to the thread's teardown (terminate), it could still be open when the server's
    // connection closed (so that close kept the -wal) and then be cut off by the process exit (so nothing removed it): a
    // clean stop that left players.db-wal behind, seen on a loaded Linux host. A batch is never open here, since the flush
    // above saw every one acked. A worker that does not answer within the flush bound is terminated as before.
    w.removeAllListeners("exit");
    if (!this.down) {
      w.postMessage({ t: "close" } satisfies ToSaveWorker);
      const deadline = performance.now() + this.timeoutMs;
      while (Atomics.load(this.ack, ACK_CLOSED) === 0 && Atomics.load(this.ack, ACK_EXITED) === 0) {
        const left = deadline - performance.now();
        if (left <= 0) {
          log("warn", "save_writer_close_timeout", { ms: this.timeoutMs });
          break;
        }
        Atomics.wait(this.ack, ACK_CLOSED, 0, Math.min(WAIT_SLICE_MS, left));
      }
    }
    void w.terminate();
  }

  private post(msg: ToSaveWorker): void {
    this.worker?.postMessage(msg);
  }

  private start(): void {
    const ack = new Int32Array(new SharedArrayBuffer(4 * ACK_SLOTS));
    Atomics.store(ack, ACK_SEQ, this.sent.length ? this.sent[0].seq - 1 : Atomics.load(this.ack, ACK_SEQ));
    this.ack = ack;
    const data: SaveWorkerData = { saveWriter: true, dbPath: this.opts.dbPath, ack, testHooks: !!this.opts.testHooks };
    const worker = new Worker(new URL(FROM_SOURCE ? "./saveWriterWorker.ts" : "./saveWriterWorker.js", import.meta.url), {
      workerData: data,
      name: "save", // vps-engine-cpu-episodes: the profile's file name (cpuProfile.ts)
      execArgv: FROM_SOURCE ? ["--import", "tsx"] : [],
    });
    this.worker = worker;
    trackWorker("save", worker); // vps-engine-cpu-episodes: its loop utilization and its profile's name
    worker.on("message", (msg: FromSaveWorker) => {
      if (msg.t === "ack") this.opts.onDone(msg.seq, msg.failed, msg.ms);
    });
    worker.on("error", (err) => logError("save_writer_error", err));
    worker.on("exit", (code) => {
      if (this.worker !== worker || this.closed) return;
      log("warn", "save_writer_exit", { code });
      this.died(`exit ${code}`);
    });
    // The unacked batches go to the new worker in order (a restart), before anything submitted after.
    for (const batch of this.sent) worker.postMessage({ t: "batch", batch } satisfies ToSaveWorker);
    this.oldestPostedAt = this.sent.length ? performance.now() : null; // the restarted worker gets its own bound
  }

  /** Drop the batches the worker has acked (the ack counter is written before the report is posted). */
  private settleAcked(): void {
    const acked = Atomics.load(this.ack, ACK_SEQ);
    let n = 0;
    while (n < this.sent.length && this.sent[n].seq <= acked) n++;
    if (n) {
      this.sent.splice(0, n);
      // The next batch starts its own bound once the one before it is acked: the worker writes them one at a time.
      this.oldestPostedAt = this.sent.length ? performance.now() : null;
    }
  }

  /** First death: restart once and resend what was not acked. Second: write inline from now on. */
  private died(why: string): void {
    this.settleAcked();
    const old = this.worker;
    this.worker = null;
    if (old) {
      old.removeAllListeners("exit");
      void old.terminate();
    }
    this.deaths++;
    if (this.deaths === 1) {
      log("warn", "save_writer_restart", { why, unacked: this.sent.length });
      this.start();
      return;
    }
    this.down = true;
    logError("save_writer_down", new Error(`save worker died twice (${why}); saves are written on the tick thread`), { unacked: this.sent.length });
    this.writeSentInline();
  }

  private writeSentInline(): void {
    const batches = this.sent;
    this.sent = [];
    this.oldestPostedAt = null;
    for (const b of batches) this.writeInline(b);
  }

  private writeInline(batch: SaveBatch): void {
    const started = performance.now();
    const failed = this.opts.inline(batch);
    this.opts.onDone(batch.seq, failed, performance.now() - started);
  }
}
