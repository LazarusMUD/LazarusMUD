/**
 * Offline handover: taking a held session over, the offline command and beginning a handover.
 * Moved verbatim from net/server.ts (SYS-platform-beta/server-ts-split); state stays on GameServer, reached through
 * `HandoverHost` (`this.x` became `this.host.x`).
 */
import { Session, newStreamId } from "../session.js";
import { offlineStatus } from "../../platform/offlineAllowance.js";
import { sysopOptions } from "../../data/sysopOptions.js";
import { AUTOPILOT_OFF, LAST_LIFE_REFUSAL, newReport, OFFLINE_LIVES_FLOOR } from "../../offline/offlineReport.js";
import type { ClientMessage } from "@lazarus/protocol/messages";
import { log } from "@lazarus/protocol/log";
import { CLOSE_OFFLINE_END_AT, maintenanceState, maySignInDuringMaintenance } from "../../platform/maintenance.js";
import type { OfflineRunner, RunSpec } from "../../offline/offlineRunner.js";
import type { SessionTransport } from "@lazarus/protocol/transports/sessionTransport";
import { PlayerDatabase } from "../../data/database.js";
import type { Clock } from "../../util/rng.js";
import type { WorldState } from "../../world/state.js";
import type { Maintenance } from "./maintenance.js";
import type { OfflineRuns } from "./offline.js";

/** The GameServer members Handover reaches (state stays on GameServer). */
export interface HandoverHost {
  sessions: Map<SessionTransport, Session>;
  stopping: boolean;
  playerSessions: Map<number, Session>;
  playerDb: PlayerDatabase | null;
  clock: Clock;
  world: WorldState;
  connectLocal(t: SessionTransport): Session;
  maint: Maintenance;
  updateSessionSpLabel(session: Session): void;
  execLook(session: Session): void;
  offlineRunner: OfflineRunner | null;
  readonly handingOver: WeakSet<Session>;
  readonly goPending: WeakSet<Session>;
  offline: OfflineRuns;
  onDisconnect(session: Session): void;
}

export class Handover {
  constructor(private readonly host: HandoverHost) {}

  /** The account's allowance as the client shows it. */
  private sendOfflineStatus(session: Session): void {
    const st = this.host.playerDb && session.accountId !== null ? offlineStatus(this.host.playerDb.offlineBank(session.accountId), sysopOptions) : { allowed: false as const };
    const allowed = st.allowed && this.host.offlineRunner !== null;
    // Why not, in words the client shows (SYS-platform-beta/offline-checkbox-missing): a silent "no" hid the control all session.
    const reason = allowed ? undefined : !this.host.playerDb || session.accountId === null ? "Autopilot needs a signed-in account."
      : !st.allowed ? AUTOPILOT_OFF : "Autopilot is not running on this server.";
    log("info", "offline_status", { accountId: session.accountId, allowed, ...(reason ? { reason } : {}) });
    session.send({
      type: "offline", op: "status", allowed, unlimited: allowed && st.allowed && st.unlimited,
      bankSec: st.allowed && !st.unlimited ? st.bankSec : 0, capSec: st.allowed && !st.unlimited ? st.capSec : 0,
      ...(reason ? { reason } : {}), ...(session.rejoinedHeld ? { rejoined: true } : {}),
    });
  }

  /** @internal net/server modules */
  /**
   * The player's own hand-over (owner s477, `SYS-platform-beta/offline-intentional-only`): `get` the allowance, or `go`: the
   * server takes this run over now. The character is held as on a drop and handed to the runner at once; the browser's
   * link is closed after `started`, so its resume can't take the character back. Only a character the player plays can go.
   */
  handleOffline(session: Session, msg: Extract<ClientMessage, { type: "offline" }>): void {
    const db = this.host.playerDb;
    const player = session.player;
    if (session.offline) return; // the runner's own session never asks
    // A `get` with no character (or no account) still gets a word back: silence hid the control for the whole session.
    if (msg.op === "get" && (!db || !player || session.accountId === null)) return this.sendOfflineStatus(session);
    if (!db || !player || session.accountId === null) return;
    if (msg.op === "get") return this.sendOfflineStatus(session);
    if (msg.op !== "go") return;
    const refuse = (reason: string) => session.send({ type: "offline", op: "refused", reason });
    if (session.heldTicks !== null || this.host.handingOver.has(session) || this.host.goPending.has(session)) return; // a double tap
    const st = offlineStatus(db.offlineBank(session.accountId), sysopOptions);
    const runner = this.host.offlineRunner;
    if (!st.allowed || !runner) return refuse(AUTOPILOT_OFF);
    if (!st.unlimited && st.bankSec <= 0) return refuse("You have no autopilot time banked. You earn it while you play.");
    if (player.lives <= OFFLINE_LIVES_FLOOR) return refuse(LAST_LIFE_REFUSAL);
    const spec = msg.spec as { pick?: { kind?: unknown } } | null;
    if (!spec || typeof spec !== "object" || !spec.pick || typeof spec.pick.kind !== "string") return refuse("The server could not read that run.");
    // The runner's worker first (a cold start after OFFPLAY is switched on live took ~5 s in the s477 live pass): the tab
    // keeps playing until it is ready, so the character is never held, standing still, while the worker loads.
    this.host.goPending.add(session);
    runner.boot().then(() => {
      this.host.goPending.delete(session);
      if (!this.host.sessions.has(session.transport) || session.player !== player || session.heldTicks !== null) return;
      db.setOfflineRun(player.id, JSON.stringify(spec));
      session.heldTicks = 1; // held as on a drop; `handingOver` keeps the grace from counting it down
      if (!this.beginHandover(session)) {
        session.heldTicks = null;
        db.setOfflineRun(player.id, null);
        return refuse("Autopilot can't start while the game is closing. Try again later.");
      }
      session.send({ type: "offline", op: "started" });
      session.closeSide = "server:autopilot";
      session.transport.close(1000, "autopilot");
    }, (err: Error) => {
      this.host.goPending.delete(session);
      log("warn", "offline_handover_failed", { player: player.name, error: err.message });
      if (this.host.sessions.has(session.transport)) refuse("Autopilot is not running on this server.");
    });
  }

  /**
   * The player's `go` on a character now held: the runner takes it (true), or false and the caller refuses. The stored
   * run is used up either way. The runner's loopback session takes the held character over as a reconnect does
   * (`takeOverHeld`), so the character never leaves the game; the player's return takes it back the same way.
   */
  private beginHandover(held: Session): boolean {
    const runner = this.host.offlineRunner;
    const db = this.host.playerDb;
    const player = held.player;
    const accountId = held.accountId;
    if (!runner || !db || !player || accountId === null || this.host.stopping || held.offline) return false;
    const text = db.offlineRun(player.id);
    if (text === null) return false;
    // maintenance-mode: no run starts while the game is closed to this account (the armed run is left for later).
    if (this.host.maint.maintenanceRefusal(held.accountName ?? "") !== null) return false;
    // maintenance-countdown: nor in a timed close's last minute, when runs are already walking out.
    const closeIn = this.host.maint.pendingCloseSeconds();
    if (closeIn !== undefined && closeIn <= CLOSE_OFFLINE_END_AT && !maySignInDuringMaintenance({ ...maintenanceState(db), on: true }, held.accountName)) return false;
    db.setOfflineRun(player.id, null);
    const st = offlineStatus(db.offlineBank(accountId), sysopOptions);
    if (!st.allowed || (!st.unlimited && st.bankSec <= 0)) return false;
    if (player.lives <= OFFLINE_LIVES_FLOOR) return false;
    let spec: RunSpec;
    try {
      spec = JSON.parse(text) as RunSpec;
    } catch {
      return false;
    }
    this.host.handingOver.add(held);
    const name = player.name;
    runner.open(held.accountName ?? null).then(async (handle) => {
      this.host.handingOver.delete(held);
      // Taken back, or gone, while the runner opened: let the runner's link go.
      if (!this.host.sessions.has(held.transport) || held.player?.name !== name || held.heldTicks === null) return handle.socket.terminate();
      const session = this.host.connectLocal(handle.socket);
      session.accountId = accountId;
      session.accountName = held.accountName;
      session.offline = handle;
      // SYS-platform-beta/offline-rest-resent: the runner reads the game by the world's own text (its "(Resting)" prompt tag,
      // wound words, coins), sent once per socket at sign-in (`enterAccount`). A hand-over skips the sign-in, so send it here,
      // before `takeOverHeld` shows the room: without it every prompt read "not resting" and the runner typed `rest` again.
      session.syncOriginals();
      // The runner's own stops (low HP, death, an unknown room, blocked, moved by something) end the run.
      handle.onStatus = (status) => {
        const log = session.offlineLog;
        if (log && status.target && !log.report.target) log.report.target = status.target; // the run's own name, not a detour's
        if (!status.running && session.offline === handle) {
          this.host.offline.countAwayStop(session, status.note); // SYS-platform-beta/test-telemetry-runner-stops
          this.host.offline.endOffline(session, status.note || "The run stopped.");
        }
      };
      handle.onReport = (tally) => {
        const log = session.offlineLog;
        if (!log) return;
        Object.assign(log.report, tally);
        if (session.player) log.report.levelTo = session.player.level;
        // Kept as it goes, so a crash still leaves the card most of what the run did.
        if (this.host.clock.now() - log.savedAt >= 30_000) this.host.offline.saveOfflineReport(session);
      };
      log("info", "offline_handover", { account: held.accountName, player: name });
      this.takeOverHeld(session, held);
      if (session.player) {
        session.offlineLog = { playerId: session.player.id, report: newReport(handle.status?.target ?? "", this.host.clock.isoNow(), session.player.level, session.player.lives), savedAt: 0 };
        this.host.offline.saveOfflineReport(session);
      }
      const refused = await runner.start(handle, spec);
      if (refused && session.offline === handle) this.host.offline.endOffline(session, refused);
    }, (err: Error) => {
      this.host.handingOver.delete(held);
      log("warn", "offline_handover_failed", { player: name, error: err.message });
      if (this.host.sessions.has(held.transport)) this.host.onDisconnect(held);
    });
    return true;
  }

  /** @internal net/server modules */
  /**
   * A login during the grace re-attaches to the held character: the same Player, still in its room, silently (no entrance line,
   * no hang-up, no penalty). The new connection inherits the held session's channel, queue and quit count; the terminal gets
   * the normal room display and prompt so the client has state.
   */
  takeOverHeld(session: Session, held: Session): void {
    const player = held.player!;
    this.host.sessions.delete(held.transport);
    if (session.channel !== undefined) this.host.world.releaseChannel(session.channel);
    session.channel = held.channel; // the player's slot in the world (tick order) is unchanged
    session.player = player;
    // console-connected-since-signin: a token resume of its own held character (a drop, a reload) keeps the Connected time;
    // a password sign-in, or taking a character back from (or handing it to) the offline runner, starts it again.
    session.enteredAt = session.viaResume && !held.offline && !session.offline && held.enteredAt ? held.enteredAt : this.host.clock.now();
    // load-telemetry-session-split: any sign-in taking back its own held character (a token resume or a password) continues
    // that person's session; a hand-over to or from the offline runner starts a new one (offline runs are not counted)
    session.playStartAt = !held.offline && !session.offline ? held.playStartAt || held.enteredAt : 0;
    session.commandQueue = held.commandQueue;
    session.quitTicks = held.quitTicks;
    session.deletedCharacter = held.deletedCharacter;
    held.player = null;
    held.channel = undefined;
    held.heldTicks = null;
    session.rejoinedHeld = session.viaResume && !held.offline && !session.offline;
    // The runner let go: its loopback link closes (the session is already gone, so the close is a no-op here).
    const runner = held.offline;
    if (runner) this.host.offline.closeOfflineReport(held, "You took the character back.", false, true);
    held.offline = null;
    if (runner) {
      this.host.offlineRunner?.stop(runner, "You took the character back.");
      held.closeSide = "server:offline-return";
      runner.socket.terminate();
    }
    // SYS-platform-beta/ws-resume-replay-gap: the character's numbered game text goes with it, and a resume gets what the dead
    // link never delivered before the look. Not from an offline run: its own text is the runner's, and the card reports it.
    const last = session.resumeLast;
    session.resumeLast = null;
    session.stream = runner ? null : held.stream;
    held.stream = null;
    // SYS-platform-beta/frozen-tab-locks-character: a page that did not see this stream is another page, so the stream gets a new
    // id. The old page still knows the old one, and with it would pass for this page continuing (`own`, net/server/auth.ts).
    if (session.stream && last?.stream !== session.stream.id) session.stream.id = newStreamId();
    session.nameStream();
    const replayed = last ? session.replayAfter(last) : 0;
    this.host.playerSessions.set(player.id, session);
    this.host.updateSessionSpLabel(session);
    log("info", "reconnect_takeover", { account: session.accountName, player: player.name, ...(last ? { replayed } : {}) });
    this.host.execLook(session);
    session.sendPrompt();
    this.host.maint.sendPendingRestart(session);
  }
}
