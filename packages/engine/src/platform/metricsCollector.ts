// SYS-platform-beta/metrics-collect: every 10 s, the recorder's window plus the process and host gauges go to metrics.db;
// every hour the store downsamples. Measured with Node built-ins (perf_hooks, process, fs.statfs). Host facts (ADR-0021).
import { statfsSync } from "node:fs";
import { monitorEventLoopDelay, performance, PerformanceObserver } from "node:perf_hooks";
import { logError } from "@lazarus/protocol/log";
import { metrics, type WindowStat } from "@lazarus/protocol/metrics";
import { MetricsStore } from "./metricsStore.js";
import { CpuEpisodeWatch, captureCpuProfile } from "./cpuProfile.js";
import { fileSizesMb, ioDelta, readProcIo } from "./procIo.js";
import { memoryGauges, workerUtilization } from "./threadStats.js";

// cap: engineering metrics window
export const WINDOW_MS = 10_000;
// cap: engineering loop-delay histogram resolution
const LOOP_DELAY_RESOLUTION_MS = 20;

export interface MetricsCollectorOptions {
  /** metrics.db's path (beside the game database). */
  path: string;
  /** The folder whose free space is measured (the data volume). */
  dataDir: string;
  /** Game gauges read at each window's end (players, sessions, saves waiting ...). */
  sample: () => Record<string, number>;
  /** Wall clock, epoch ms. */
  now?: () => number;
  /** How often the store downsamples (default an hour; a test engine's leak soak shortens it: soak-compressed-clock). */
  downsampleMs?: number;
  /** Files whose size in MB is a gauge each window, by series (the player DB and its journal: vps-engine-cpu-episodes). */
  files?: Record<string, string>;
  /** A profile of every thread when cpu_pct stays high (vps-engine-cpu-episodes); absent = never. */
  profile?: { dir: string; thresholdPct: number; windows: number; cooldownMs: number; durationMs: number };
}

// cap: engineering metrics downsample step
export const DOWNSAMPLE_MS = 3_600_000;

const gauge = (series: string, v: number): WindowStat => ({ series, min: v, avg: v, max: v, p99: v, sum: v, n: 1 });

/** Starts the 10 s writes and the hourly downsampling; returns the stop function (it writes nothing more). */
export function startMetricsCollection(opts: MetricsCollectorOptions): () => void {
  const now = opts.now ?? (() => Date.now());
  let store: MetricsStore;
  try {
    store = new MetricsStore(opts.path);
  } catch (err) {
    logError("metrics_store_failed", err, { path: opts.path });
    return () => {};
  }
  const loopDelay = monitorEventLoopDelay({ resolution: LOOP_DELAY_RESOLUTION_MS });
  loopDelay.enable();
  let elu = performance.eventLoopUtilization();
  let cpu = { at: performance.now(), usage: process.cpuUsage(), main: process.threadCpuUsage() };
  let io = readProcIo();
  const episode = opts.profile ? new CpuEpisodeWatch(opts.profile) : null;
  const gc = new PerformanceObserver((list) => {
    for (const e of list.getEntries()) metrics.count("gc_ms", e.duration);
  });
  try { gc.observe({ entryTypes: ["gc"] }); } catch { /* no gc entries on this runtime: the series stays 0 */ }

  let failures = 0;
  const guard = (what: string, fn: () => void): void => {
    try {
      fn();
    } catch (err) {
      failures++;
      if ((failures & (failures - 1)) === 0) logError("metrics_write_failed", err, { what, failures });
    }
  };

  const writeWindow = (): void => guard("window", () => {
    const endMs = now();
    const stats = metrics.flush();
    const mem = process.memoryUsage();
    const at = performance.now(), usage = process.cpuUsage(), main = process.threadCpuUsage();
    const span = Math.max(at - cpu.at, 1);
    const cpuPct = ((usage.user - cpu.usage.user + usage.system - cpu.usage.system) / 1000 / span) * 100;
    // vps-engine-cpu-episodes: the main thread's share; cpu_pct minus this is every other thread (workers, the libuv pool, GC).
    const mainPct = ((main.user - cpu.main.user + main.system - cpu.main.system) / 1000 / span) * 100;
    cpu = { at, usage, main };
    const eluNow = performance.eventLoopUtilization(elu);
    elu = performance.eventLoopUtilization();
    stats.push(
      gauge("rss_mb", mem.rss / 1048576), gauge("heap_mb", mem.heapUsed / 1048576), gauge("cpu_pct", cpuPct),
      gauge("loop_util_pct", eluNow.utilization * 100), gauge("cpu_main_pct", mainPct),
    );
    const ioNow = readProcIo();
    const extra = { ...memoryGauges(mem), ...workerUtilization(), ...(ioDelta(io, ioNow) ?? {}), ...(opts.files ? fileSizesMb(opts.files) : {}) };
    io = ioNow;
    for (const [series, v] of Object.entries(extra)) if (Number.isFinite(v)) stats.push(gauge(series, v));
    // The histogram reads the sampling interval itself when idle (measured s437: ~20-22 ms at a 20 ms resolution), so the
    // stall is the reading minus that interval.
    const stall = (ns: number): number => Math.max(0, ns / 1e6 - LOOP_DELAY_RESOLUTION_MS);
    if (loopDelay.count > 0) stats.push({
      series: "loop_delay_ms", min: stall(loopDelay.min), avg: stall(loopDelay.mean), max: stall(loopDelay.max),
      p99: stall(loopDelay.percentile(99)), sum: stall(loopDelay.mean) * loopDelay.count, n: loopDelay.count,
    });
    loopDelay.reset();
    try {
      const fs = statfsSync(opts.dataDir);
      stats.push(gauge("disk_free_mb", (fs.bavail * fs.bsize) / 1048576));
    } catch { /* the folder is gone: no disk point this window */ }
    for (const [series, v] of Object.entries(opts.sample())) if (Number.isFinite(v)) stats.push(gauge(series, v));
    store.writeWindow(Math.floor((endMs - WINDOW_MS) / 1000), stats.filter((s) => Number.isFinite(s.avg)));
    if (opts.profile && episode?.feed(cpuPct, endMs)) {
      void captureCpuProfile({ dir: opts.profile.dir, now }, opts.profile.durationMs, `cpu_pct ${Math.round(cpuPct)}% for ${opts.profile.windows} windows`);
    }
  });

  metrics.flush();
  metrics.enabled = true;
  guard("downsample", () => store.downsample(Math.floor(now() / 1000)));
  const windowTimer = setInterval(writeWindow, WINDOW_MS);
  windowTimer.unref();
  const hourTimer = setInterval(() => guard("downsample", () => store.downsample(Math.floor(now() / 1000))), opts.downsampleMs ?? DOWNSAMPLE_MS);
  hourTimer.unref();
  return () => {
    metrics.enabled = false;
    clearInterval(windowTimer);
    clearInterval(hourTimer);
    loopDelay.disable();
    gc.disconnect();
    store.close();
  };
}
