// SYS-platform-beta/stop-during-map-data-build-aborts: end a worker thread that opens a database before the process exits.
// A thread ended while better-sqlite3's native part loads aborts the whole process, by `terminate()` as by `process.exit()`.
// So the end waits for the worker's first message, which such a worker posts only once its database is open.
import type { Worker } from "node:worker_threads";

/** How long `endWorker` waits for that message; the host kills the engine 30 s after asking it to stop. */
const LOAD_WAIT_MS = 5_000; // cap: engineering worker load wait at a stop

/** Resolves at the worker's first message, or its end. Ask when the worker is made: a message is not kept. */
export function workerLoaded(worker: Worker): Promise<void> {
  return new Promise((resolve) => {
    worker.once("message", () => resolve());
    worker.once("exit", () => resolve());
  });
}

/** Ends `worker` once `loaded` (`workerLoaded`) says it can be. One still loading at the cap is left to the process's exit. */
export async function endWorker(worker: Worker, loaded: Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<true>((r) => { timer = setTimeout(() => r(true), LOAD_WAIT_MS); });
  const isLate = await Promise.race([loaded, late]);
  clearTimeout(timer);
  if (!isLate) await worker.terminate();
}
