// SYS-platform-beta/vps-engine-cpu-episodes: a CPU profile of every thread, taken when an episode is on (the metrics window
// sees cpu_pct high for a few windows) or when an operator asks (`profile cpu`), so the next episode names the work itself.
// One in-process inspector session profiles the main thread and, through the NodeWorker domain, every worker thread; no
// port is opened. The files are Chrome DevTools `.cpuprofile` JSON. Host facts only (ADR-0021).
import { mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { Session } from "node:inspector/promises";
import { join } from "node:path";
import { log, logError } from "@lazarus/protocol/log";

export interface CpuProfileOptions {
  /** The folder the profiles go to (created when missing). */
  dir: string;
  /** Profiles kept in the folder, newest first (default 12). */
  keep?: number;
  /** A thread's profile larger than this is not written (default 16 MB). */
  maxBytes?: number;
  /** Sampling interval in µs (default 5000: 12 000 samples a minute). */
  intervalUs?: number;
  /** Wall clock, epoch ms (the file names). */
  now?: () => number;
}

export interface CpuProfileResult {
  files: string[];
  /** Threads whose profile was not written, with why. */
  skipped: string[];
}

// cap: storage CPU profiles kept
export const PROFILE_KEEP = 12;
// cap: input CPU profile size
export const PROFILE_MAX_BYTES = 16 * 1048576;
// cap: input longest CPU profile run
export const PROFILE_MAX_MS = 5 * 60_000;

let running = false;

/** True while a profile is being taken (one at a time). */
export function profiling(): boolean {
  return running;
}

/**
 * Profile every thread for `ms` (capped at PROFILE_MAX_MS), write one file per thread, prune the folder; null when one is
 * already running. `reason` goes into the file names' log line.
 */
export async function captureCpuProfile(opts: CpuProfileOptions, ms: number, reason: string): Promise<CpuProfileResult | null> {
  if (running) return null;
  running = true;
  const session = new Session();
  try {
    session.connect();
    const intervalUs = opts.intervalUs ?? 5000;
    const workers: { sessionId: string; name: string }[] = [];
    const pending = new Map<number, (msg: { result?: unknown; error?: { message: string } }) => void>();
    let nextId = 1;
    session.on("NodeWorker.attachedToWorker", (m) => {
      // The title is "[worker <n>] <the Worker's name option>"; `n` is the inspector's own count, not the thread id.
      const p = m.params as { sessionId: string; workerInfo: { workerId: string; title: string } };
      const titled = /^\[worker \d+\] (.+)$/.exec(p.workerInfo.title)?.[1];
      workers.push({ sessionId: p.sessionId, name: titled && titled !== "WorkerThread" ? titled : `worker${p.workerInfo.workerId}` });
    });
    session.on("NodeWorker.receivedMessageFromWorker", (m) => {
      const msg = JSON.parse((m.params as { message: string }).message) as { id?: number; result?: unknown; error?: { message: string } };
      if (msg.id !== undefined) pending.get(msg.id)?.(msg);
      if (msg.id !== undefined) pending.delete(msg.id);
    });
    const toWorker = (sessionId: string, method: string, params: Record<string, unknown> = {}) =>
      new Promise<{ result?: unknown; error?: { message: string } }>((resolve) => {
        const id = nextId++;
        const timer = setTimeout(() => {
          pending.delete(id);
          resolve({ error: { message: "no answer" } });
        }, 5_000);
        pending.set(id, (msg) => {
          clearTimeout(timer);
          resolve(msg);
        });
        void session.post("NodeWorker.sendMessageToWorker", { sessionId, message: JSON.stringify({ id, method, params }) }).catch(() => undefined);
      });

    await session.post("NodeWorker.enable", { waitForDebuggerOnStart: false });
    await new Promise((r) => setTimeout(r, 100)); // the attach events for running workers
    for (const w of workers) {
      await toWorker(w.sessionId, "Profiler.enable");
      await toWorker(w.sessionId, "Profiler.setSamplingInterval", { interval: intervalUs });
      await toWorker(w.sessionId, "Profiler.start");
    }
    await session.post("Profiler.enable");
    await session.post("Profiler.setSamplingInterval", { interval: intervalUs });
    await session.post("Profiler.start");
    await new Promise((r) => setTimeout(r, Math.max(1_000, Math.min(ms, PROFILE_MAX_MS))));

    const profiles: { name: string; profile: unknown }[] = [];
    const skipped: string[] = [];
    const main = await session.post("Profiler.stop");
    profiles.push({ name: "main", profile: main.profile });
    for (const w of workers) {
      const r = await toWorker(w.sessionId, "Profiler.stop");
      const profile = (r.result as { profile?: unknown } | undefined)?.profile;
      if (profile) profiles.push({ name: w.name, profile });
      else skipped.push(`${w.name}: ${r.error?.message ?? "no profile"}`);
    }
    await session.post("NodeWorker.disable").catch(() => undefined);

    mkdirSync(opts.dir, { recursive: true });
    const stamp = new Date((opts.now ?? Date.now)()).toISOString().replace(/[:.]/g, "-");
    const files: string[] = [];
    const maxBytes = opts.maxBytes ?? PROFILE_MAX_BYTES;
    for (const p of profiles) {
      const text = JSON.stringify(p.profile);
      if (text.length > maxBytes) {
        skipped.push(`${p.name}: ${Math.round(text.length / 1048576)} MB over the cap`);
        continue;
      }
      const file = join(opts.dir, `cpu-${stamp}-${p.name.replace(/[^\w-]/g, "_")}.cpuprofile`);
      writeFileSync(file, text);
      files.push(file);
    }
    pruneProfiles(opts.dir, opts.keep ?? PROFILE_KEEP);
    log("warn", "cpu_profile_saved", { reason, ms, files, ...(skipped.length ? { skipped } : {}) });
    return { files, skipped };
  } catch (err) {
    logError("cpu_profile_failed", err, { reason });
    return { files: [], skipped: [`failed: ${(err as Error).message}`] };
  } finally {
    try { session.disconnect(); } catch { /* already gone */ }
    running = false;
  }
}

/** Keep the newest `keep` `.cpuprofile` files in `dir` (by modification time); delete the rest. */
export function pruneProfiles(dir: string, keep: number): void {
  let names: string[];
  try {
    names = readdirSync(dir).filter((n) => n.endsWith(".cpuprofile"));
  } catch {
    return;
  }
  const byAge = names.map((n) => ({ n, t: statSync(join(dir, n)).mtimeMs })).sort((a, b) => b.t - a.t || b.n.localeCompare(a.n));
  for (const { n } of byAge.slice(keep)) {
    try { unlinkSync(join(dir, n)); } catch { /* gone */ }
  }
}

/**
 * When an episode is on: `cpu_pct` at or over `thresholdPct` for `windows` metrics windows in a row, at most once per
 * `cooldownMs`. `feed` returns true on the window that should start a profile.
 */
export class CpuEpisodeWatch {
  private run = 0;
  private lastAt = -Infinity;

  constructor(private readonly o: { thresholdPct: number; windows: number; cooldownMs: number }) {}

  feed(cpuPct: number, nowMs: number): boolean {
    if (!(this.o.thresholdPct > 0) || !(cpuPct >= this.o.thresholdPct)) {
      this.run = 0;
      return false;
    }
    this.run++;
    if (this.run < this.o.windows || nowMs - this.lastAt < this.o.cooldownMs) return false;
    this.lastAt = nowMs;
    this.run = 0;
    return true;
  }
}

let operatorDir: string | null = null;

/** The folder the operator's `profile cpu` writes to (index.ts sets it beside the database); unset = the verb refuses. */
export function setProfileDir(dir: string): void {
  operatorDir = dir;
}

/**
 * The admin verb `profile-cpu <seconds>` (cli `profile cpu [seconds]`): starts a profile of every thread and answers at once;
 * the files land in the folder when it ends (log line `cpu_profile_saved`).
 */
export function operatorProfile(arg: string): string {
  if (!operatorDir) return "profiles are off on this server";
  const s = arg.trim() === "" ? 60 : Number(arg);
  if (!Number.isInteger(s) || s < 1 || s * 1000 > PROFILE_MAX_MS) return `seconds: 1 to ${PROFILE_MAX_MS / 1000}`;
  if (running) return "a profile is already running";
  void captureCpuProfile({ dir: operatorDir }, s * 1000, "operator");
  return `profiling every thread for ${s} s; files in ${operatorDir}`;
}
