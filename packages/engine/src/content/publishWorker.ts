/**
 * The publish worker (ADR-0034 rule 1; SYS-platform-beta/editor-p1-live-reload): prepares each publish job
 * (content/publishJob.ts `preparePublishJob`) off the tick thread, one at a time, on its own content.db connection opened
 * per job. The main thread (content/livePublish.ts) re-checks live state at its next step boundary, then asks for the
 * commit or the rollback (SYS-platform-beta/editor-live-apply-window-holders).
 *
 * The commit is waited for synchronously (the check, the commit and the apply happen with no step between them): the main
 * thread blocks on `signal` (a SharedArrayBuffer) and reads the outcome from `reply` with `receiveMessageOnPort`. A commit
 * is one SQLite COMMIT, milliseconds.
 */
import { parentPort, workerData, type MessagePort } from "node:worker_threads";
import { setFactTables, type FactTables } from "../originals/factTables.js";
import { preparePublishJob, type PreparedJob, type PublishJob, type PublishJobResult } from "./publishJob.js";
import { resolveLiveUse, type LiveUseAsk, type LiveUseIndex } from "../world/liveUse.js";
import { runOfflineReconcile, type OfflineReconcileJob, type OfflineReconcileResult } from "../player/offlineReconcilePass.js";

export interface PublishWorkerData {
  publishWorker: true;
  /** Int32 slot 0: 0 while a commit runs, 1 once its outcome is on `reply`. */
  signal: SharedArrayBuffer;
  reply: MessagePort;
  /** The world's fact tables as the server thread installed them (a worker has its own module state). */
  factTables: FactTables | null;
}

export type ToPublishWorker =
  | { t: "job"; seq: number; job: PublishJob }
  | { t: "commit"; seq: number }
  | { t: "rollback"; seq: number }
  /** The live use an ask stands for, saved half read here (`LivePublisher.holders`; SYS-platform-beta/editor-liveuse-saves-large-roster). */
  | { t: "liveUse"; seq: number; live: LiveUseAsk }
  /** A publish's offline save reconcile, after its apply (SYS-platform-beta/editor-offline-reconcile-off-tick). */
  | { t: "offlineReconcile"; seq: number; job: OfflineReconcileJob };
export type FromPublishWorker =
  | ({ t: "done"; seq: number } & PublishJobResult)
  | { t: "liveUse"; seq: number; index: LiveUseIndex }
  | { t: "offlineReconciled"; seq: number; result: OfflineReconcileResult }
  | { t: "error"; seq: number; message: string };
export type CommitReply = { seq: number } & ({ ok: true; pruned: string[] } | { ok: false; message: string });

if (parentPort && (workerData as PublishWorkerData | undefined)?.publishWorker) {
  const port = parentPort;
  const { signal, reply, factTables } = workerData as PublishWorkerData;
  if (factTables) setFactTables(factTables);
  const flag = new Int32Array(signal);
  const open = new Map<number, PreparedJob>();
  port.on("message", (msg: ToPublishWorker) => {
    if (msg.t === "job") {
      try {
        const p = preparePublishJob(msg.job);
        if (p.result.ok) open.set(msg.seq, p);
        port.postMessage({ t: "done", seq: msg.seq, result: p.result, ...(p.patch ? { patch: p.patch } : {}), ms: p.ms } satisfies FromPublishWorker);
      } catch (e) {
        port.postMessage({ t: "error", seq: msg.seq, message: e instanceof Error ? e.message : String(e) } satisfies FromPublishWorker);
      }
      return;
    }
    if (msg.t === "liveUse") {
      try {
        port.postMessage({ t: "liveUse", seq: msg.seq, index: resolveLiveUse(msg.live) } satisfies FromPublishWorker);
      } catch (e) {
        port.postMessage({ t: "error", seq: msg.seq, message: e instanceof Error ? e.message : String(e) } satisfies FromPublishWorker);
      }
      return;
    }
    if (msg.t === "offlineReconcile") {
      try {
        port.postMessage({ t: "offlineReconciled", seq: msg.seq, result: runOfflineReconcile(msg.job, { now: () => performance.now() }) } satisfies FromPublishWorker);
      } catch (e) {
        port.postMessage({ t: "error", seq: msg.seq, message: e instanceof Error ? e.message : String(e) } satisfies FromPublishWorker);
      }
      return;
    }
    const p = open.get(msg.seq);
    open.delete(msg.seq);
    if (msg.t === "rollback") {
      try {
        p?.rollback();
      } catch {
        // the job's connection is closed either way; the store is as it was
      }
      return;
    }
    const out = p ? p.commit() : { ok: false as const, message: `no prepared publish ${msg.seq}` };
    reply.postMessage({ seq: msg.seq, ...out } satisfies CommitReply);
    Atomics.store(flag, 0, 1);
    Atomics.notify(flag, 0);
  });
}
