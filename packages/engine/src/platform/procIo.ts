// SYS-platform-beta/vps-engine-cpu-episodes: the process's disk I/O per metrics window (the host saw iowait in both episodes)
// and the size of the database files it writes. Linux `/proc/self/io` (every thread of the process); elsewhere nothing.
import { readFileSync, statSync } from "node:fs";

export interface IoCounters {
  readBytes: number;
  writeBytes: number;
  syscr: number;
  syscw: number;
}

/** `/proc/self/io`'s text as counters; null when a field is missing. */
export function parseProcIo(text: string): IoCounters | null {
  const f = new Map<string, number>();
  for (const line of text.split("\n")) {
    const m = /^(\w+):\s*(\d+)$/.exec(line.trim());
    if (m) f.set(m[1], Number(m[2]));
  }
  const get = (k: string) => f.get(k);
  const readBytes = get("read_bytes"), writeBytes = get("write_bytes"), syscr = get("syscr"), syscw = get("syscw");
  if (readBytes === undefined || writeBytes === undefined || syscr === undefined || syscw === undefined) return null;
  return { readBytes, writeBytes, syscr, syscw };
}

/** Reads the counters now; null off Linux or when the file can't be read. */
export function readProcIo(path = "/proc/self/io"): IoCounters | null {
  try {
    return parseProcIo(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

/**
 * The window's I/O as gauges: `io_read_kb`, `io_write_kb` (bytes that reached the block layer), `io_syscr`, `io_syscw` (read
 * and write calls, any target). Null when either reading is missing.
 */
export function ioDelta(prev: IoCounters | null, now: IoCounters | null): Record<string, number> | null {
  if (!prev || !now) return null;
  return {
    io_read_kb: (now.readBytes - prev.readBytes) / 1024,
    io_write_kb: (now.writeBytes - prev.writeBytes) / 1024,
    io_syscr: now.syscr - prev.syscr,
    io_syscw: now.syscw - prev.syscw,
  };
}

/** Each file's size in MB as `<series>`; a missing file is 0 (a rollback journal exists only during a write). */
export function fileSizesMb(files: Record<string, string>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [series, path] of Object.entries(files)) {
    try {
      out[series] = statSync(path).size / 1048576;
    } catch {
      out[series] = 0;
    }
  }
  return out;
}
