import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { inWindow, readLine, type LogWindow } from "./logRange.js";
import type { CliResult } from "./adminConsoleHost.js";

/** The Logs card's sources: the game server (`runner.logs`) and the two host log files. */
export const LOG_SOURCES = ["game", "watchdog", "console"] as const;
export type LogSource = (typeof LOG_SOURCES)[number];
const LOG_TAIL_BYTES = 2 * 1024 * 1024;

/** The last `n` lines of a log file, reading at most its last 2 MB. A missing file is a plain-language error. */
/** How far back an "Earlier" read looks in a host log file. */
const LOG_EARLIER_BYTES = 16 * 1024 * 1024;

/** The time a log line carries (a JSON line's `time`), or undefined for a plain line. */
function lineTime(line: string): number | undefined {
  if (!line.startsWith("{")) return undefined;
  try {
    const t = (JSON.parse(line) as { time?: unknown }).time;
    const ms = typeof t === "string" ? Date.parse(t) : NaN;
    return Number.isNaN(ms) ? undefined : ms;
  } catch { return undefined; }
}

export const NO_FILE = (path: string) => `There is no log file at ${path} yet. The service writes it once it runs.`;
/** Dropped connections (console-drop-list-reach): the newest matching lines kept; the page shows 50 drops. */
// cap: input dropped-line count in a console request
export const DROP_LINES_MAX = 2000;
/** A keepalive drop (`socket_close`, side `server:keepalive`) or a page's own drop report (`client_drop`). */
export const isDropLine = (line: string): boolean =>
  (line.includes('"socket_close"') && line.includes('"server:keepalive"')) || line.includes('"client_drop"');
export const NO_HOST_LOGS = "This console has no host log files to show.";

/** The lines of `text` written at or after `from` (a plain line goes with the line above; one with no time above is dropped). */
export function trimFrom(text: string, from: Date): string {
  let carry: number | undefined;
  const w: LogWindow = { from };
  const kept = text.split("\n").filter((raw) => {
    if (!raw) return false;
    const l = readLine(raw, carry);
    carry = l.time;
    return inWindow(l, w);
  });
  return kept.length ? `${kept.join("\n")}\n` : "";
}

/** The last `n` lines of a log file; with `until`, the last `n` written before it (a plain line goes with the line above). `from` drops older ones. */
export function tailLines(path: string, n: number, until?: Date, from?: Date): CliResult {
  let fd: number;
  try { fd = openSync(path, "r"); } catch {
    return { code: 1, stdout: "", stderr: NO_FILE(path) };
  }
  try {
    const size = fstatSync(fd).size;
    const len = Math.min(size, until ? LOG_EARLIER_BYTES : LOG_TAIL_BYTES);
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, size - len);
    let lines = buf.toString("utf8").split("\n");
    if (len < size) lines = lines.slice(1); // the first line was cut by the 2 MB window
    if (lines.at(-1) === "") lines.pop();
    if (until) {
      let keep = true;
      lines = lines.filter((l) => { const t = lineTime(l); if (t !== undefined) keep = t < until.getTime(); return keep; });
    }
    const stdout = lines.slice(-n).join("\n") + (lines.length ? "\n" : "");
    return { code: 0, stdout: from ? trimFrom(stdout, from) : stdout, stderr: "" };
  } finally { closeSync(fd); }
}
