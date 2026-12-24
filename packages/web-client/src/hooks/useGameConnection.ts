import { useEffect, useRef, useState, useCallback } from "react";
import { WS_URL } from "../config.js";
import { EMBEDDED } from "../embedded/embedded.js";
import { clearSession, loadSession, saveSession } from "../auth/session.js";
import { bindKept, forgetKept, keepWanted } from "../auth/keptSignIn.js";
import { saveCodeStep } from "../auth/codeStep.js";
import { signInStep, type ServerReply } from "./signInStep.js";
import { clearChallenge, deviceKeyFor, noteChallenge, saveDeviceKey } from "../auth/deviceKey.js";
import { acquireTokenLock } from "../auth/tokenLock.js";
import { isExpiredText } from "./expiredReplies.js";
import type { LinkStateMessage } from "@lazarus/protocol/messages";
import { parseServerMessage } from "@lazarus/protocol/serverMessage";
import { returnResumeToken, turnstileFields, turnstileForResume } from "../auth/turnstile.js";
import { CONNECTION_CLOSED, CONNECTION_FAILED, REQUEST_REFUSED } from "./connectionText.js";
import { keepLeftPoint, takeLeftPoint, trackReplayPoint, type ReplayPoint } from "../stream/replayPoint.js";
import { GraceEntry } from "./graceEntry.js";
import { BUSY_TRIES, busyDelay, turnedAway } from "./socketTurns.js";
import { ASK_FRAME, LinkWatch, WATCH_MS, sameMachine } from "./linkWatch.js";
import { lastLineAt } from "../stream/lines.js";
import { keepFrame } from "./messageBuffer.js";
import { beatReply, BEAT_ANSWER_FRAME, BEAT_FRAME, LIVENESS_CHECK_MS, slowDelay, resumeNowOnline, RESUME_TRY_DEADLINE_MS, resumeSpent, clearDrop, closeAction, countDropEvent, triesDeadline, resumeNowOnView, parkWhileHidden, countResumeTry, dropAges, dropReportFor, linkDead, linkQuiet, noteDrop, resumeDelay, resumePace, wakeMark, type ResumePace } from "./liveness.js";
import { endsPlay, stateAfterClose } from "./closeState.js";
import { type ConnectionState, type CharacterList, type EmailStatus, type LobbyReason, type ConnectionCredentials } from "./connectionTypes.js";
import { heldHash, asText, toList, parsePending, lobbyExchange } from "./lobbyExchange.js";

/** Re-reads of the picker list on focus are at least this far apart (`focus` and `visibilitychange` come together). */
// cap: internal focus and visibilitychange fire together; 2000 ms apart is one refresh
const LIST_REFRESH_MIN_MS = 2000;
/** The edge's link frames (net/protocol.ts `LinkStateMessage`) start with this; the engine never sends one. */
const LINK_FRAME_PREFIX = '{"type":"link"';
/** The engine's `done` count (protocol `DoneMessage`): it answers this socket's lines. */
const DONE_LEAD = '{"type":"done"';
/**
 * While a character's autopilot run is still going, the picker re-reads the list this often (in view only), so its While
 * you were away card turns into the run's report when the run ends (`SYS-platform-beta/autopilot-away-card-stale`, s481).
 */
// cap: engineering running list refresh poll
export const LIST_RUNNING_REFRESH_MS = 30_000;

export { SESSION_EXPIRED_TEXT } from "./expiredReplies.js";

export { type ConnectionState, type CharacterSummary, type CharacterList, type EmailStatus, type EmailPending, type RequestKind, type AccountAck, type AccountDevice, type AccountInfo, type PlayerRequestItem, type AccountReply, type LobbyReason, type RealmView, type ToptenRow, type GangRow, type WhoRow, type RealmRows, type RealmListRows, type RealmViewReply, type ConnectionCredentials } from "./connectionTypes.js";
export { parsePending, lobbyExchange, realmView } from "./lobbyExchange.js";

export { CLOSE_QUIT, CLOSE_TO_LIST, stateAfterClose } from "./closeState.js";

/**
 * The game socket. On (re)connect it sends `resume` with the stored session token, else `auth`
 * with the in-memory password, else asks the page to sign in again. Each `session` message
 * (SYS-platform-beta/session-token) replaces the stored token and is consumed here, never
 * forwarded as narrative; the first one also drops the in-memory password.
 *
 * Signing in lands in the lobby (`enter: false`: the server issues the token and closes); `enterGame`
 * then resumes into the game. A completed quit (close code `CLOSE_QUIT`) returns to the lobby; any
 * other close is a drop, and Reconnect goes straight back into the game.
 */
/**
 * `initial`: a character view (companions.md §8) starts by entering `slot` on its own socket; the shell's connection starts
 * with the lobby sign-in.
 */
export function useGameConnection(username: string | null, authMode: string | null, creds: ConnectionCredentials, initial?: { enter: true; slot?: number; offlineAck?: boolean; returning?: boolean }) {
  const [state, setState] = useState<ConnectionState>({ status: "idle" });
  /** client-dead-link-lines-lost (linkWatch.ts): the game socket is open but nothing comes back: no line is taken meanwhile. */
  const [linkHeld, setLinkHeld] = useState(false);
  const watchRef = useRef<LinkWatch | null>(null);
  const [connectKey, setConnectKey] = useState(0);
  const wsRef = useRef<WebSocket | null>(null);
  const messageBufferRef = useRef<MessageEvent[]>([]);
  /** C3.1: the socket whose buffer is cleared when the stream tap detaches from it (a restart's up:false; tapDetached). */
  const clearAtDetachRef = useRef<WebSocket | null>(null);
  const authedRef = useRef(false);
  // Whether the next connection enters the game or only signs in (the lobby). A ref: it is set together with connectKey.
  const enterRef = useRef(initial?.enter ?? false);
  // The 1-based slot the next entering connection asks for; absent = the server's first character.
  const slotRef = useRef<number | undefined>(initial?.slot);
  // The next entering connection says the player saw the offline card (`offlineAck`); a plain reconnect never does.
  const ackRef = useRef(initial?.offlineAck === true);
  // The picker's slots, kept while in the lobby; null = not known (cleared on entering, refetched after a quit).
  const [characters, setCharacters] = useState<CharacterList | null>(null);
  const fetchingRef = useRef(false);
  // The last post-game list fetch failed (the picker shows it with Try Again).
  const [listError, setListError] = useState<string | null>(null);
  /** Reads of the character list in a row that got no answer from the server; 0 = none, or refused. */
  const [listDown, setListDown] = useState(0);
  // The recovery code the server sent right after account creation, before `session`: shown once until acknowledged.
  const [recoveryCode, setRecoveryCode] = useState<string | null>(() => creds.getRecoveryCode?.() ?? null);
  // The email pack's `emailStatus` for this sign-in; null when the pack is off (nothing is sent) or not yet heard.
  const [emailStatus, setEmailStatus] = useState<EmailStatus | null>(null);
  // Set once this entering connection has shown the game (or the wizard): an `error` before that is an entry refusal.
  const enteredRef = useRef(false);
  /** reset-world: this view has played a character (a `self` frame named it), and whether it has since the last entry. */
  const playedRef = useRef(false);
  const selfSeenRef = useRef(false);
  /** grace-notice-on-deliberate-enter (graceEntry.ts): whether this entry follows one of the player's, so `graceEnded` is shown. */
  const graceEntryRef = useRef(new GraceEntry(initial?.returning));
  /** The server's reason for hanging up this game session (`closing`, SYS-platform-beta/client-ban-reason-under-dialog). */
  const closingRef = useRef<{ text: string; expired: boolean } | null>(null);
  const credsRef = useRef(creds);
  credsRef.current = creds;
  // SYS-platform-beta/ws-app-heartbeat + ws-silent-resume (hooks/liveness.ts): the page's clock at the game socket's last frame
  // and at the page's last return to view; the resume tries of the current drop and the timer of the next one.
  const lastFrameRef = useRef(0);
  /** SYS-platform-beta/ws-resume-replay-gap (stream/replayPoint.ts): the last numbered frame shown, sent back on a resume. */
  const replayRef = useRef<ReplayPoint | null>(null);
  const visibleSinceRef = useRef(0);
  /** ws-drop-client-timeline: the page's last visibility change (or its load) and its liveness timer's last run (liveness.ts `dropAges`). */
  const viewAtRef = useRef(Date.now());
  const timerAtRef = useRef(0);
  /** ws-liveness-page-freeze: when the liveness timer last ran late (the page woke from a freeze; liveness.ts `wakeMark`). */
  const wokeAtRef = useRef(0);
  const ages = (now: number) => dropAges(now, { frameAt: lastFrameRef.current, viewAt: viewAtRef.current, timerAt: timerAtRef.current });
  /**
   * `slow`: the tries ran out and the Connection lost card shows; a visible page still tries every RESUME_SLOW_MS (I16).
   * `dropAt`: when this drop's tries began; `hiddenResumeAt`: when a resume last got in while hidden, this hidden spell
   * (null once the page is seen). parkWhileHidden reads both (link-drop-hidden-retry).
   * `spent`: the time this drop has spent trying, `stepAt` and `stepWait` its last step (liveness.ts `resumeSpent`,
   * ws-page-retry-by-time): the tries end when `spent` reaches the pace's span, not at a count.
   */
  const retryRef = useRef<{ attempt: number; timer: ReturnType<typeof setTimeout> | null; pace: ResumePace; dropAt: number; hiddenResumeAt: number | null; parked: boolean; slow: boolean; slowTries: number; spent: number; stepAt: number; stepWait: number }>({
    attempt: 0, timer: null, pace: "drop", dropAt: 0, hiddenResumeAt: null, parked: false, slow: false, slowTries: 0, spent: 0, stepAt: 0, stepWait: 0,
  });
  /** client-lobby-socket-burst: tries in a row of a first connection the server had no room for (socketTurns.ts `turnedAway`). */
  const busyRef = useRef(0);
  /** Ends the current drop's tries (a resume got in, a refusal settled it, or the player acted). */
  function stopRetry(): void {
    const r = retryRef.current;
    if (r.timer) clearTimeout(r.timer);
    r.timer = null;
    r.attempt = 0;
    r.pace = "drop";
    r.parked = false;
    r.slow = false;
    r.slowTries = 0;
  }
  /**
   * The next slow try, `slowDelay` from now, under the card that is up: Connection Lost (I16), or Game Unreachable while the
   * character list cannot be reached (SYS-platform-beta/client-load-while-down-no-retry). It repeats the last connection as the
   * card's Reconnect does, so a list try lands on the list and never enters the game. It replaces any try still waiting.
   */
  function trySlowly(): void {
    const r = retryRef.current;
    if (r.timer) clearTimeout(r.timer);
    r.slow = true;
    r.parked = false;
    r.timer = setTimeout(() => {
      r.timer = null;
      // Hidden: parked until the page is seen again (the un-park below runs it then).
      if (document.visibilityState !== "visible") {
        r.parked = true;
        return;
      }
      if (enterRef.current) countResumeTry(slotRef.current); // a list try is no resume of a drop the page still keeps
      setConnectKey((k) => k + 1);
    }, slowDelay(r.slowTries++));
  }
  /** The game socket dropped, or a resume try failed: the next try after its wait, or the Connection lost card when none is left. */
  function resumeLater(): void {
    const r = retryRef.current;
    const now = Date.now();
    if (r.attempt === 0) r.spent = 0;
    else r.spent = resumeSpent(r.spent, now - r.stepAt, r.stepWait);
    r.stepAt = now;
    r.stepWait = 0;
    const wait = r.slow ? null : resumeDelay(r.attempt, Math.random(), r.pace, r.spent);
    if (wait === null) {
      // The tries ran out: the Connection lost card. SYS-platform-beta/client-visible-outage-needs-click (I16): the page goes on
      // trying, slowly, under the card; `attempt` stays above 0, so a slow try that gets in is the drop's resume (the run and
      // the other drivers carry on, ws-resume-keeps-automation) and one that fails comes back here.
      setState({ status: "disconnected" });
      trySlowly();
      return;
    }
    setState({ status: "authenticating" }); // the game view shows "Reconnecting…" over the terminal
    // A background tab keeps trying through the reconnect hold, then waits for the page to be seen (parkWhileHidden).
    if (r.attempt === 0) r.dropAt = now;
    if (parkWhileHidden(document.visibilityState !== "visible", now, r.dropAt, r.hiddenResumeAt)) {
      r.parked = true;
      countDropEvent("parks", slotRef.current);
      return;
    }
    r.attempt += 1;
    r.stepWait = wait;
    countResumeTry(slotRef.current);
    r.timer = setTimeout(() => {
      r.timer = null;
      setConnectKey((k) => k + 1);
    }, wait);
  }
  useEffect(() => {
    const seen = () => {
      viewAtRef.current = Date.now();
      if (document.visibilityState !== "visible") return;
      visibleSinceRef.current = Date.now();
      retryRef.current.hiddenResumeAt = null;
      unpark();
    };
    // reconnect-spinner-stuck-safari (s556): a page restored from the back-forward cache, or an iOS Home Screen app brought
    // back, may show without a visibilitychange; a try parked while hidden then waited for good under "Reconnecting…".
    // `pageshow` and `focus` run the same un-park (the page marks above stay with visibilitychange alone).
    const shown = () => {
      if (document.visibilityState !== "visible") return;
      retryRef.current.hiddenResumeAt = null;
      unpark();
    };
    const unpark = () => {
      const r = retryRef.current;
      // Back in view with a try parked while hidden: run it now (it counts as a try).
      if (r.parked) {
        r.parked = false;
        r.attempt += 1;
        r.stepAt = Date.now(); // the time parked is not time spent trying
        if (enterRef.current) countResumeTry(slotRef.current);
        setConnectKey((k) => k + 1);
        return;
      }
      // Back in view with a resume try waiting on a (throttled) timer: run it now.
      if (!resumeNowOnView(r.pace, r.timer !== null)) return;
      clearTimeout(r.timer!);
      r.timer = null;
      setConnectKey((k) => k + 1);
    };
    // SYS-platform-beta/client-online-event-faster-resume: the browser's own word on the network.
    const offline = () => {
      if (sameMachine(location.hostname) || !watchRef.current?.offline(Date.now())) return;
      setLinkHeld(true);
      if (wsRef.current?.readyState === WebSocket.OPEN) wsRef.current.send(ASK_FRAME);
    };
    const online = () => {
      const ws = wsRef.current;
      if (watchRef.current && ws?.readyState === WebSocket.OPEN) {
        watchRef.current.online(Date.now());
        ws.send(ASK_FRAME);
        return;
      }
      const r = retryRef.current;
      if (!resumeNowOnline(r.pace, r.timer !== null, r.slow)) return;
      clearTimeout(r.timer!);
      r.timer = null;
      if (enterRef.current && r.slow) countResumeTry(slotRef.current);
      setConnectKey((k) => k + 1);
    };
    window.addEventListener("offline", offline);
    window.addEventListener("online", online);
    document.addEventListener("visibilitychange", seen);
    window.addEventListener("pageshow", shown);
    window.addEventListener("focus", shown);
    return () => {
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", online);
      document.removeEventListener("visibilitychange", seen);
      window.removeEventListener("pageshow", shown);
      window.removeEventListener("focus", shown);
      stopRetry();
    };
  }, []);

  useEffect(() => {
    if (!username) {
      setState({ status: "idle" });
      return;
    }

    const enter = enterRef.current;
    const slot = slotRef.current;
    const ack = enter && ackRef.current;
    // SYS-platform-beta/client-enter-after-silent-cut-refused: an Enter (a new character view mounts here, P44 run 1) names the
    // link this tab left dead, so the server takes that session over instead of refusing a second connection
    if (enter && !replayRef.current) replayRef.current = takeLeftPoint(slot);
    let cancelled = false;
    let opened: WebSocket | null = null;
    // A slow try under the Connection lost or Game Unreachable card leaves the card up (no "Reconnecting…" flash every half minute).
    if (!retryRef.current.slow) setState({ status: "authenticating" });
    // The token is spent by this resume: read it inside the lock (tokenLock.ts), release once the next one is stored.
    void acquireTokenLock().then(async (release) => {
      if (cancelled) {
        release();
        return;
      }
      // SYS-platform-beta/turnstile-resume-token-hold (s481): the every-visit Security check runs before the socket opens.
      // Opened first, the socket sat through a person's check, the server's pre-auth deadline closed it at 60 s, and the
      // single-use token was spent on a send that never went.
      const extra = loadSession() ? await turnstileForResume() : {};
      if (cancelled) {
        if (extra.turnstileToken) returnResumeToken();
        release();
        return;
      }
      opened = open(release, extra);
    });
    return () => {
      cancelled = true;
      if (wsRef.current === opened) wsRef.current = null;
      opened?.close();
    };

  function open(release: () => void, extra: { turnstileToken?: string; turnstileUnavailable?: true }): WebSocket | null {
    const token = loadSession();
    const pending = credsRef.current.getCredentials();
    /** The check's token went out with a `resume`; one that never did goes back for the next try. */
    let extraSent = false;
    const giveBack = () => {
      if (!extraSent && extra.turnstileToken) returnResumeToken();
      extraSent = true;
    };
    if (!token && !pending) {
      giveBack();
      release();
      stopRetry();
      setState({ status: "error", message: "Please sign in again.", signInAgain: true });
      return null;
    }
    const resuming = token !== null;
    /** C3: this socket's first message (auth or resume); sent again if the engine restarted before it signed in. */
    let opening: string | null = null;
    /** C3: the edge said the engine is restarting (`link up:false`) while this socket was in the game. */
    let restarting = false;
    /** C3: the engine is back and this socket's resume is out; its `session` reply is a resume (the view keeps its state). */
    let relinking = false;
    let notSent = false;
    // edge-restart-signin-resend: an up:false came before this socket signed in. The engine going down may still answer the
    // sign-in it already took (it finishes those before it exits); that answer then lands while the link is down.
    let downUnsigned = false;

    const ws = new WebSocket(WS_URL);
    ws.binaryType = "arraybuffer";
    wsRef.current = ws;
    messageBufferRef.current = [];
    watchRef.current = null; // the last socket's watch, if its close has not come yet
    setLinkHeld(false);
    clearAtDetachRef.current = null;
    authedRef.current = false;
    enteredRef.current = false;
    selfSeenRef.current = false;
    lastFrameRef.current = Date.now();
    let errored = false;
    /** The server judged this socket's sign-in (or said it is stopped): its close says nothing more (closeAction `answered`). */
    let answered = false;
    let passwordSent = false;
    // SYS-platform-beta/ws-app-heartbeat: a signed-in game socket that hears nothing (not even the 10 s beat) for the liveness
    // window while the page is visible is dead: a proxy reset it and no close will come. Drop it and resume.
    const live = enter ? setInterval(() => {
      if (wsRef.current !== ws || !authedRef.current) return;
      // ws-liveness-page-freeze: a late run is a page waking from a freeze; its queued frames land before silence is judged.
      wokeAtRef.current = wakeMark(Date.now(), timerAtRef.current, wokeAtRef.current, lastFrameRef.current);
      const dead = linkDead(Date.now(), lastFrameRef.current, visibleSinceRef.current, document.visibilityState === "visible", wokeAtRef.current);
      const seenAt = ages(Date.now());
      timerAtRef.current = Date.now();
      if (dead) dropSilent(seenAt);
    }, LIVENESS_CHECK_MS) : undefined;
    const dropSilent = (seenAt: ReturnType<typeof ages>): void => {
      clearInterval(live);
      endWatch();
      wsRef.current = null;
      release();
      ws.close();
      noteDrop({ kind: "silent", at: Date.now(), code: 0, hidden: false, ...seenAt }, slot);
      resumeLater();
    };
    // client-dead-link-lines-lost (linkWatch.ts): a line that hears nothing back. It starts at the socket's first beat or `done`
    // (below): a server that sends neither gives nothing to judge by.
    let watch: LinkWatch | null = null;
    let watching: ReturnType<typeof setInterval> | undefined;
    const startWatch = (): void => {
      const w = (watch = watchRef.current = new LinkWatch());
      // ws-page-answered-beat: one beat at once, so this socket learns within a round trip whether its server answers beats
      // (linkWatch.ts `answered()`), not at its first 3 s of quiet: a link that goes silent just after the entry is judged too.
      ws.send(BEAT_FRAME);
      watching = setInterval(() => {
        if (wsRef.current !== ws) return clearInterval(watching); // the page moved on from this socket
        if (ws.readyState !== WebSocket.OPEN) return;
        const step = w.look(Date.now(), lastLineAt(ws), lastFrameRef.current, Math.max(visibleSinceRef.current, wokeAtRef.current), document.visibilityState === "visible", authedRef.current);
        if (step === "ask") ws.send(ASK_FRAME);
        else if (step === "beat") ws.send(BEAT_FRAME);
        else if (step === "drop") dropSilent(ages(Date.now()));
      }, WATCH_MS);
    };
    const endWatch = (): void => {
      clearInterval(watching);
      if (watch && watchRef.current === watch) {
        watchRef.current = null;
        setLinkHeld(false);
      }
      watch = null;
    };
    // SYS-platform-beta/ws-resume-try-deadline (liveness.ts RESUME_TRY_DEADLINE_MS): a drop's resume try that does not open,
    // or once its `resume` is sent hears no answer, is closed and counted as failed. The Turnstile check runs before the socket opens.
    // reconnect-spinner-stuck-safari (s556): every entering resume is guarded too, a manual Reconnect and a page load's first
    // (liveness.ts `triesDeadline`); one that stalls with no drop kept is noted as a `stall` for the next resume's report.
    // A slow try for the character list has the same deadline: Game Unreachable stays up and the next one is set.
    const listTry = !enter && retryRef.current.slow;
    const isTry = listTry || triesDeadline(enter, resuming, retryRef.current.attempt);
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const armDeadline = (): void => {
      clearTimeout(deadline);
      deadline = !isTry ? undefined : setTimeout(() => {
        if (wsRef.current !== ws || authedRef.current) return;
        wsRef.current = null;
        release();
        ws.close();
        if (listTry) {
          trySlowly();
          return;
        }
        noteDrop({ kind: "stall", at: Date.now(), code: 0, hidden: document.visibilityState !== "visible", ...ages(Date.now()) }, slot);
        countDropEvent("stalls", slot);
        resumeLater();
      }, RESUME_TRY_DEADLINE_MS);
    };
    armDeadline();

    ws.addEventListener("open", () => {
      clearTimeout(deadline);
      if (token) {
        // SYS-platform-beta/turnstile-option: the every-visit level asks a remembered device for a check, once per page load.
        // SYS-platform-beta/ws-drop-diagnostics: an entering resume after a drop says how the last socket died.
        const drop = enter ? dropReportFor(Date.now(), slot) : undefined;
        const base = { type: "resume", name: username, token: token.token, enter, ...(enter && slot !== undefined ? { slot } : {}), ...(ack ? { offlineAck: true } : {}), ...(enter ? { beats: true } : {}), ...(drop ? { drop } : {}), ...(enter && replayRef.current ? { last: { ...replayRef.current } } : {}), ...heldHash() };
        opening = JSON.stringify({ ...base, ...extra });
        ws.send(opening);
        extraSent = true;
        armDeadline();
      } else if (pending) {
        const msg: Record<string, unknown> = { type: "auth", name: username, password: pending.password, mode: authMode, enter, ...(enter && slot !== undefined ? { slot } : {}), ...(ack ? { offlineAck: true } : {}), ...(enter ? { beats: true } : {}), ...heldHash() };
        // A2 (auth/deviceKey.ts): a device that signed in to this account before is never held by its account-wide lock.
        const deviceKey = authMode === "login" && username ? deviceKeyFor(username) : undefined;
        if (deviceKey) msg.deviceKey = deviceKey;
        // SYS-platform-beta/account-stay-signed-in: the sign-in page's "Keep me signed in" box
        if (keepWanted()) msg.keep = true;
        if (authMode === "create" && pending.invite) msg.invite = pending.invite;
        Object.assign(msg, turnstileFields(pending.turnstile));
        if (authMode === "create" && pending.email) {
          msg.email = pending.email.address;
          msg.notices = pending.email.notices;
        }
        if (authMode === "create" && pending.privacyVersion !== undefined) msg.privacyVersion = pending.privacyVersion;
        opening = JSON.stringify(msg);
        ws.send(opening);
        passwordSent = true;
      }
    });

    ws.addEventListener("message", (event: MessageEvent) => {
      if (wsRef.current !== ws) return;
      lastFrameRef.current = Date.now();
      const text = asText(event.data);
      // The heartbeat only proves the link; one that asks gets this page's own answer.
      const beat = beatReply(text);
      if (beat) ws.send(beat);
      if (text === BEAT_ANSWER_FRAME) watch?.answered();
      if (watch?.heard()) setLinkHeld(false);
      if (!watch && enter && authedRef.current && !restarting && (beat !== undefined || text?.startsWith(DONE_LEAD))) startWatch();
      if (beat !== undefined) return;
      if (text !== null && text.startsWith(LINK_FRAME_PREFIX)) return onLink(text);
      if (text !== null) replayRef.current = trackReplayPoint(replayRef.current, text);
      let msg: ServerReply = null;
      // Only the auth reply and `session` need parsing here; every other message goes to the terminal untouched.
      if (text !== null && (!authedRef.current || (enter && !enteredRef.current) || text.includes('"session"') || text.includes('"characters"') || text.includes('"recoveryCode"') || text.includes('"emailStatus"') || text.includes('"codeSent"') || text.includes('"closing"') || text.includes('"op":"started"'))) {
        msg = parseServerMessage(text); // null: not JSON (narrative for the terminal) or not a message
      }

      if (enter && text !== null && !selfSeenRef.current && text.startsWith('{"type":"self"')) playedRef.current = selfSeenRef.current = true;
      if (enter && playedRef.current && !selfSeenRef.current && text?.startsWith('{"type":"creationStart"')) {
        // SYS-platform-beta/reset-world: a resume asked for the character this view was playing and the server offers a new one
        // instead: it is gone (the world was reset). To the character list, never into a creation form nobody asked for.
        release();
        stopRetry();
        wsRef.current = null;
        ws.close();
        messageBufferRef.current = [];
        setCharacters(null);
        setListError(null);
        setState({ status: "lobby", left: true, reason: "death" });
        return;
      }

      if (msg?.type === "closing" && authedRef.current) {
        // The terminal already has the line; the Connection lost card (or the sign-in form, when the sign-in went too) says it.
        const c = msg;
        closingRef.current = { text: typeof c.text === "string" ? c.text : "", expired: c.expired === true };
        return;
      }
      if (msg?.type === "codeSent") {
        // A password sign-in of an account whose address is not confirmed: the server mailed a code (or wants an address) and
        // closes. The login page shows the code step from the ticket kept here (auth/codeStep.ts).
        const c = msg;
        answered = true;
        release();
        stopRetry();
        credsRef.current.clearCredentials();
        if (typeof c.ticket === "string" && (c.purpose === "signin" || c.purpose === "signup")) {
          saveCodeStep({ purpose: c.purpose, ticket: c.ticket, email: typeof c.email === "string" ? c.email : null, expiresAt: typeof c.expiresAt === "number" ? c.expiresAt : null, name: username ?? "" });
          setState({ status: "error", message: "", signInAgain: true });
        } else {
          setState({ status: "error", message: REQUEST_REFUSED, signInAgain: true });
        }
        ws.close();
        return;
      }
      if (msg?.type === "recoveryCode") {
        const r = msg;
        if (typeof r.code === "string") setRecoveryCode(r.code);
        return;
      }
      if (msg?.type === "emailStatus") {
        // Email pack on: the account's own address, right after `session`. Never reaches the terminal, never gates entering.
        const e = msg;
        setEmailStatus({ address: typeof e.address === "string" ? e.address : null, verified: e.verified === true, notices: e.notices === true, required: e.required === true, pending: parsePending(e.pending) });
        return;
      }
      if (msg?.type === "offline" && enter && !enteredRef.current) {
        // The character has an offline run going or an unseen report and this entry did not carry `offlineAck`: the server sends
        // this, the list, and closes. Back to the picker (not a drop, no reconnect); the card opens for that slot.
        const o = msg;
        if (o.op === "card") {
          release();
          stopRetry();
          wsRef.current = null;
          ws.close();
          messageBufferRef.current = [];
          setCharacters(null);
          setListError(null);
          setState({ status: "lobby", left: true, reason: "offline", offlineSlot: typeof o.slot === "number" ? o.slot : slot ?? null });
          return;
        }
      }
      if (msg?.type === "offline" && enter && enteredRef.current && msg.op === "started") {
        // Autopilot was taken (owner s477, SYS-platform-beta/offline-intentional-only): the server's runner has the
        // character and closes this link next. Back to the picker, never a drop: a resume would take the character back.
        release();
        stopRetry();
        wsRef.current = null;
        ws.close();
        messageBufferRef.current = [];
        setCharacters(null);
        setListError(null);
        setState({ status: "lobby", left: true, reason: "offline", offlineSlot: slot ?? null });
        return;
      }
      if (msg?.type === "characters") {
        const c = msg;
        if (typeof c.slots === "number" && Array.isArray(c.characters)) setCharacters(toList(c));
        return;
      }

      if (enter && authedRef.current && !enteredRef.current && msg) {
        if (msg.type === "error") {
          // Entering was refused after sign-in (e.g. every slot in use): back to the picker with the reason, the token still good.
          release();
          stopRetry();
          wsRef.current = null;
          ws.close();
          messageBufferRef.current = [];
          setCharacters(null);
          setListError(null);
          setState({ status: "lobby", left: true, reason: "refused", notice: msg.text ?? REQUEST_REFUSED });
          return;
        }
        if (msg.type !== "session") enteredRef.current = true; // `characters` returned above
      } else if (enter && authedRef.current && !enteredRef.current && text !== null && !text.includes('"session"')) {
        enteredRef.current = true; // plain narrative text
      }

      const step = signInStep(msg, authedRef.current);
      const refusal = msg?.type === "error" ? msg : null; // the refused/stopped steps are only ever an error frame
      if (step === "session" && msg?.type === "session" && msg.token && msg.expiresAt) { // "session" is only ever a session frame
        saveSession({ token: msg.token, expiresAt: msg.expiresAt });
        bindKept(msg.keepGrant); // account-stay-signed-in: a kept sign-in's one-time grant becomes the device cookie
        if (username) {
          saveDeviceKey(username, msg.deviceKey);
          clearChallenge(username);
        }
        release();
        credsRef.current.clearCredentials();
        sessionStorage.setItem("authMode", "login");
        notSent = false; // C3.1: a reply settles what the last restart said about the last command
        if (downUnsigned && enter && !restarting) {
          // edge-restart-signin-resend: the engine that is going down answered this socket's sign-in. Wait the restart out
          // signed in, as an in-game socket does: the next up:true resumes with this new token, and the first message is not
          // sent again (the next engine would refuse it: name taken, token spent, Turnstile token used).
          downUnsigned = false;
          authedRef.current = true;
          restarting = true;
          clearTimeout(deadline);
          setState({ status: "restarting", ws });
          return;
        }
        if (restarting) {
          // C3.1: the resume after a restart was answered by an engine that has since gone down again (a second up:false came
          // first). The new token is stored; the next up:true resumes with it. Going `connected` now would show the game
          // while the link is down.
          authedRef.current = true;
          relinking = false;
          return;
        }
        if (!authedRef.current) {
          authedRef.current = true;
          busyRef.current = 0;
          clearTimeout(deadline);
          // SYS-platform-beta/ws-resume-keeps-automation: a try of the drop's resume (not a sign-in or the card's Reconnect), or
          // the resume after a restart on this same socket (C3).
          const resumed = enter && (retryRef.current.attempt > 0 || relinking);
          // client-edge-drop-double-entrance: the engine greets every socket as it opens, before this reply, and the takeover's
          // replay and look come after it. On a drop's new socket the buffer holds only that greeting: the player is not entering again.
          if (resumed && !relinking) messageBufferRef.current = [];
          relinking = false;
          if (enter) {
            graceEntryRef.current.entered();
            // A resume that got in while hidden: the next drop this hidden spell parks at once (HIDDEN_RELOOP_MS).
            if (resumed && document.visibilityState !== "visible") retryRef.current.hiddenResumeAt = Date.now();
            // in (or back in) the game: the drop's tries end and the server has its report
            stopRetry();
            clearDrop(slot);
          } else {
            stopRetry(); // the list is here: no slow try is left
          }
          // A lobby sign-in: the server closes this socket next.
          setState(enter ? { status: "connected", ws, ...(resumed ? { resumed: true } : {}) } : { status: "lobby", left: false });
        }
        return;
      }
      if (step === "entryRefused") {
        // The token is still good (SYS-platform-beta/companions-dialog-after-action, s288 live): back to the picker with the
        // reason, as a refusal after sign-in does. A mounted alt's view hands it to the Characters panel.
        release();
        stopRetry();
        wsRef.current = null;
        ws.close();
        messageBufferRef.current = [];
        setCharacters(null);
        setListError(null);
        setState({ status: "lobby", left: true, reason: "refused", notice: refusal?.text ?? REQUEST_REFUSED });
        return;
      }
      if (step === "stopped") {
        // The game server is stopped (the edge's word, not a verdict on the token): no sign-out. The Connection lost card (or
        // the Game Unreachable page after a reload) shows why, with Reconnect; the session stays, so Reconnect once the game
        // is back resumes without the password (SYS-platform-beta/client-stopped-text-view, s499 live). On the way to the list
        // the page also tries again slowly: no credential was judged, so a password sign-in may go out again too.
        answered = true;
        release();
        stopRetry();
        setState({ status: "error", message: refusal?.text ?? "Could not sign in. Try again." });
        if (!enter) trySlowly();
        ws.close();
        return;
      }
      if (step === "refused") {
        // A refused resume means the token is dead; a refused auth (wrong password, a bad invite) goes back to the form with
        // the server's reason, the name and mode kept (SYS-platform-beta/account-ui-residuals).
        answered = true;
        release();
        stopRetry();
        if (resuming) clearSession();
        if (refusal?.challenge === true && username) noteChallenge(username); // A2: the form shows the check for this name
        setState({ status: "error", message: refusal?.text ?? "Could not sign in. Try again.", signInAgain: true });
        ws.close();
        return;
      }
      keepFrame(messageBufferRef.current, event); // ws-replay-buffer-bounded: head + tail only
    });

    /**
     * SYS-platform-beta/edge-restart-without-drop (C3, plan §4): the edge's word on the engine. `up:false`: an in-game socket
     * shows "restarting" and keeps the socket; `dropped` marks a command the edge did not deliver. `up:true`: the engine is
     * back: an in-game socket sends the same `resume` it sends after a drop (the engine judges who it is), on this socket; one
     * not yet signed in sends its first message again (the engine that had it is gone, or never got it).
     */
    function onLink(text: string): void {
      const m = parseServerMessage(text);
      if (m?.type !== "link") return;
      if (m.up === false) {
        if (m.dropped === true) notSent = true;
        if (!authedRef.current && !restarting && !relinking) downUnsigned = true;
        if (!enter || !(authedRef.current || restarting || relinking)) return;
        // C3.1: the stream tap has read every frame up to its detach (it stays attached until React commits `restarting`);
        // the buffer is cleared then (tapDetached), so it replays only what the tap never saw.
        if (!restarting) clearAtDetachRef.current = ws;
        // C3.1: a second drop while this socket's resume was out: that resume is never answered, so give its token lock back
        if (relinking) release();
        endWatch(); // the restart has its own screen; the watch starts again with the engine
        restarting = true;
        relinking = false;
        clearTimeout(deadline);
        setState({ status: "restarting", ws, ...(notSent ? { notSent: true } : {}) });
        return;
      }
      if (m.up !== true) return;
      notSent = false; // C3.1: the engine is back; a later restart judges its own commands
      downUnsigned = false;
      if (!restarting) {
        if (!authedRef.current && opening !== null && ws.readyState === WebSocket.OPEN) ws.send(opening);
        return;
      }
      restarting = false;
      relinking = true;
      authedRef.current = false;
      enteredRef.current = false;
      selfSeenRef.current = false;
      // the resume spends the stored token: read it inside the lock, as a new socket does (released once `session` stores the next)
      void acquireTokenLock().then(async (lock) => {
        const extra = await turnstileForResume();
        const now = loadSession();
        if (wsRef.current !== ws || !relinking || ws.readyState !== WebSocket.OPEN || !now) {
          if (extra.turnstileToken) returnResumeToken();
          lock();
          if (wsRef.current === ws && relinking && !now) ws.close(); // no token to resume with: a drop, which settles it
          return;
        }
        release = lock;
        ws.send(JSON.stringify({ type: "resume", name: username, token: now.token, enter: true, ...(slot !== undefined ? { slot } : {}), ...(ack ? { offlineAck: true } : {}), beats: true, ...(replayRef.current ? { last: { ...replayRef.current } } : {}), ...heldHash(), ...extra }));
        // a resume that is never answered is a drop: close it and take the usual tries
        clearTimeout(deadline);
        deadline = setTimeout(() => {
          if (wsRef.current !== ws || !relinking) return;
          relinking = false;
          wsRef.current = null;
          release();
          ws.close();
          resumeLater();
        }, RESUME_TRY_DEADLINE_MS);
      });
    }

    ws.addEventListener("close", (event: CloseEvent) => {
      giveBack();
      endWatch();
      clearInterval(live);
      clearTimeout(deadline);
      release();
      const closing = closingRef.current;
      closingRef.current = null;
      if (wsRef.current === ws) {
        if (closing?.expired) clearSession();
        // SYS-platform-beta/ws-silent-resume: the game link fell (no close frame, a proxy going away), or a resume try never got
        // in: try again on its own. A close the server meant (a `closing` line, a quit, an idle hang-up) is never resumed.
        // A socket waiting out a restart, or its resume after one, was in the game: its close is a drop like any other.
        // client-lobby-socket-burst: a sign-in or an entry turned away at the server's cap on connections from one address was
        // never read. The sockets in its way are short ones, so it is tried again in a moment, with no word of it. A password goes
        // out again only for a sign-in, on the cap's own code: a second `create` could be refused as a taken name.
        const unread = passwordSent ? event.code === 1013 && authMode !== "create" : turnedAway(event.code);
        const r = retryRef.current;
        if (unread && !closing && !answered && !authedRef.current && !restarting && !relinking && r.attempt === 0 && !r.slow && busyRef.current < BUSY_TRIES && !endsPlay(EMBEDDED !== null, event.code)) {
          busyRef.current += 1;
          wsRef.current = null;
          if (extraSent && extra.turnstileToken) returnResumeToken(); // sent, but never read
          r.timer = setTimeout(() => {
            r.timer = null;
            setConnectKey((k) => k + 1);
          }, busyDelay(Math.random()));
          return;
        }
        const action = closeAction({ enter, closing: closing !== null, authed: authedRef.current || restarting || relinking, attempt: retryRef.current.attempt, code: event.code, endsPlay: endsPlay(EMBEDDED !== null, event.code), answered, passwordSent });
        if (action === "unreached") {
          wsRef.current = null;
          setState((prev) => stateAfterClose(prev, event.code, closing, EMBEDDED !== null));
          trySlowly();
          return;
        }
        if (action !== "settle") {
          wsRef.current = null;
          if (action === "drop") retryRef.current.pace = resumePace(event.code);
          if (action === "drop") noteDrop({ kind: errored ? "error" : "close", at: Date.now(), code: event.code, hidden: document.visibilityState !== "visible", ...ages(Date.now()) }, slot);
          resumeLater();
          return;
        }
        setState((prev) => stateAfterClose(prev, event.code, closing, EMBEDDED !== null));
      }
    });

    ws.addEventListener("error", () => {
      release();
      errored = true;
      // A signed-in game socket's error, or a resume try's: the close that always follows decides.
      if (wsRef.current === ws && !(enter && (authedRef.current || retryRef.current.attempt > 0))) {
        setState({ status: "error", message: CONNECTION_FAILED });
      }
    });
    return ws;
  }
  }, [username, authMode, connectKey]);

  /**
   * C3.1: the stream tap let go of `ws`. After a restart's up:false the buffer holds frames the tap already read live (it was
   * still attached until React committed `restarting`); drop them now, so the resumed tap replays only what it never saw.
   */
  const tapDetached = useCallback((ws: WebSocket) => {
    if (clearAtDetachRef.current !== ws) return;
    clearAtDetachRef.current = null;
    messageBufferRef.current = [];
  }, []);

  const flushMessageBuffer = useCallback(() => {
    return messageBufferRef.current;
  }, []);

  /** Forget what has been replayed so far: the next terminal starts from here (the permadeath transcript, client-ui-spec §10). */
  const clearMessageBuffer = useCallback(() => {
    messageBufferRef.current = [];
  }, []);

  const disconnect = useCallback(() => {
    stopRetry(); // the player acted: a pending resume try is dropped
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    setState({ status: "idle" });
  }, []);

  /**
   * Explicit sign-out: revoke the token server-side, then close. Outside the game (the lobby, or after a drop) there
   * is no signed-in socket, so a short one carries the stored token to revoke.
   */
  const signOut = useCallback(() => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "logout" }));
    } else {
      const token = loadSession();
      if (token && username) {
        try {
          const once = new WebSocket(WS_URL);
          once.addEventListener("open", () => {
            once.send(JSON.stringify({ type: "logout", name: username, token: token.token }));
            once.close();
          });
        } catch { /* offline: the token still expires on its own */ }
      }
    }
    forgetKept(); // account-stay-signed-in: signing out ends this device's kept sign-in
    clearSession();
    disconnect();
  }, [disconnect, username]);

  const connect = useCallback((enter: boolean, slot?: number, offlineAck?: boolean) => {
    stopRetry(); // the player acted: a pending resume try is dropped
    busyRef.current = 0;
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    enterRef.current = enter;
    slotRef.current = slot;
    ackRef.current = offlineAck === true;
    if (enter) {
      setCharacters(null);
      setListError(null);
      setState({ status: "authenticating" }); // leaves the lobby now, so no list fetch starts for the screen being left
    }
    setConnectKey((k) => k + 1);
  }, []);
  /** Tries the last connection again: after a drop, straight back into the game. */
  const reconnect = useCallback(() => connect(enterRef.current, slotRef.current), [connect]);
  /** client-travel-stops-on-silent-drop: the runners hold while the link is quiet (liveness.ts `linkQuiet`, automation `LinkHold`). */
  const linkQuietNow = useCallback(() => watchRef.current?.held === true || linkQuiet(Date.now(), lastFrameRef.current, wsRef.current !== null && authedRef.current), []);
  /**
   * SYS-platform-beta/client-reload-lands-in-list: in the game, or on the way back into it by itself (a resume's tries, the slow
   * ones under Connection Lost too). False once the server hung up on purpose (an idle hang-up, a kick): nothing resumes that.
   */
  const statusRef = useRef(state.status);
  statusRef.current = state.status;
  const inOrReturning = useCallback(() => {
    const s = statusRef.current;
    return s === "connected" || s === "restarting" || s === "authenticating" || retryRef.current.attempt > 0 || retryRef.current.slow;
  }, []);
  /** From the lobby. */
  const enterGame = useCallback((slot?: number, offlineAck?: boolean) => {
    graceEntryRef.current.enterChosen();
    connect(true, slot, offlineAck);
  }, [connect]);
  /** grace-notice-on-deliberate-enter: a `graceEnded` after this entry is shown only when the player did not choose it. */
  const graceNoticeDue = useCallback(() => graceEntryRef.current.noticeDue(), []);

  // A completed quit arrives with no fresh list: ask for it (the answer rotates the token, which lobbyExchange stores).
  // A character view (`initial`) is unmounted by the shell on leaving: only the shell's connection fetches the list.
  const needsList = !initial && state.status === "lobby" && state.left && characters === null && listError === null;
  const readList = useCallback(() => {
    if (!username || fetchingRef.current || !loadSession()) return;
    fetchingRef.current = true;
    void lobbyExchange(() => {
      const token = loadSession();
      return token ? { type: "resume", name: username, token: token.token, enter: false } : null;
    }).then((reply) => {
      fetchingRef.current = false;
      if (reply.ok && reply.list) {
        setCharacters(reply.list);
        setListError(null);
        setListDown(0);
        return;
      }
      // A reply with no list (a token rotation alone) shows Try Again rather than a silent single Enter (picker-live-residuals).
      setListError(reply.ok ? "The server did not send your characters. Try again." : reply.error);
      setListDown((n) => (!reply.ok && (reply.error === CONNECTION_FAILED || reply.error === CONNECTION_CLOSED) ? n + 1 : 0));
    });
  }, [username]);
  useEffect(() => {
    if (needsList) readList();
  }, [needsList, readList]);

  // client-lobby-socket-burst: a list that got no answer from the server (no room at its address cap, or no link) is read again by
  // itself at the slow tries' pace, under the notice, while the page is in view. A refusal waits for the player.
  const listWaits = !initial && state.status === "lobby" && characters === null && listError !== null ? listDown : 0;
  useEffect(() => {
    if (listWaits === 0) return;
    const go = () => {
      if (document.visibilityState === "visible") readList();
    };
    const timer = setTimeout(go, slowDelay(listWaits - 1));
    document.addEventListener("visibilitychange", go);
    window.addEventListener("online", go);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", go);
      window.removeEventListener("online", go);
    };
  }, [listWaits, readList]);

  /** Retry a failed list fetch. */
  const retryList = useCallback(() => setListError(null), []);

  // The picker shown again (back to this tab, or the window refocused) re-reads the list: another tab may have taken over
  // an offline character since it was fetched (SYS-platform-beta/offline-picker-stale-after-takeover, s358 live).
  const showingList = !initial && state.status === "lobby" && characters !== null;
  const anyRunning = !!characters?.characters.some((c) => c.offline?.running);
  useEffect(() => {
    if (!showingList || !username) return;
    let last = Date.now();
    const again = () => {
      if (document.visibilityState !== "visible" || fetchingRef.current || !loadSession()) return;
      const now = Date.now();
      if (now - last < LIST_REFRESH_MIN_MS) return; // focus and visibilitychange come together
      last = now;
      fetchingRef.current = true;
      void lobbyExchange(() => {
        const token = loadSession();
        return token ? { type: "resume", name: username, token: token.token, enter: false } : null;
      }).then((reply) => {
        fetchingRef.current = false;
        if (reply.ok && reply.list) setCharacters(reply.list); // a failed re-read keeps the list on screen
        // ...unless the sign-in is gone (revoked from another device, a ban, a password reset): the sign-in form with the
        // server's reason (SYS-platform-beta/client-picker-revoke-notice: the picker sat on a dead token until a reload).
        else if (!reply.ok && isExpiredText(reply.error)) {
          clearSession();
          setState({ status: "error", message: reply.error, signInAgain: true });
        }
      });
    };
    document.addEventListener("visibilitychange", again);
    window.addEventListener("focus", again);
    const poll = anyRunning ? setInterval(again, LIST_RUNNING_REFRESH_MS) : undefined;
    return () => {
      clearInterval(poll);
      document.removeEventListener("visibilitychange", again);
      window.removeEventListener("focus", again);
    };
  }, [showingList, username, anyRunning]);

  /**
   * Leave the current game socket for the picker without it counting as a drop: after the character is gone, or when
   * the creation wizard is abandoned. The list is refetched.
   */
  const backToLobby = useCallback((reason: LobbyReason, notice?: string, offlineSlot?: number | null) => {
    stopRetry(); // a slow try under the Connection lost card (I16) must not pull the lobby back into the game
    // SYS-platform-beta/client-enter-after-silent-cut-refused: a link left dead is still live to the server; the next Enter names it
    keepLeftPoint(replayRef.current, authedRef.current, slotRef.current);
    replayRef.current = null;
    const ws = wsRef.current;
    wsRef.current = null;
    ws?.close();
    messageBufferRef.current = [];
    setCharacters(null);
    setListError(null);
    setState({ status: "lobby", left: true, reason, ...(notice ? { notice } : {}), ...(offlineSlot !== undefined ? { offlineSlot } : {}) });
  }, []);

  /** Delete the character in `slot` (the server checks the name's room, tournament and suicide password). Resolves to the refusal text, or null on success. */
  const deleteCharacter = useCallback(async (slot: number, password?: string): Promise<string | null> => {
    if (!loadSession() || !username) return "Please sign in again.";
    const reply = await lobbyExchange(() => {
      const token = loadSession();
      return token ? { type: "deleteCharacter", name: username, token: token.token, slot, ...(password ? { password } : {}) } : null;
    });
    if (!reply.ok) return reply.error;
    if (reply.list) setCharacters(reply.list);
    return null;
  }, [username]);

  /** Refetch the slot list (e.g. after cancelling a deletion). Resolves to the failure text, or null. */
  const refreshList = useCallback(async (): Promise<string | null> => {
    if (!loadSession() || !username) return "Please sign in again.";
    const reply = await lobbyExchange(() => {
      const token = loadSession();
      return token ? { type: "resume", name: username, token: token.token, enter: false } : null;
    });
    if (!reply.ok) return reply.error;
    if (reply.list) setCharacters(reply.list);
    return null;
  }, [username]);

  const ackRecoveryCode = useCallback(() => {
    credsRef.current.clearRecoveryCode?.();
    setRecoveryCode(null);
  }, []);

  /** In the game: ask this socket for the account's list (the characters panel; the answer lands in `characters`). */
  const requestCharacters = useCallback(() => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "characters" }));
  }, []);

  return { state, tapDetached, characters, listError, recoveryCode, ackRecoveryCode, emailStatus, setEmailStatus, requestCharacters, refreshList, retryList, backToLobby, deleteCharacter, disconnect, signOut, reconnect, enterGame, graceNoticeDue, flushMessageBuffer, clearMessageBuffer, linkQuiet: linkQuietNow, linkHeld, inOrReturning };
}
