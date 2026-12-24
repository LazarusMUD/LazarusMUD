/**
 * Structured operational log: one JSON object per line on stderr (warn/error) or stdout (info), so journald or any
 * shipper can parse it (SYS-platform-beta/error-isolation; rotation and alerting are SYS-platform-beta/observability).
 * Game output never goes through here. Tests swap the sink with `setLogSink`.
 */
import fs from "node:fs";
import path from "node:path";
import { canonicalIp, maskIp } from "./ipMask.js";
import type { LogEvent } from "./logEvents.js";
import { metrics } from "./metrics.js";

export type LogLevel = "info" | "warn" | "error";

export interface LogRecord {
  level: LogLevel;
  event: string;
  time: string;
  [field: string]: unknown;
}

type Sink = (record: LogRecord) => void;

/**
 * SYS-platform-beta/log-ip-retention-window (owner pick A, s711): stdout/stderr (the container's json-file log, which the
 * console's Logs card and the watchdog read) gets only the end of each address in an `ip` field. The full address goes only
 * to the host file (`enableFileLog`), which keeps it for at most 14 days. A value that is not an address is left as it is.
 */
export function maskedForStdout(record: LogRecord): LogRecord {
  const ip = record.ip;
  if (typeof ip !== "string" || canonicalIp(ip) === null) return record;
  return { ...record, ip: maskIp(ip) };
}

const defaultSink: Sink = (record) => {
  const line = JSON.stringify(maskedForStdout(record));
  if (record.level === "info") process.stdout.write(line + "\n");
  else process.stderr.write(line + "\n");
};

let sink: Sink = defaultSink;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface FileLogOptions {
  /** A file past this size starts a new one (10 MB). */
  maxBytes?: number;
  /** A file whose first line is this old starts a new one (1 day), so whole files can age out. */
  rotateMs?: number;
  /** Most files kept, the live one included (15: 14 days of daily files and today's). */
  files?: number;
  /** Most bytes kept across all files (50 MB, as the json-file driver's 10 MB x 5). */
  totalBytes?: number;
  /** No line is kept longer than this (14 days). */
  maxAgeMs?: number;
  /** How often an idle log is checked for rotation and age (10 min). */
  checkMs?: number;
  /** Wall clock (tests). Log times are metadata, never game state. */
  now?: () => number;
}

/** The `time` of the file's first line (ms), or 0 when there is none or it can't be read (treated as old). */
function firstLineTime(fd: number): number {
  const buf = Buffer.alloc(4096);
  const n = fs.readSync(fd, buf, 0, buf.length, 0);
  const first = buf.subarray(0, n).toString("utf-8").split("\n")[0];
  try {
    const t = Date.parse((JSON.parse(first) as { time?: string }).time ?? "");
    return Number.isFinite(t) ? t : 0;
  } catch {
    return 0;
  }
}

/**
 * Also write every line to `<dir>/engine.log` on the host data volume, so a container recreate keeps them
 * (SYS-platform-beta/log-retention; bugs#20 lost its lines to a recreate). This is the one log that keeps full IP
 * addresses (SYS-platform-beta/log-ip-retention-window), so it ages out as well as being size-capped: a file starts anew
 * past `maxBytes` or once its first line is `rotateMs` old (engine.log becomes engine.log.1, the older ones shift up), and
 * a rotated file is deleted once it could hold a line older than `maxAgeMs`, or past `files` files or `totalBytes` in all.
 * An idle log is checked every `checkMs`, so lines age out with no traffic too. Writes are synchronous so the lines before
 * a crash are on disk. The previous sink (stdout/stderr, masked) still gets every record.
 * Returns a function that restores the previous sink, stops the check and closes the file.
 */
export function enableFileLog(dir: string, opts: FileLogOptions = {}): () => void {
  const maxBytes = opts.maxBytes ?? 10 * 1024 * 1024;
  const rotateMs = opts.rotateMs ?? DAY_MS;
  const files = opts.files ?? 15;
  const totalBytes = opts.totalBytes ?? 50 * 1024 * 1024;
  const maxAgeMs = opts.maxAgeMs ?? 14 * DAY_MS;
  const checkMs = opts.checkMs ?? 10 * 60 * 1000;
  const now = opts.now ?? Date.now;
  // A rotated file's stamp is at most rotateMs after its first line (rotate), and a check comes within checkMs: deleting it
  // once its stamp is older than this keeps every line under maxAgeMs.
  const dropAfterMs = Math.max(0, maxAgeMs - rotateMs - checkMs);
  const file = path.join(dir, "engine.log");
  fs.mkdirSync(dir, { recursive: true });
  let fd = fs.openSync(file, "a+");
  let size = fs.fstatSync(fd).size;
  let startedAt = size > 0 ? firstLineTime(fd) : now();
  const next = sink;

  const prune = () => {
    let kept = size;
    for (let k = 1; ; k++) {
      const name = `${file}.${k}`;
      let st: fs.Stats;
      try {
        st = fs.statSync(name);
      } catch {
        if (k >= files) break; // past the cap and nothing there: done (a gap below it is checked through)
        continue;
      }
      kept += st.size;
      if (k >= files || kept > totalBytes || now() - st.mtimeMs > dropAfterMs) fs.rmSync(name, { force: true });
    }
  };
  const rotate = () => {
    fs.closeSync(fd);
    fs.rmSync(`${file}.${files - 1}`, { force: true });
    for (let k = files - 2; k >= 1; k--) if (fs.existsSync(`${file}.${k}`)) fs.renameSync(`${file}.${k}`, `${file}.${k + 1}`);
    fs.renameSync(file, `${file}.1`);
    // Its age is counted on the same clock as the rest, from its close but never later than its first line + rotateMs (an
    // engine stopped for days, or an idle file, would otherwise make old lines look new).
    const closed = Math.min(now(), startedAt + rotateMs) / 1000;
    fs.utimesSync(`${file}.1`, closed, closed);
    fd = fs.openSync(file, "a+");
    size = 0;
    startedAt = now();
  };
  const fail = (err: unknown) => {
    // A full or missing disk must not stop the game: the record already reached the previous sink.
    process.stderr.write(JSON.stringify({ level: "error", event: "log_file_failed", time: new Date().toISOString(), ...errorFields(err) }) + "\n");
  };
  const check = () => {
    try {
      if (size > 0 && now() - startedAt >= rotateMs) rotate();
      prune();
    } catch (err) {
      fail(err);
    }
  };

  check(); // a file left by an older engine (or one stopped for days) ages out at boot
  const timer = setInterval(check, checkMs);
  timer.unref();
  sink = (record) => {
    next(record);
    const buf = Buffer.from(JSON.stringify(record) + "\n");
    try {
      if (size > 0 && (size + buf.length > maxBytes || now() - startedAt >= rotateMs)) {
        rotate();
        prune();
      }
      if (size === 0) startedAt = now();
      fs.writeSync(fd, buf);
      size += buf.length;
    } catch (err) {
      fail(err);
    }
  };
  return () => {
    clearInterval(timer);
    sink = next;
    fs.closeSync(fd);
  };
}

/** Replace the sink (tests); returns a function that restores the previous one. */
export function setLogSink(next: Sink): () => void {
  const prev = sink;
  sink = next;
  return () => {
    sink = prev;
  };
}

function errorFields(err: unknown): Record<string, unknown> {
  // `code`: SQLite's extended code (better-sqlite3), e.g. SQLITE_READONLY_DBMOVED vs SQLITE_READONLY_CANTINIT, which share
  // one message (SYS-platform-beta/restore-readonly-db-after-restore); Node's errno codes too.
  if (err instanceof Error) {
    const code = (err as { code?: unknown }).code;
    return { error: err.message, ...(typeof code === "string" ? { code } : {}), stack: err.stack };
  }
  return { error: String(err) };
}

export function log(level: LogLevel, event: LogEvent, fields: Record<string, unknown> = {}): void {
  if (level === "error") metrics.count("errors"); // SYS-platform-beta/metrics-collect: the caught-error rate
  // Wall time is log metadata, never game state, so the injectable game clock does not apply here.
  sink({ ...fields, level, event, time: new Date().toISOString() });
}

export function logError(event: LogEvent, err: unknown, fields: Record<string, unknown> = {}): void {
  log("error", event, { ...fields, ...errorFields(err) });
}
