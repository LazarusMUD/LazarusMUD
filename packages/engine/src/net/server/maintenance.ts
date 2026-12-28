/**
 * Maintenance mode, the timed close and the restart countdown, with their tick subsystems.
 * Moved verbatim from net/server.ts (SYS-platform-beta/split-server-and-database-files); state stays on GameServer, reached
 * through `MaintenanceHost` (`this.x` became `this.host.x`).
 */
import { log } from "@lazarus/protocol/log";
import type { Subsystem } from "../../loop.js";
import { PlayerDatabase } from "../../data/database.js";
import { Session } from "../session.js";
import {
  CLOSE_CANCELLED_LINE, CLOSE_OFFLINE_END, CLOSE_OFFLINE_END_AT, CLOSE_WARN_AT, MAINTENANCE_CLOSE_AT_KEY,
  MAINTENANCE_ON_KEY, MAINTENANCE_OPEN_LINE, MAINTENANCE_SINCE_KEY, MAINTENANCE_STAY_LINE, closingNotice,
  maintenanceLine, maintenanceLogoffLine, maintenanceState, maySignInDuringMaintenance, type MaintenanceState,
} from "../../platform/maintenance.js";
import { RESET_CANCELLED_TEXT, restartNotice } from "./shared.js";
import type { GameServer } from "../server.js";

/** SYS-platform-beta/timed-restart: platform notices for the operator's scheduled restart (no vanilla counterpart). */
const RESTART_WARN_AT = [600, 300, 60] as const;
const RESTART_NOW_TEXT = "*** The server is restarting now. Your game reconnects by itself when it is back. ***";
const RESET_NOW_TEXT = "*** The server is restarting now to reset the world. Your game reconnects by itself when it is back. ***";
const STOP_NOW_TEXT = "*** The server is shutting down now. ***";

/** The GameServer members Maintenance reaches (state stays on GameServer). */
export type MaintenanceHost = Pick<GameServer,
  | "announcementId"
  | "broadcastLine"
  | "clock"
  | "closeAtMs"
  | "offline"
  | "closeWarnedAt"
  | "logOffToList"
  | "maintenanceWasOn"
  | "offlineRunner"
  | "onDisconnect"
  | "onPlannedRestart"
  | "playerCount"
  | "playerDb"
  | "resetWorld"
  | "restartAnnounced"
  | "restartIn"
  | "restartReset"
  | "restartSaysRestart"
  | "restartStop"
  | "restartWordedStop"
  | "sessions"
  | "stopDue"
  | "stopDueIsStop"
>;

export class Maintenance {
  constructor(private readonly host: MaintenanceHost) {}

  /** @internal net/server modules */
  /**
   * SYS-platform-beta/maintenance-mode: the `maintenance` verb (admin/cli.ts queues it after writing the switch). Closed: every
   * character in the game whose account is not on the sysop's list is saved and logged off, offline runs end, and the creation
   * wizard is left; a listed account stays and is told so. Opened: the listed accounts still in are told. Idempotent.
   */
  applyMaintenance(db: PlayerDatabase): string {
    const st = maintenanceState(db);
    this.syncClose(st, true);
    if (this.host.closeAtMs != null) {
      const left = this.closeSecondsLeft();
      if (left <= 0) return this.closeNow(db);
      return `closes in ${left} s`;
    }
    const wasOn = this.host.maintenanceWasOn === true;
    this.host.maintenanceWasOn = st.on;
    const inGame = [...this.host.sessions.values()].filter((s) => s.player || s.creation);
    if (!st.on) {
      if (wasOn) {
        for (const s of inGame) if (s.player && !s.offline && s.heldTicks === null) { s.sendAnnouncement(MAINTENANCE_OPEN_LINE, ++this.host.announcementId); s.sendPrompt(); }
      }
      log("info", "maintenance_open", {});
      return "open";
    }
    let out = 0;
    let kept = 0;
    for (const s of inGame) {
      if (maySignInDuringMaintenance(st, s.accountName)) {
        if (!wasOn && s.player && !s.offline && s.heldTicks === null) { s.sendAnnouncement(MAINTENANCE_STAY_LINE, ++this.host.announcementId); s.sendPrompt(); }
        kept++;
        continue;
      }
      this.maintenanceLogoff(s, st);
      out++;
    }
    log("info", "maintenance_closed", { loggedOff: out, kept });
    return `closed: ${out} logged off, ${kept} kept`;
  }
  /** One session out for maintenance: saved where it stands (onDisconnect's maintenance branch), then back to the list. */
  private maintenanceLogoff(s: Session, st: MaintenanceState): void {
    const line = maintenanceLogoffLine(st);
    const handle = s.offline;
    if (handle) {
      // ADR-0027 decision 4's forced end, without the walk out: the runner stops and the report closes with the reason.
      if (s.offlineLog && !s.offlineLog.report.why) s.offlineLog.report.why = maintenanceLine(st);
      this.host.offline.pushRunEnd(s);
      this.host.offlineRunner?.stop(handle, maintenanceLine(st));
      this.host.offline.closeOfflineReport(s, maintenanceLine(st), false);
      s.offline = null;
      s.closeSide = "server:maintenance";
      this.host.onDisconnect(s);
      handle.socket.close(1000, "maintenance");
      return;
    }
    const linkUp = s.heldTicks === null;
    if (!linkUp) {
      s.closeSide = "server:maintenance";
      return this.host.onDisconnect(s);
    }
    s.sendText(line);
    this.host.logOffToList(s, line, "server:maintenance");
  }
  private closeSecondsLeft(): number {
    return this.host.closeAtMs == null ? 0 : Math.ceil((this.host.closeAtMs - this.host.clock.now()) / 1000);
  }
  /**
   * Take the DB's close time. A new one replaces a pending restart or stop (one countdown at a time, owner s397) and is
   * announced at once; a removed one, with the game still open, is announced as cancelled.
   */
  private syncClose(st: MaintenanceState, announce: boolean): void {
    const due = !st.on && st.closeAt ? Date.parse(st.closeAt) : NaN;
    const next = Number.isFinite(due) ? due : null;
    const prev = this.host.closeAtMs;
    this.host.closeAtMs = next;
    if (next === prev) return;
    if (next === null) {
      if (prev != null && !st.on && announce) {
        this.host.broadcastLine(CLOSE_CANCELLED_LINE);
        log("info", "maintenance_close_cancelled", {});
      }
      return;
    }
    if (this.host.restartIn !== undefined) {
      log("info", "restart_replaced_by_close", { restartIn: this.host.restartIn, stop: this.host.restartStop });
      this.callOffReset();
      this.host.restartIn = undefined;
      this.host.restartStop = false;
      this.host.restartSaysRestart = false;
    }
    const left = this.closeSecondsLeft();
    this.host.closeWarnedAt = left;
    log("info", "maintenance_close_scheduled", { seconds: left });
    // A close time read at boot is not news: the players were warned before the restart, and none is in yet.
    if (announce && left > 0) this.host.broadcastLine(closingNotice(left, st.text));
  }
  /** The countdown ran out: the switch goes on and the close runs as the console's "now" does. */
  private closeNow(db: PlayerDatabase): string {
    db.settings.setServerSetting(MAINTENANCE_ON_KEY, "1");
    db.settings.setServerSetting(MAINTENANCE_SINCE_KEY, this.host.clock.isoNow());
    db.settings.setServerSetting(MAINTENANCE_CLOSE_AT_KEY, null);
    this.host.closeAtMs = null;
    return this.applyMaintenance(db);
  }
  /**
   * One loop second of a timed close: the warnings at 10, 5 and 1 minute left; at the last minute offline runs walk out and
   * quit (ADR-0027 decision 4, as the nightly cleanup's warning ends them); at 0 the game closes.
   */
  tickClose(): void {
    const db = this.host.playerDb;
    if (!db) return;
    if (this.host.closeAtMs === undefined) this.syncClose(maintenanceState(db), false);
    if (this.host.closeAtMs == null) return;
    const left = this.closeSecondsLeft();
    if (left <= 0) {
      this.closeNow(db);
      return;
    }
    const st = maintenanceState(db);
    const crossed = CLOSE_WARN_AT.filter((at) => left <= at && at < this.host.closeWarnedAt);
    if (crossed.length) {
      const at = Math.min(...crossed);
      this.host.closeWarnedAt = at;
      this.host.broadcastLine(closingNotice(at, st.text));
    }
    if (left <= CLOSE_OFFLINE_END_AT) {
      for (const s of [...this.host.sessions.values()]) {
        if (s.offline && s.offlineWindTicks === null && !maySignInDuringMaintenance({ ...st, on: true }, s.accountName)) this.host.offline.endOffline(s, CLOSE_OFFLINE_END);
      }
    }
  }
  /** @internal net/server modules */
  /** Seconds left on a timed close, for the console's status line and the page strip. */
  pendingCloseSeconds(): number | undefined {
    return this.host.closeAtMs == null ? undefined : Math.max(0, this.closeSecondsLeft());
  }
  /** @internal net/server modules */
  /** The refusal for an account entering while the game is closed, or null when it may enter. */
  maintenanceRefusal(accountName: string): string | null {
    if (!this.host.playerDb) return null;
    const st = maintenanceState(this.host.playerDb);
    return maySignInDuringMaintenance(st, accountName) ? null : maintenanceLine(st);
  }
  /** @internal net/server modules */
  /** A listed account entering while the game is closed is told it is closed. */
  sendMaintenanceStay(session: Session): void {
    if (!this.host.playerDb || !session.player || !maintenanceState(this.host.playerDb).on) return;
    session.sendAnnouncement(MAINTENANCE_STAY_LINE, ++this.host.announcementId);
    session.sendPrompt();
  }
  /** @internal net/server modules */
  /** Audit gap 35: a player entering during a countdown is told the time left (the broadcasts went out before). */
  sendPendingRestart(session: Session): void {
    const closeIn = this.pendingCloseSeconds();
    if (closeIn && session.player && this.host.playerDb) {
      session.sendAnnouncement(closingNotice(closeIn, maintenanceState(this.host.playerDb).text), ++this.host.announcementId);
      session.sendPrompt();
    }
    if (this.host.restartIn === undefined || this.host.restartIn === 0 || !session.player) return;
    session.sendAnnouncement(restartNotice(this.host.restartIn, this.host.restartWordedStop, this.host.restartReset), ++this.host.announcementId);
    session.sendPrompt();
  }
  /** @internal net/server modules */
  /**
   * SYS-platform-beta/reset-world: the pending countdown no longer resets the world. Players who were told of the reset are
   * told it is off. True when there was one.
   */
  callOffReset(): boolean {
    if (!this.host.restartReset) return false;
    this.host.restartReset = false;
    if (this.host.restartAnnounced) this.host.broadcastLine(RESET_CANCELLED_TEXT);
    log("info", "world_reset_called_off", {});
    return true;
  }
  /** Seconds left on a pending restart, for the console's status line. */
  pendingRestartSeconds(): number | undefined {
    return this.host.restartIn;
  }
  /** One loop second of the restart countdown; `elapsed` 0 fires a due restart without counting down. */
  tickRestart(elapsed = 1): void {
    if (this.host.restartIn === undefined) return;
    this.host.restartIn = Math.max(0, this.host.restartIn - elapsed);
    if (this.host.restartIn === 0) {
      this.host.restartIn = undefined;
      const reset = this.host.restartReset;
      // The one place the next boot is asked to reset. Not written: nothing resets, so the server stays up and says so.
      const error = reset ? this.host.resetWorld?.ask(this.host.playerDb) ?? null : null;
      if (error !== null) {
        log("error", "world_reset_failed", { error, note: "nothing was reset; the server did not restart" });
        this.callOffReset();
        this.host.restartAnnounced = false;
        return;
      }
      this.host.restartReset = false;
      this.host.restartAnnounced = false;
      if (this.host.restartStop) {
        // The console's timer sees stopDue and runs `docker stop` (SIGTERM saves everyone); an exit here would be
        // restarted by docker (`restart: unless-stopped`).
        const worded = this.host.restartWordedStop;
        this.host.restartStop = false;
        this.host.restartSaysRestart = false;
        this.host.stopDue = true;
        this.host.stopDueIsStop = worded;
        this.host.broadcastLine(worded ? STOP_NOW_TEXT : RESTART_NOW_TEXT);
        log("info", "planned_stop", { players: this.host.playerCount() });
        return;
      }
      this.host.broadcastLine(reset ? RESET_NOW_TEXT : RESTART_NOW_TEXT);
      // The watchdog reads this record to tell the restart from a crash (platform/watchdog.ts).
      log("info", "planned_restart", { players: this.host.playerCount(), ...(reset ? { reset } : {}) });
      this.host.onPlannedRestart?.();
      return;
    }
    if (elapsed > 0 && (RESTART_WARN_AT as readonly number[]).includes(this.host.restartIn)) this.host.broadcastLine(restartNotice(this.host.restartIn, this.host.restartWordedStop, this.host.restartReset));
  }
  createRestartSubsystem(): Subsystem {
    // The restart last: at 0 it shuts the server down within this call, and the close would then read a closed database.
    return { name: "restart", cadence: 1, update: () => { this.tickClose(); this.tickRestart(); } };
  }
}
