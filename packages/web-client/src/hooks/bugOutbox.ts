/**
 * SYS-platform-beta/bug-report-offline: bug reports written while the game socket was down. They wait in this browser
 * (one list per account) and go out, one at a time, when a game socket opens again. Every storage access is guarded:
 * storage can be missing or blocked, and the report is then simply not kept.
 */
import { parseServerMessage } from "@lazarus/protocol/serverMessage";

export interface QueuedBugReport {
  text: string;
  /** The same `client` block a live report carries, captured when the player pressed Send. */
  client: Record<string, unknown>;
  /** ISO time, the player's clock. */
  writtenAt: string;
  /** Times the server refused it (a rate limit, say); it is dropped after OUTBOX_TRIES. */
  tries?: number;
}

/** The most reports kept per account; the oldest drop first. */
// cap: budget 5 unsent reports kept per account in localStorage (about 5 MB, a report is under 15 KiB), oldest dropped first; owner may raise
export const OUTBOX_MAX = 5;
/** A report the server refuses this many times is given up on. */
// cap: engineering send retries per report
export const OUTBOX_TRIES = 3;

const keyFor = (account: string): string => `bugOutbox:${account.toLowerCase()}`;
type StorageGetter = () => Storage;
const local: StorageGetter = () => localStorage;

export function loadOutbox(account: string, storage: StorageGetter = local): QueuedBugReport[] {
  try {
    const raw = storage().getItem(keyFor(account));
    const v = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(v)) return [];
    return v.filter((r): r is QueuedBugReport =>
      !!r && typeof r.text === "string" && typeof r.writtenAt === "string" && !!r.client && typeof r.client === "object").slice(-OUTBOX_MAX);
  } catch {
    return [];
  }
}

function save(account: string, list: QueuedBugReport[], storage: StorageGetter): boolean {
  try {
    if (list.length === 0) storage().removeItem(keyFor(account));
    else storage().setItem(keyFor(account), JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

/** Keep a report for later. False when the browser would not store it. */
export function enqueueBugReport(account: string, report: QueuedBugReport, storage: StorageGetter = local): boolean {
  return save(account, [...loadOutbox(account, storage), report].slice(-OUTBOX_MAX), storage);
}

/** Take the first report off the list (it was filed, or given up on). */
export function removeFirstQueued(account: string, storage: StorageGetter = local): void {
  save(account, loadOutbox(account, storage).slice(1), storage);
}

/** The server refused the first report: count it, or drop it when it has had its tries. */
export function noteQueuedRefused(account: string, storage: StorageGetter = local): void {
  const [first, ...rest] = loadOutbox(account, storage);
  if (!first) return;
  const tries = (first.tries ?? 0) + 1;
  save(account, tries >= OUTBOX_TRIES ? rest : [{ ...first, tries }, ...rest], storage);
}

let refSeq = 0;
/** A tag for one send; the server echoes it in the ack so the outbox flush and the live modal never take each other's answer. */
export const newBugRef = (): string => `br-${Date.now().toString(36)}-${(refSeq++).toString(36)}`;
/** True when an ack answers the send tagged `ref`. An ack with no ref (a server that does not echo it) matches any. */
export const ackIsFor = (msg: { ref?: unknown }, ref: string): boolean => msg.ref === undefined || msg.ref === ref;

/**
 * SYS-platform-beta/bug-report-frame-over-max-payload: the server closes the game socket (1009) on a client frame over its
 * limit (engine `DEFAULT_RATE_LIMITS.maxPayloadBytes`, 16 KiB), which drops the player. A report is kept under this budget
 * (1 KiB of headroom): the oldest terminal lines go first, then the player's text is cut at its end. The engine keeps 400
 * characters a line, so a longer line is cut here before it is ever counted.
 */
export const BUG_FRAME_BUDGET = 15 * 1024;
// cap: source packages/engine/src/platform/bugReports.ts:104 the server keeps 400 characters of each client line
const LINE_MAX = 400;
const utf8Bytes = (s: string): number => new TextEncoder().encode(s).length;

/** The `bugReport` frame for `text` and `client`, its UTF-8 size within `budget`. */
export function bugReportFrame(text: string, client: Record<string, unknown>, ref?: string, budget = BUG_FRAME_BUDGET): string {
  const allLines = Array.isArray(client.recentLines) ? client.recentLines.map((l) => String(l).slice(0, LINE_MAX)) : undefined;
  const frame = (t: string, lines: string[] | undefined) =>
    JSON.stringify({ type: "bugReport", ref, text: t, client: lines === undefined ? client : { ...client, recentLines: lines } });
  let out = frame(text, allLines);
  if (utf8Bytes(out) <= budget) return out;
  if (allLines && allLines.length > 0) {
    // Keep the newest lines that fit: the most lines n with frame(newest n) within budget (n = 0 always tried below).
    let lo = 0, hi = allLines.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (utf8Bytes(frame(text, allLines.slice(allLines.length - mid))) <= budget) lo = mid; else hi = mid - 1;
    }
    out = frame(text, allLines.slice(allLines.length - lo));
    if (utf8Bytes(out) <= budget) return out;
  }
  // Even with no lines it is over: cut the text by whole characters (never half a surrogate pair).
  const chars = Array.from(text);
  const lines = allLines === undefined ? undefined : [];
  let lo = 0, hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (utf8Bytes(frame(chars.slice(0, mid).join(""), lines)) <= budget) lo = mid; else hi = mid - 1;
  }
  return frame(chars.slice(0, lo).join(""), lines);
}

/** The message a queued report is sent as: the live shape plus when it was written. */
export function queuedMessage(r: QueuedBugReport, ref?: string): string {
  return bugReportFrame(r.text, { ...r.client, queued: true, writtenAt: r.writtenAt }, ref);
}

export interface FlushResult { sent: number; kept: number }

/**
 * Send the saved reports in order over an open socket. A report leaves the list only after an ok `bugReportAck`. A refusal
 * stops the run (the rest would be refused too) and leaves it for the next connection; the socket closing does the same.
 */
export function flushOutbox(ws: WebSocket, account: string, storage: StorageGetter = local, timeoutMs = 15000): Promise<FlushResult> {
  return new Promise((resolve) => {
    let sent = 0;
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ref = "";
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      ws.removeEventListener("message", onMessage);
      ws.removeEventListener("close", finish);
      resolve({ sent, kept: loadOutbox(account, storage).length });
    };
    const next = () => {
      const first = loadOutbox(account, storage)[0];
      if (!first || ws.readyState !== WebSocket.OPEN) return finish();
      ref = newBugRef();
      ws.send(queuedMessage(first, ref));
      clearTimeout(timer);
      timer = setTimeout(finish, timeoutMs);
    };
    const onMessage = (event: MessageEvent) => {
      if (typeof event.data !== "string" || !event.data.includes('"bugReportAck"')) return;
      try {
        const msg = parseServerMessage(event.data);
        if (msg?.type !== "bugReportAck" || !ackIsFor(msg, ref)) return;
        if (msg.ok) {
          removeFirstQueued(account, storage);
          sent++;
          next();
        } else {
          noteQueuedRefused(account, storage);
          finish();
        }
      } catch { /* not for us */ }
    };
    ws.addEventListener("message", onMessage);
    ws.addEventListener("close", finish);
    next();
  });
}

/** What the player is told once saved reports have gone out. */
export const sentNoticeText = (n: number): string =>
  n === 1 ? "Saved bug report sent. Thank you." : `${n} saved bug reports sent. Thank you.`;
