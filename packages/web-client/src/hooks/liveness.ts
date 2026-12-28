// SYS-platform-beta/ws-app-heartbeat, ws-silent-resume, ws-drop-diagnostics (mmud/docs/ideas/vps-drop-heartbeat.md).
// A proxy can reset the game socket without either end hearing a close: the server beats every 10 s (engine net/heartbeat.ts),
// so a signed-in socket that stays silent for LIVENESS_DEAD_MS while the page is visible is dead. A drop (silent, or an
// unexpected close) resumes on its own with the saved token after a random wait, backing off; the Connection lost card shows
// only once the tries run out. Host plumbing, no game effect (ADR-0021).

/** The engine's beat frame, exactly (net/heartbeat.ts `BEAT_FRAME`). */
export const BEAT_FRAME = '{"type":"beat"}';
/** The beat that asks the page to answer, exactly (protocol `BEAT_ASK_FRAME`, SYS-platform-beta/frozen-tab-locks-character). */
export const BEAT_ASK_FRAME = '{"type":"beat","ask":true}';
/** The server's answer to this page's own beat, exactly (protocol `BEAT_ANSWER_FRAME`, SYS-platform-beta/ws-page-answered-beat). */
export const BEAT_ANSWER_FRAME = '{"type":"beat","re":true}';

/**
 * What a frame that is a beat gets: the page's own beat for one that asks (a sign-in elsewhere met this page), nothing for an
 * ordinary one; undefined for any other frame. Answered from the socket's message handler, never a timer: a background tab's
 * timers are throttled, its messages are not. A frozen page cannot answer, and that is the point.
 */
export function beatReply(text: string | null): string | null | undefined {
  return text === BEAT_ASK_FRAME ? BEAT_FRAME : text === BEAT_FRAME || text === BEAT_ANSWER_FRAME ? null : undefined;
}
/** No frame for this long, judged while visible = the link is dead (2.5 beats). */
// cap: internal 2.5 beats of the engine's 10 s heartbeat
export const LIVENESS_DEAD_MS = 25_000;
/** How often the page looks. */
// cap: engineering liveness poll
export const LIVENESS_CHECK_MS = 2_500;
/**
 * The first try after a herd drop (1001 a proxy going away, 1012 a restart: everyone at once) waits a random 0..this, so the
 * server does not get one burst.
 */
// cap: engineering resume jitter
export const RESUME_JITTER_MS = 5_000;
/**
 * The first try after a lone drop (1006, or a silent link) waits only 0..this (SYS-platform-beta/ws-resume-fast-first-try):
 * the character is held uncontrolled meanwhile. An edge reset can still drop many at once; the server's sign-in rate limits
 * and auth queue cap take that.
 */
// cap: engineering fast resume jitter
export const RESUME_FAST_JITTER_MS = 500;
/**
 * Then each failed try waits the next of these, and the last one again (the late tries) for as long as the drop's span lasts
 * (`RESUME_SPAN_MS`). SYS-platform-beta/ws-page-late-tries: the wait stops growing at 3 s. The span ends the tries by time, so
 * a longer wait buys no fewer of them where it matters; it only leaves the character held uncontrolled for longer after the
 * link is back (measured: back 7 to 8 s behind the link with an 8 s wait).
 */
// cap: internal the last step, 3 s: with RESUME_LATE_JITTER_MS a page is back at most 4 s after the link returns (under 2 s on average) for ~83 tries a second from 250 dropped pages, each a refused open while the link is down
export const RESUME_BACKOFF_MS: readonly number[] = [1_000, 2_000, 3_000];
/**
 * Each late try waits up to this much less or more than the last step (2 to 4 s), so the pages one outage dropped drift apart
 * and do not all try in the same instant: their first tries sit within RESUME_FAST_JITTER_MS of each other and a fixed wait
 * would keep them there. Either side of the step, not on top of it: a second added only (3 to 4 s) spread 250 pages too
 * slowly, 170 tries in the worst second of a 30 s outage against 95 this way (liveness.test.ts, seeded).
 */
// cap: engineering late resume jitter: a second either side of the 3 s step keeps the worst wait at 4 s and the mean at 3 s
export const RESUME_LATE_JITTER_MS = 1_000;
/**
 * SYS-platform-beta/client-visible-outage-needs-click (I16): once the tries run out (the Connection lost card), a visible page
 * still tries again this often on its own, so a link that comes back after a long outage rejoins with no click. A hidden page
 * parks the slow try until it is seen again (parkWhileHidden's reason: no background re-entries for hours). The card's
 * Reconnect is still there to try at once.
 */
// cap: engineering slow resume spacing
export const RESUME_SLOW_MS = 30_000;
/**
 * SYS-platform-beta/client-online-event-faster-resume: the first slow tries come closer together, so a host that restarts, or a
 * network that returns without the browser saying so, is found within 10 s for the outage's first two minutes, not 30.
 */
// cap: engineering early slow resume spacing
export const RESUME_SLOW_EARLY_MS = 10_000;
// cap: engineering 12 tries of 10 s: the first two minutes
export const RESUME_SLOW_EARLY_TRIES = 12;
/** The wait before slow try `n` (0 = the first). */
export function slowDelay(n: number): number {
  return n < RESUME_SLOW_EARLY_TRIES ? RESUME_SLOW_EARLY_MS : RESUME_SLOW_MS;
}
/**
 * After a restart (1012, SYS-platform-beta/ws-resume-after-restart) the tries go on for about a minute and a half: no character
 * is held (the engine saved and logged everyone off), so the token signs back in and re-enters once the engine is up.
 * These waits keep growing to 15 s (ws-page-late-tries looked): nobody is in the game uncontrolled while they run, every page
 * on the server is in the crowd, and what they reach is an engine still starting, the worst moment for a burst of sign-ins.
 */
export const RESTART_BACKOFF_MS: readonly number[] = [2_000, 4_000, 8_000, 15_000, 15_000, 15_000, 15_000, 15_000];

/** How a drop's tries are paced: a lone link (`drop`), everyone through one proxy (`herd`), or an engine restart. */
export type ResumePace = "drop" | "herd" | "restart";

/**
 * SYS-platform-beta/ws-page-retry-by-time: how long a drop's tries go on, counted from the moment the link was judged dead
 * (the socket closed, or the page ended a silent one), before the Connection lost card. A span of time, not a count of tries:
 * since ws-page-resume-on-silence the tries of a silent link begin ~6 s after the drop, not 25 s, and five tries then ended
 * at ~21 s, so a 30 s outage reached the card where it used to show Reconnecting throughout.
 */
// cap: internal no sooner than the old path gave up: the 25 s silence rule (LIVENESS_DEAD_MS) + its tries' waits then, 1+2+4+8 s; covers the engine's 30 s reconnect hold
export const RESUME_SPAN_MS = 40_000;
// cap: internal the restart pace's old span: its 5 s jitter + the sum of RESTART_BACKOFF_MS
export const RESTART_SPAN_MS = 94_000;
/** The span of `pace`. */
export function resumeSpan(pace: ResumePace): number {
  return pace === "restart" ? RESTART_SPAN_MS : RESUME_SPAN_MS;
}
/**
 * The time a drop has spent trying, after one more step: `sinceLast` is the clock time since the step before, `lastWait` the
 * wait that step set. One step is never worth more than its wait plus a whole try (open, then answer: RESUME_TRY_DEADLINE_MS
 * each), so a page frozen in the background, or a laptop asleep, does not wake with its span used up and no try made.
 */
export function resumeSpent(spent: number, sinceLast: number, lastWait: number): number {
  return spent + Math.max(0, Math.min(sinceLast, lastWait + 2 * RESUME_TRY_DEADLINE_MS));
}

/**
 * SYS-platform-beta/ws-resume-try-deadline: a resume try must open within this, and once its `resume` is sent, hear `session`
 * (or a refusal) within this again; else it is closed and counted as failed, so the next try runs and the Connection lost card
 * shows when the tries run out. The liveness check above runs only on a signed-in socket, so a try stuck connecting, or open
 * and silent, used to leave the page on "Reconnecting…" for good. The engine's slowest answer is the 3 s duplicate probe.
 */
// cap: internal the engine's slowest answer is a 3 s duplicate probe
export const RESUME_TRY_DEADLINE_MS = 8_000;

/**
 * SYS-platform-beta/ws-resume-hide-reconnecting-4s (owner s470): the game view keeps "Reconnecting…" hidden for this long after
 * a drop; most resumes finish in about a second, so a quick one is never seen. A resume still going after it shows the screen.
 * The Connection lost card is never held back.
 */
// cap: owner s470 ws-resume-hide-reconnecting-4s
export const RECONNECTING_SHOW_AFTER_MS = 4_000;

/**
 * Whether a page coming back into view runs the pending resume try at once instead of waiting out its timer (a background
 * tab's timers are throttled or frozen: s470 sykosis sat on "Reconnecting…" until the tab was brought forward). Only a lone
 * drop: a herd or restart keeps its jitter so the server does not get one burst.
 */
export function resumeNowOnView(pace: ResumePace, timerPending: boolean): boolean {
  return timerPending && pace === "drop";
}

/**
 * client-online-event-faster-resume: whether the browser's `online` runs the waiting try at once. A lone drop's, or any slow one
 * (the page was cut off, so it is not one of a crowd coming back together); a herd or restart still in its spread-out tries waits.
 */
export function resumeNowOnline(pace: ResumePace, timerPending: boolean, slow: boolean): boolean {
  return timerPending && (slow || pace === "drop");
}

/**
 * SYS-platform-beta/link-drop-hidden-retry (owner pick s772): a hidden tab keeps trying on the drop's normal schedule for this
 * long after the drop, so it covers the engine's 30 s reconnect hold (D-027 `RECONNECT`) plus the gap between the page and the
 * server noticing the drop. A link-dead character is held fightable for those 30 s; a tab that parked after one try lost one.
 */
// cap: owner s772 covers the engine's 30 s reconnect hold
export const HIDDEN_RETRY_WINDOW_MS = 40_000;
/**
 * SYS-platform-beta/vps-engine-cpu-episodes: a background tab whose socket keeps dying (Safari suspends it; the server's
 * keepalive closes it) must not re-enter every 15-20 s for hours. A drop less than this after a resume that got in while
 * hidden parks at once; at most one hidden re-entry per this long.
 */
// cap: measured vps-engine-cpu-episodes incident in docs/streams/U.md
export const HIDDEN_RELOOP_MS = 300_000;

/**
 * Whether a resume try waits for the page to come back into view. Visible: never. Hidden: once the drop is older than
 * HIDDEN_RETRY_WINDOW_MS, or at once when a hidden resume got in less than HIDDEN_RELOOP_MS before this drop (`hiddenResumeAt`,
 * null = none in this hidden spell).
 */
export function parkWhileHidden(hidden: boolean, now: number, dropAt: number, hiddenResumeAt: number | null): boolean {
  if (!hidden) return false;
  if (hiddenResumeAt !== null && dropAt - hiddenResumeAt < HIDDEN_RELOOP_MS) return true;
  return now - dropAt >= HIDDEN_RETRY_WINDOW_MS;
}

/** The pace for a drop by its close code (0 = the page judged the link silent). */
export function resumePace(code: number): ResumePace {
  if (code === 1012) return "restart";
  if (code === 1001) return "herd";
  return "drop";
}

/**
 * SYS-platform-beta/ws-liveness-page-freeze: the liveness timer running this much later than its LIVENESS_CHECK_MS means the
 * page was frozen (a visible Safari/Firefox tab stopped for minutes, s830 sykosis `timerAgoMs` 226 s with `hidden:false`).
 * On the thaw the timer can run before the socket's queued frames are delivered, so a stale last frame proves nothing yet.
 */
// cap: engineering 2 liveness polls: one late poll is ordinary jank, a whole missed poll is a frozen page
export const LIVENESS_LATE_MS = 2 * LIVENESS_CHECK_MS;

/**
 * The page's wake mark after a liveness run at `now` whose previous run was at `timerAt` (0 = none yet): a late run marks a
 * wake at `now`, so silence counts from there (like a return to view) and the queued frames land before anything is judged.
 * A late run renews an earlier wake (`prevWake`, 0 = none) only once a frame has come since it: a page whose timer always
 * runs late still judges a dead link one window after the wake that followed its last frame.
 */
export function wakeMark(now: number, timerAt: number, prevWake: number, lastFrameAt: number): number {
  const late = timerAt > 0 && now - timerAt > LIVENESS_LATE_MS;
  return late && (prevWake === 0 || lastFrameAt >= prevWake) ? now : prevWake;
}

/**
 * Ms the link has been silent as the page can judge it: from the last frame, the page's last return to view or its last wake
 * from a freeze (`wokeAt`, wakeMark), whichever is later (a hidden page's timers are throttled and a suspended or frozen one
 * hears nothing, so that time never counts).
 */
export function silentMs(now: number, lastFrameAt: number, visibleSince: number, wokeAt = 0): number {
  return now - Math.max(lastFrameAt, visibleSince, wokeAt);
}

/** True when a visible page has heard nothing for the liveness window. */
export function linkDead(now: number, lastFrameAt: number, visibleSince: number, visible: boolean, wokeAt = 0): boolean {
  return visible && silentMs(now, lastFrameAt, visibleSince, wokeAt) >= LIVENESS_DEAD_MS;
}

/** No frame for this long = the link is quiet (just over one 10 s beat): the runners hold (client-travel-stops-on-silent-drop). */
// cap: engineering quiet link window
export const LINK_QUIET_MS = 12_000;

/**
 * Whether the runners should hold (automation `LinkHold`): no signed-in game socket (`live` false: cut, closed or resuming), or
 * one that has heard no frame for LINK_QUIET_MS. Hidden or not: a socket hears the beat while hidden, so frame age alone is fair.
 */
export function linkQuiet(now: number, lastFrameAt: number, live: boolean): boolean {
  return !live || now - lastFrameAt > LINK_QUIET_MS;
}

/**
 * The wait before resume try `attempt` (0 = the first), or null when the drop's span is used up (ws-page-retry-by-time).
 * `rand` is in [0, 1), the caller's own draw; `spentMs` is the time the drop has spent trying (`resumeSpent`). A late try of
 * a drop or a herd adds its jitter (`RESUME_LATE_JITTER_MS`). The last wait is cut to end at the span, so the final try runs
 * there and the card never shows sooner.
 */
export function resumeDelay(attempt: number, rand: number, pace: ResumePace = "drop", spentMs = 0): number | null {
  if (attempt === 0) return Math.floor(rand * (pace === "drop" ? RESUME_FAST_JITTER_MS : RESUME_JITTER_MS));
  const left = resumeSpan(pace) - spentMs;
  if (left <= 0) return null;
  const steps = pace === "restart" ? RESTART_BACKOFF_MS : RESUME_BACKOFF_MS;
  const late = pace !== "restart" && attempt >= steps.length;
  return Math.min(steps[Math.min(attempt, steps.length) - 1]! + (late ? Math.floor((2 * rand - 1) * RESUME_LATE_JITTER_MS) : 0), left);
}

/** The engine's `ClientDropReport` (net/protocol.ts). */
export interface DropReport extends DropAges {
  kind: "silent" | "close" | "error" | "stall"; agoMs: number; code: number; attempts: number; hidden: boolean;
  /** reconnect-spinner-stuck-safari (s556): tries the deadline ended (never opened, or no answer); absent when none. */
  stalls?: number;
  /** reconnect-spinner-stuck-safari (s556): tries parked while the page was hidden; absent when none. */
  parks?: number;
}

/**
 * SYS-platform-beta/reconnect-spinner-stuck-safari (s556): which game sockets the try deadline guards. Every drop's try, and
 * every entering socket that resumes with the stored token (the first one after a page load, a manual Reconnect): a Safari
 * socket can sit in CONNECTING with no close, and with no deadline "Reconnecting…" stayed up for good. A password sign-in is
 * left alone (a second `create` after a slow first one would be refused as a taken name).
 */
export function triesDeadline(enter: boolean, resuming: boolean, attempt: number): boolean {
  return enter && (attempt > 0 || resuming);
}

/**
 * SYS-platform-beta/ws-drop-client-timeline (s476): the page's own timeline at the moment it saw the drop, so the server log
 * tells a frozen tab (its timer stopped: a long `timerAgoMs`) from a dead network seen live. Each in ms.
 */
export interface DropAges {
  /** Since the socket's last frame. */
  frameAgoMs?: number;
  /** Since the page last went hidden or visible (or since the page loaded). */
  viewAgoMs?: number;
  /** Since the page's own liveness timer last ran. */
  timerAgoMs?: number;
}

/** The page clock's marks the ages are read from: the last frame, the last visibility change, the last liveness check. */
export interface PageMarks { frameAt: number; viewAt: number; timerAt: number }

/** The ages at `now` (a mark of 0 is unknown and left out). */
export function dropAges(now: number, m: PageMarks): DropAges {
  const age = (at: number) => (at > 0 ? Math.max(0, now - at) : undefined);
  const out: DropAges = {};
  const f = age(m.frameAt), v = age(m.viewAt), t = age(m.timerAt);
  if (f !== undefined) out.frameAgoMs = f;
  if (v !== undefined) out.viewAgoMs = v;
  if (t !== undefined) out.timerAgoMs = t;
  return out;
}

/** A drop as kept until the resume that follows it succeeds: `at` is the page's clock. */
export interface PendingDrop extends DropAges { kind: DropReport["kind"]; at: number; code: number; attempts: number; hidden: boolean; stalls?: number; parks?: number }

const DROP_KEY = "wsDrop";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function store(): Store | null {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
}

type Slot = number | undefined;
const slotKey = (slot: Slot): string => (slot === undefined ? "new" : String(slot));

function asDrop(d: Partial<PendingDrop> | null | undefined): PendingDrop | null {
  if (!d || typeof d !== "object") return null;
  if ((d.kind !== "silent" && d.kind !== "close" && d.kind !== "error" && d.kind !== "stall") || typeof d.at !== "number") return null;
  const out: PendingDrop = { kind: d.kind, at: d.at, code: Number(d.code) || 0, attempts: Number(d.attempts) || 0, hidden: d.hidden === true };
  for (const k of ["frameAgoMs", "viewAgoMs", "timerAgoMs"] as const) if (typeof d[k] === "number") out[k] = d[k];
  for (const k of ["stalls", "parks"] as const) if (typeof d[k] === "number" && d[k]! > 0) out[k] = d[k];
  return out;
}

/**
 * The kept drops, by the slot each link was playing ("new" for none). SYS-platform-beta/ws-drop-report-per-character: several
 * characters are open in one tab, and one record for the tab rode whichever character resumed first. An older page's single
 * record, or a damaged entry, reads as none.
 */
function readDrops(s: Store | null): Record<string, PendingDrop> {
  const out: Record<string, PendingDrop> = {};
  try {
    const raw = s?.getItem(DROP_KEY);
    const all = raw ? (JSON.parse(raw) as Record<string, Partial<PendingDrop>>) : null;
    if (all && typeof all === "object" && !Array.isArray(all)) for (const [k, v] of Object.entries(all)) {
      const d = asDrop(v);
      if (d) out[k] = d;
    }
  } catch { /* damaged or storage off: none */ }
  return out;
}

function writeDrops(all: Record<string, PendingDrop>, s: Store): void {
  if (Object.keys(all).length > 0) s.setItem(DROP_KEY, JSON.stringify(all));
  else s.removeItem(DROP_KEY);
}

function readDrop(slot: Slot, s: Store | null): PendingDrop | null {
  const all = readDrops(s);
  return Object.hasOwn(all, slotKey(slot)) ? all[slotKey(slot)]! : null;
}

/** Changes the drop kept for `slot`, when there is one. */
function bumpDrop(slot: Slot, s: Store | null, change: (d: PendingDrop) => PendingDrop): void {
  if (!s) return;
  const all = readDrops(s);
  const key = slotKey(slot);
  if (!Object.hasOwn(all, key)) return;
  try {
    writeDrops({ ...all, [key]: change(all[key]!) }, s);
  } catch { /* storage off */ }
}

/** Keeps the drop of the link playing `slot` (the first one wins until that slot's resume reports it: later tries only count up). */
export function noteDrop(drop: Omit<PendingDrop, "attempts">, slot: Slot, s: Store | null = store()): void {
  if (!s) return;
  const all = readDrops(s);
  if (Object.hasOwn(all, slotKey(slot))) return;
  try {
    writeDrops({ ...all, [slotKey(slot)]: { ...drop, attempts: 0 } }, s);
  } catch { /* storage off: the report is only lost */ }
}

/** reconnect-spinner-stuck-safari: one more stalled try or hidden park for the drop kept for `slot`. */
export function countDropEvent(key: "stalls" | "parks", slot: Slot, s: Store | null = store()): void {
  bumpDrop(slot, s, (d) => ({ ...d, [key]: (d[key] ?? 0) + 1 }));
}

/** One more resume try for the drop kept for `slot`. */
export function countResumeTry(slot: Slot, s: Store | null = store()): void {
  bumpDrop(slot, s, (d) => ({ ...d, attempts: d.attempts + 1 }));
}

/** The report for the resume of `slot` about to be sent (the tries before it), or undefined when that slot keeps no drop. */
export function dropReportFor(now: number, slot: Slot, s: Store | null = store()): DropReport | undefined {
  const d = readDrop(slot, s);
  if (!d) return undefined;
  const { at, attempts, ...rest } = d;
  return { ...rest, agoMs: Math.max(0, now - at), attempts: Math.max(0, attempts - 1) };
}

/** A resume of `slot` succeeded: the server has its report. The other slots' drops stay; the key goes with the last one. */
export function clearDrop(slot: Slot, s: Store | null = store()): void {
  if (!s) return;
  try {
    const all = readDrops(s);
    delete all[slotKey(slot)];
    writeDrops(all, s);
  } catch { /* storage off */ }
}

/**
 * Whether a signed-in game socket's close is a drop to resume from: 1006 (no close frame: the network or a proxy), 1001 (a
 * proxy going away), 1012 (a restart). Every close the engine makes on purpose sends a frame with its own code (1000, 1005,
 * 1008, CLOSE_QUIT, CLOSE_TO_LIST): an idle hang-up, a kick or a quit is never undone by a resume.
 */
export function resumesAfterClose(code: number): boolean {
  return code === 1006 || code === 1001 || code === 1012;
}

/**
 * What a game socket's close leads to. `drop`: the signed-in link fell, so note it and resume. `retry`: a resume try never got
 * in, so take the next wait. `settle`: anything else, decided by `stateAfterClose` as before (a quit, a `closing` line, a lobby
 * socket, a first sign-in that failed). `endsPlay`: the sandbox play page's 4404/4401 (closeState.ts `endsPlay`), never resumed.
 * `unreached` (SYS-platform-beta/client-load-while-down-no-retry): a sign-in to the character list (a page load, or the sign-in
 * form) found no server: Game Unreachable shows and the page tries again slowly under it. Never after the server answered
 * (`answered`: a refusal, a code step), and never a password sign-in that went out (`passwordSent`): the server may have taken
 * it, and a second `create` would be refused as a taken name.
 * 1013 counts as no server: the cap on connections from one address turned this one away, which passes in a moment (the list opens
 * several short sockets at once). WebKit reports that close as 1005, which the engine itself only sends a signed-in socket.
 */
export function closeAction(c: { enter: boolean; closing: boolean; authed: boolean; attempt: number; code: number; endsPlay?: boolean; answered?: boolean; passwordSent?: boolean }): "drop" | "retry" | "unreached" | "settle" {
  if (c.closing || c.endsPlay) return "settle";
  if (!c.enter) return !c.authed && !c.answered && !c.passwordSent && (resumesAfterClose(c.code) || c.code === 1013 || c.code === 1005) ? "unreached" : "settle";
  if (c.authed) return resumesAfterClose(c.code) ? "drop" : "settle";
  return c.attempt > 0 ? "retry" : "settle";
}
