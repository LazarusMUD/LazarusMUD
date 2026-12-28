// SYS-platform-beta/vps-engine-cpu-episodes: which thread did the work. `cpu_pct` counts every thread of the process and
// `loop_util_pct` only the main loop, so an episode with the tick flat and the main loop half idle could not be placed.
// Each long-lived worker registers here by name; the metrics window reads its loop utilization, and the CPU profiler
// (`cpuProfile.ts`) names its profile by the Worker's `name` option (give the same name). Host facts only (ADR-0021).
import type { EventLoopUtilization } from "node:perf_hooks";
import type { Worker } from "node:worker_threads";

interface Tracked {
  worker: Worker;
  elu: EventLoopUtilization | null;
}

const tracked = new Map<string, Tracked>();

/** Register a worker under `name` (a later worker of the same name replaces it); it drops out when it exits. */
export function trackWorker(name: string, worker: Worker): void {
  const entry: Tracked = { worker, elu: null };
  tracked.set(name, entry);
  worker.once("exit", () => {
    if (tracked.get(name) === entry) tracked.delete(name);
  });
}

/** The registered name of the worker with this thread id, if any. */
export function workerName(threadId: number): string | undefined {
  for (const [name, t] of tracked) if (t.worker.threadId === threadId) return name;
  return undefined;
}

/**
 * Each registered worker's loop utilization (percent) since the last call, as `elu_<name>_pct`. A worker's first window
 * only sets its baseline. A worker that has stopped (its `performance` throws) is skipped.
 */
export function workerUtilization(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [name, t] of tracked) {
    try {
      const now = t.worker.performance.eventLoopUtilization();
      if (t.elu) out[`elu_${name}_pct`] = t.worker.performance.eventLoopUtilization(now, t.elu).utilization * 100;
      t.elu = now;
    } catch { /* exited between the exit event and now */ }
  }
  return out;
}

const mb = (bytes: number): number => bytes / 1048576;
let workerMemory: Record<string, number> = {};

/**
 * SYS-platform-beta/engine-rss-native-growth: what the process's memory is made of, as gauges in MB. `heap_mb` alone is the main
 * thread's live objects; this adds the pages its heap holds (`heap_total_mb`), the memory outside it (`external_mb`, of which
 * `array_buffers_mb` are Buffers) and each registered worker's own (`mem_<name>_mb` = its heap's pages plus its external memory).
 * `rss_mb` minus all of these is native: SQLite's page caches, the allocator, code and thread stacks.
 * A worker answers later, so its figure is the one asked for a window ago; an exited worker drops out.
 */
export function memoryGauges(mem: NodeJS.MemoryUsage): Record<string, number> {
  const out: Record<string, number> = { heap_total_mb: mb(mem.heapTotal), external_mb: mb(mem.external), array_buffers_mb: mb(mem.arrayBuffers), ...workerMemory };
  workerMemory = {};
  for (const [name, t] of tracked) {
    t.worker.getHeapStatistics().then(
      (h) => { if (tracked.get(name) === t) workerMemory[`mem_${name}_mb`] = mb(h.total_heap_size + h.external_memory); },
      () => { /* exited before it answered */ },
    );
  }
  return out;
}

/** Tests: forget every worker. */
export function resetTrackedWorkers(): void {
  tracked.clear();
  workerMemory = {};
}
