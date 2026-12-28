/**
 * Stopping the server: the edge link's drain, stop() and its snapshots for the next engine, and the nightly cleanup's hang-ups.
 * Moved verbatim from net/server.ts (SYS-platform-beta/engine-server-ts-split); state other parts use stays on GameServer
 * (`this.x` became `this.host.x`).
 */
import { LinkTransport } from "@lazarus/protocol/transports/linkTransport";
import { sysopOptions } from "../../data/sysopOptions.js";
import { givenName } from "../../player/names.js";
import { CLEANUP_RUNNING_LINE, cleanupNoticeLine, cleanupWarningLine, type runNightlyPlayerPass } from "../../world/nightlyCleanup.js";
import { handOnSnapshot, RESTART_PARTIES_KEY, snapshotParties } from "../restartParties.js";
import { RESTART_SESSIONS_KEY } from "../restartSessions.js";
import type { GameServer } from "../server.js";

/** edge-restart-signin-resend: how often a restart's drain looks again for sign-in work still in flight. */
// cap: engineering sign-in settle polling
const SIGN_IN_SETTLE_POLL_MS = 10;

/** edge-restart-queued-command: the edge's not-sent word, said by the engine for a command it took but never ran. */
const NOT_SENT_MESSAGE = { type: "link", up: false, dropped: true } as const;

/** The GameServer members Shutdown reaches (state stays on GameServer). */
export type ShutdownHost = Pick<GameServer,
  | "admin"
  | "clock"
  | "http"
  | "keepalive"
  | "lagPing"
  | "linkListener"
  | "offline"
  | "onDisconnect"
  | "openForPlayers"
  | "pendingOpen"
  | "playerDb"
  | "playerSessions"
  | "saveAllPlayers"
  | "sessions"
  | "startsHandedOn"
  | "stopDue"
  | "stopDueIsStop"
  | "stopping"
  | "tokenRenewal"
  | "turnstileBusy"
  | "unopenedSnapshots"
  | "wsListener"
>;

export class Shutdown {
  constructor(private readonly host: ShutdownHost) {}

  /** The due stop is the sysop's real stop: its clients close 1000 (not a restart's 1012, which keeps link clients). */
  private get stopCloses(): boolean {
    return this.host.stopDue && this.host.stopDueIsStop;
  }

  /**
   * SYS-platform-beta/edge-restart-without-drop (C3, plan §4): before a restart's `stop()` in link mode, the edge stops
   * forwarding and tells its clients; every client frame it had sent is run first. `then` runs once the edge answers (bounded
   * by LINK_DRAIN_MS), and synchronously when there is no link or this stop closes its clients anyway (the sysop's stop, which
   * tells the edge `stopping` first).
   */
  drainLink(then: () => void): void {
    if (!this.host.linkListener) return then();
    if (this.stopCloses) {
      // C4.1 (edge-stop-holds-visitors): the edge turns visitors away until the next engine, instead of holding them as for a
      // restart; the 1000 closes in stop() follow on the same link
      this.host.linkListener.stopping();
      return then();
    }
    // edge-restart-signin-resend / edge-restart-turnstile-resume: the edge stopped forwarding at `drain`, but a sign-in the
    // engine already took (a scrypt create or login, a Turnstile check) is still running. Its reply still reaches the client
    // (the edge forwards engine frames until the link ends), so wait for those within the same budget: otherwise the client
    // resends its first message to the next engine, which refuses it (name taken, token spent, Turnstile token used).
    const until = performance.now() + this.host.linkListener.drainMs;
    this.host.linkListener.drain(() => this.afterSignIns(until, then));
  }

  /** Runs `then` once no session has sign-in work in flight, or at `until` (performance.now) at the latest. */
  private afterSignIns(until: number, then: () => void): void {
    const busy = (): boolean => {
      for (const s of this.host.sessions.values()) if (s.authPending || this.host.turnstileBusy.has(s)) return true;
      return false;
    };
    const check = (): void => {
      if (!busy() || performance.now() >= until) return then();
      setTimeout(check, SIGN_IN_SETTLE_POLL_MS).unref();
    };
    check();
  }

  stop(onClosed?: () => void): void {
    this.host.stopping = true; // the closes below end their sessions at once, no reconnect grace
    if (this.host.keepalive) clearInterval(this.host.keepalive);
    if (this.host.lagPing) clearInterval(this.host.lagPing);
    if (this.host.tokenRenewal) clearInterval(this.host.tokenRenewal);
    this.host.saveAllPlayers();
    // Offline runs end with the process: their reports close now, as hung up (ADR-0027 decision 4, a forced hang-up).
    for (const s of this.host.sessions.values()) if (s.offline) this.host.offline.closeOfflineReport(s, "The server restarted.", false);
    // SYS-platform-beta/ws-resume-after-restart: 1012 (Service Restart) lets an open client sign back in on its own once the
    // engine is up (web-client hooks/liveness.ts `resumePace`); a planned stop (the sysop's stop verb) is not coming back, so it
    // closes normally (1000) and shows the card; Settings Apply's stop is followed by a start, so it says restart. A signal
    // can't tell a deploy's restart from a host stop: both say restart.
    const [code, reason] = this.stopCloses ? [1000, "shutdown"] : [1012, "restart"];
    // edge-restart-party-kept (R8): a restart's clients come back (held by the edge, or a 1012 resume), so their parties go to
    // the next engine; the sysop's stop closes them for good and keeps today's leave
    if (code === 1012 && this.host.playerDb && !this.host.openForPlayers && this.host.unopenedSnapshots) {
      // restart-party-window-gated-boot: stopped while gated, so no one came back; the last boot's snapshots go on as read.
      // restart-snapshot-age-vs-hold: their age restarts at this stop, as the edge's hold of the same players does
      const now = this.host.clock.now();
      this.host.playerDb.settings.setServerSetting(RESTART_PARTIES_KEY, handOnSnapshot(this.host.unopenedSnapshots.parties, now));
      this.host.playerDb.settings.setServerSetting(RESTART_SESSIONS_KEY, handOnSnapshot(this.host.unopenedSnapshots.starts, now));
    } else if (code === 1012 && this.host.playerDb) {
      const players = [...this.host.playerSessions].filter(([, s]) => !s.offline && s.player).map(([, s]) => s.player!);
      const snap = snapshotParties(players, givenName, this.host.clock.now());
      this.host.playerDb.settings.setServerSetting(RESTART_PARTIES_KEY, snap.members.length > 0 ? JSON.stringify(snap) : null);
      // load-telemetry-session-split: each person's session start goes on too, so the restart does not end their session
      const now = this.host.clock.now();
      const starts: [number, number][] = [];
      for (const [id, s] of this.host.playerSessions) {
        const start = s.playStartAt || s.enteredAt;
        if (s.offline || s.bot || !s.player || s.player.bot || start <= 0) continue;
        starts.push([id, start]);
        this.host.startsHandedOn.add(id);
      }
      this.host.playerDb.settings.setServerSetting(RESTART_SESSIONS_KEY, starts.length > 0 ? JSON.stringify({ at: now, starts }) : null);
    }
    for (const [t, s] of this.host.sessions) {
      s.closeSide = "server:shutdown";
      // C3 (edge-restart-without-drop): a restart leaves an edge client open; the edge holds it and the client resumes when the
      // engine links again. The link's end (listener.close below) ends its session here.
      if (code === 1012 && t instanceof LinkTransport) {
        // edge-restart-queued-command: a command still waiting its turn (behind actionDelay, held input, a delayed move) dies
        // with this engine; it is not carried over (it would run late, against a world that moved on). The client hears it
        // as not sent, the same line as a frame the edge did not forward.
        if (s.commandQueue.length > 0 || (s.inputHold?.length ?? 0) > 0 || s.player?.pendingMove != null) s.send(NOT_SENT_MESSAGE);
        continue;
      }
      t.close(code, reason);
    }
    const listener = this.host.wsListener ?? this.host.linkListener;
    this.host.pendingOpen = null; // stopped before it opened: it never opens
    if (!listener) {
      if (this.host.http) this.host.http.close(() => onClosed?.());
      else onClosed?.();
      return;
    }
    listener.close(() => {
      if (this.host.http) this.host.http.close(() => onClosed?.());
      else onClosed?.();
    });
  }

  /** MBBSEmu `SendCleanupWarning`: every channel, logged in or not (SYS-action-delay/nightly-cleanup). */
  sendCleanupWarning(minutesLeft: number): void {
    for (const s of this.host.sessions.values()) s.sendText(cleanupWarningLine(minutesLeft));
    // The hang-up is coming: offline characters walk out and quit first (ADR-0027 decision 4).
    for (const s of [...this.host.sessions.values()]) if (s.offline) this.host.offline.endOffline(s, "The server's nightly cleanup was coming.");
  }

  /**
   * The host's nightly cleanup, MBBSEmu `DoNightlyCleanup` (MbbsHost.cs:1467-1505), up to the module restart:
   * the red notice to every channel, then `RemoveSessions(all)` — channels are pushed ascending and popped,
   * so the HIGHEST channel goes first (engine: newest session first) and each removal runs HUPROU (the
   * engine's hangup path) — then MCUROU's room sweep (world/nightlySweep.ts) and its per-player pass over every saved
   * record (world/nightlyCleanup.ts).
   * The module restart that follows is the caller's (index.ts re-boots the world).
   */
  runNightlyCleanup(): ReturnType<typeof runNightlyPlayerPass> | null {
    for (const s of this.host.sessions.values()) s.sendText(CLEANUP_RUNNING_LINE);
    for (const s of [...this.host.sessions.values()].reverse()) {
      s.closeSide = "server:nightly-cleanup";
      this.host.onDisconnect(s);
      s.transport.close();
    }
    return this.host.admin.nightlyPasses(false);
  }

  /**
   * ADR-0026 (D-030), CLEANKICK off: the nightly cleanup's end state with everyone kept online. No warnings, no hang-up, no
   * restart: fights, parties, follows, rests and typed-ahead moves carry on. Every online character is saved first (so pass 1
   * reads its bank and deed rows), the room sweep runs on the live rooms as before, and the per-player pass runs on each live
   * character (a saved-row write would be overwritten by its next save; the DB path takes everyone else). The restart's world
   * steps are the caller's (index.ts `nightlyWorldReset`). CLEANMSG sends the operator's line (CLEANTXT) as it runs;
   * `quiet` (the catch-up of a missed run) sends nothing.
   */
  runNightlyCleanupLive(quiet = false): ReturnType<typeof runNightlyPlayerPass> | null {
    if (sysopOptions.CLEANMSG && !quiet) {
      for (const s of this.host.sessions.values()) if (s.player) s.sendText(cleanupNoticeLine(sysopOptions.CLEANTXT));
    }
    this.host.saveAllPlayers();
    return this.host.admin.nightlyPasses(true);
  }
}
