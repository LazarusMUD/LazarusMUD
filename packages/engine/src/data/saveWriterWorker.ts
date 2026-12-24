/**
 * The save worker (SYS-platform-beta/save-writer-background, plan edge-and-load §11): its own connection to the player DB
 * file, one transaction per batch the tick thread hands over. Each finished batch's number goes into the shared ack counter
 * (slot 0) before its report is posted, so the tick thread's read barrier (`flushSaves`) can wait on it without the event
 * loop. Slot 1 is set when this thread exits, so a barrier waiting on a dead writer stops waiting at once.
 */
import { parentPort, workerData } from "node:worker_threads";
import Database from "better-sqlite3";
import { ACK_CLOSED, ACK_EXITED, ACK_SEQ, applyConnectionPragmas, prepareSaveStatements, writeBatch, type SaveBatch } from "./saveWrite.js";

export interface SaveWorkerData {
  saveWriter: true;
  dbPath: string;
  ack: Int32Array;
  /** Tests only: honour a batch's `crash` field. */
  testHooks: boolean;
}

/** Test-only crash injection: stop this thread (`exit`) or the whole process (`kill`) before writing row `afterRows`. */
export interface SaveCrash {
  afterRows: number;
  /**
   * `exit` / `kill`: the thread / the whole process, before row `afterRows` (the transaction rolls back). `exit-before-ack`:
   * the thread, after the batch's COMMIT and before its ack (`afterRows` unused): the resend case of
   * SYS-platform-beta/save-writer-resend-idempotence. `hang`: the thread blocks before row `afterRows`, inside the
   * transaction, until it is terminated (SYS-platform-beta/save-writer-watchdog).
   */
  how: "exit" | "kill" | "exit-before-ack" | "hang";
}

export type ToSaveWorker = { t: "batch"; batch: SaveBatch; crash?: SaveCrash } | { t: "close" };
export type FromSaveWorker =
  | { t: "ack"; seq: number; failed: { id: number; name: string; error: string }[]; ms: number }
  | { t: "closed" };

if (parentPort && (workerData as SaveWorkerData | undefined)?.saveWriter) {
  const port = parentPort;
  const data = workerData as SaveWorkerData;
  const ack = data.ack;
  process.on("exit", () => {
    Atomics.store(ack, ACK_EXITED, 1);
    Atomics.notify(ack, ACK_SEQ);
  });
  const db = new Database(data.dbPath);
  applyConnectionPragmas(db);
  const st = prepareSaveStatements(db);
  port.on("message", (msg: ToSaveWorker) => {
    if (msg.t === "close") {
      db.close();
      // the server thread waits on this before its own close, so this connection is never still open when that one ends
      Atomics.store(ack, ACK_CLOSED, 1);
      Atomics.notify(ack, ACK_CLOSED);
      port.postMessage({ t: "closed" } satisfies FromSaveWorker);
      return;
    }
    const crash = data.testHooks ? msg.crash : undefined;
    const started = performance.now();
    let failed: { id: number; name: string; error: string }[];
    try {
      failed = writeBatch(st, msg.batch, crash && crash.how !== "exit-before-ack" ? (i) => {
        if (i !== crash.afterRows) return;
        if (crash.how === "hang") Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
        if (crash.how === "kill") {
          process.kill(process.pid, "SIGKILL");
          // The signal reaches the process asynchronously (under load, after this thread has run on). Block here until it does:
          // exiting the thread would close the connection, roll the transaction back and delete the journal the proof inspects.
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
        }
        process.exit(1);
      } : undefined);
    } catch (err) {
      // The transaction itself failed (BEGIN or COMMIT: a lock held past busy_timeout, a full disk): nothing of it is written.
      const error = err instanceof Error ? err.message : String(err);
      failed = msg.batch.rows.map((r) => ({ id: r.id, name: r.name, error }));
    }
    if (crash?.how === "exit-before-ack") process.exit(1);
    Atomics.store(ack, ACK_SEQ, msg.batch.seq);
    Atomics.notify(ack, ACK_SEQ);
    port.postMessage({ t: "ack", seq: msg.batch.seq, failed, ms: performance.now() - started } satisfies FromSaveWorker);
  });
}
