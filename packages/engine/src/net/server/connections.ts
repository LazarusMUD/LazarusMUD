/**
 * A connection's life: opening, frames, transport kicks, hang-ups, quiet logoffs and leaving the game.
 * Moved verbatim from net/server.ts (SYS-platform-beta/engine-server-ts-split); state other parts use stays on GameServer
 * (`this.x` became `this.host.x`).
 */
import { parseClientFrame } from "@lazarus/protocol/clientValidate";
import { BEAT_FRAME } from "@lazarus/protocol/heartbeat";
import { maskIp } from "@lazarus/protocol/ipMask";
import { limitKey as ipLimitKey } from "@lazarus/protocol/limitKey";
import { log } from "@lazarus/protocol/log";
import { CLOSE_TO_LIST } from "@lazarus/protocol/messages";
import { metrics } from "@lazarus/protocol/metrics";
import type { SessionTransport, TransportCause } from "@lazarus/protocol/transports/sessionTransport";
import { cleanupAutocombatWhenUserLeaves } from "../../combat/killCredit.js";
import { C, tellListeners } from "../../commands/colors.js";
import { expProgress } from "../../commands/exp.js";
import { inventoryView } from "../../commands/inventory.js";
import { leaveParty } from "../../commands/party.js";
import { deathHpInForce, sysopOptions } from "../../data/sysopOptions.js";
import { dllLine } from "../../originals/text.js";
import { REVOKE_TEXT } from "../../platform/bans.js";
import { loadTelemetry } from "../../platform/loadTelemetry.js";
import { welcomeLine } from "../../platform/systemName.js";
import { givenName } from "../../player/names.js";
import { packNumbers, packNumbersKey } from "../../player/packNumbers.js";
import { hearsEntrances } from "../../player/prefs.js";
import type { Player } from "../../types/player.js";
import { dismissUsersAngels } from "../../world/dismissAngels.js";
import { applyHangup, arenaSafeIn, hangupBroadcast, hangupCombatState, hangupKills } from "../../world/hangup.js";
import { clearSearchFlags } from "../../world/hiddenSearch.js";
import { deriveCapabilities } from "../capabilities.js";
import { gameFullText } from "../creation.js";
import { OccupantsView } from "../occupants.js";
import { roomRead, woundRead } from "../../commands/silentLook.js";
import { selfView } from "../selfView.js";
import { Session } from "../session.js";
import type { GameServer } from "../server.js";

/** The side of a close the server did not start, from its WebSocket code (RFC 6455 §7.4.1). */
export function closeSideOf(code: number): string {
  if (code === 1000 || code === 1001) return "client";
  if (code === 1005 || code === 1006) return "network-or-proxy"; // no close frame reached us
  return `client:${code}`;
}

/**
 * Server-side ends that save where the character stands with no hang-up (no HUPROU, relocation or the disconnected broadcast).
 * `server:shutdown` is stop(): a planned restart (a deploy; with the edge the client is held and resumes) is a quiet logoff
 * (owner rule s503, SYS-platform-beta/edge-restart-hangup-penalty). The nightly cleanup is no shutdown: by default (D-030,
 * CLEANKICK off) it runs with everyone kept online; only the sysop's opt-in CLEANKICK yes (vanilla) hangs up
 * (`server:nightly-cleanup`).
 * `server:inactivity` is the idle check: background_inactivity puts the user at the main menu before byenow, so
 * ljngame_huprou (substt >= SUBST_PLAYING) skips its whole realm half (SYS-host-services/idle-kick-quiet).
 */
export type QuietLogoff = "server:maintenance" | "server:game-full" | "server:shutdown" | "server:inactivity";

const isQuietLogoff = (side: string | null): boolean =>
  side === "server:maintenance" || side === "server:game-full" || side === "server:shutdown" || side === "server:inactivity";

/** The GameServer members Connections reaches (state stays on GameServer). */
export type ConnectionsHost = Pick<GameServer,
  | "broadcastToRoom"
  | "clientData"
  | "clock"
  | "commandContext"
  | "executePlayerDeath"
  | "facts"
  | "gameData"
  | "gameSpeed"
  | "guarded"
  | "handingOver"
  | "hangUpSession"
  | "lag"
  | "limits"
  | "logOffToList"
  | "msgs"
  | "noteDropStats"
  | "offline"
  | "onDisconnect"
  | "partyIo"
  | "playerDb"
  | "playerSessions"
  | "preAuth"
  | "prfCarry"
  | "rng"
  | "sessions"
  | "sessionsOfAccount"
  | "startsHandedOn"
  | "stopping"
  | "world"
>;

export class Connections {
  constructor(private readonly host: ConnectionsHost) {}

  sessionsOfAccount(accountId: number): Session[] {
    return [...this.host.sessions.values()].filter((s) => s.accountId === accountId);
  }

  /**
   * auth-abuse-review A4 (SYS-platform-beta/auth-live-sessions-on-revoke): a revoke deletes token rows, which a socket already in
   * the game no longer needs, so each live session of the account the revoke covered (`revoked`: all but this device's token,
   * one device, or all) is hung up with the revoke's reason, as the console's sign-out does. A hang-up, not a quiet logoff, so changing
   * the password from another device can't lift a character out of a fight (vanilla's hang-up rules apply).
   */
  hangUpRevoked(accountId: number, reason: keyof typeof REVOKE_TEXT, except: Session, revoked: (s: Session) => boolean = () => true): void {
    for (const s of this.host.sessionsOfAccount(accountId)) {
      if (s === except || !revoked(s)) continue;
      this.host.hangUpSession(s, REVOKE_TEXT[reason], "server:revoked", true);
    }
  }

  /** Plain line, then the same clean teardown the inactivity hang-up uses. */
  /** `expired`: the account's sign-ins were revoked with it (a ban, a sign-out), so the client goes to sign-in, not Reconnect. */
  hangUpSession(s: Session, text: string, side: string, expired = false): void {
    s.sendText(text);
    s.sendClosing(text, expired);
    s.closeSide = side;
    this.host.onDisconnect(s);
    s.transport.close();
  }

  onConnection(t: SessionTransport): void {
    const ip = t.ip;
    // SYS-platform-beta/rate-limits: per-IP connection cap (the in-process harness has no address and is exempt).
    if (ip !== "local") {
      let open = 0;
      for (const s of this.host.sessions.values()) if (ipLimitKey(s.ip) === ipLimitKey(ip)) open++;
      if (open >= this.host.limits.maxConnectionsPerIp) {
        log("warn", "connection_refused", { ip, reason: "per-ip cap", open });
        t.close(1013, "Too many connections");
        return;
      }
    }
    // auth-abuse-review A5: a server-wide cap on sockets that have not signed in (the in-process harness is counted too, so a
    // test can fill it). At the cap the oldest idle one goes, not the newcomer: a refusal would let one network that fills the
    // pool keep every real player out (s459 security review).
    if (this.host.preAuth.preAuthCount() >= this.host.limits.maxPreAuthSockets) this.host.preAuth.evictOldestPreAuth();
    const session = new Session(t);
    session.channel = this.host.world.reserveChannel();
    session.ip = ip;
    session.userAgent = t.userAgent;
    session.openedAt = this.host.clock.now();
    session.capabilitiesOf = (player) => deriveCapabilities(player, this.host.gameData);
    session.operatorOptionsOf = () => this.host.world.effectiveOptions();
    session.dataTagsOf = this.host.clientData ? () => this.host.clientData!.tags() : null;
    session.originalsOf = () => this.host.facts.clientOriginalsSet();
    session.gameSpeed = this.host.gameSpeed;
    session.expOf = (player) => expProgress(player, this.host.gameData);
    session.selfOf = (player) => selfView(player, this.host.gameData);
    session.packOf = (player) => inventoryView(player, this.host.gameData);
    session.roomReadOf = (shown) => roomRead(this.host.commandContext(session, ""), shown);
    session.woundReadOf = (shown, name) => woundRead(this.host.commandContext(session, ""), shown, name);
    session.packNumbersOf = (player) => ({ key: packNumbersKey(player, this.host.gameData), build: () => packNumbers(player, this.host.gameData) });
    session.occupants = new OccupantsView(this.host.world, this.host.gameData);
    session.prfCarry = this.host.prfCarry;
    this.host.sessions.set(t, session);

    let droppedFieldsLogged = false;
    t.onFrame((raw) => {
      session.lastInboundAt = this.host.clock.now();
      // SYS-platform-beta/client-message-validator: not JSON, or not a ClientMessage (unknown type, missing or wrong-kind
      // field): no handler sees it. A field the union doesn't name (an old tab's retired field) is dropped, not refused, and
      // logged once per connection by type and field name only (never the values).
      const frame = parseClientFrame(raw);
      if (!frame) {
        session.sendError("The server could not read that request. Reload the page, then try again.");
        return;
      }
      const msg = frame.msg;
      if (frame.stripped.length && !droppedFieldsLogged) {
        droppedFieldsLogged = true;
        // Capped: the names come from the client.
        log("warn", "client_fields_dropped", { type: msg.type, fields: frame.stripped.slice(0, 10).map((f) => f.slice(0, 40)) });
      }
      // SYS-platform-beta/perf-bench: cmd_reply_ms = a command frame's synchronous handling, its panel sync included (event-loop
      // queueing is loop_delay_ms; a queued move's game pacing is not counted). Host metric, timed only while metrics are on.
      const startedAt = metrics.enabled && msg.type === "command" ? performance.now() : -1;
      // SYS-platform-beta/error-isolation: a handler that throws is logged with its stack; the session lives on.
      this.host.guarded(session, `message:${String(msg.type)}`, () => this.host.msgs.onMessage(session, msg));
      if (startedAt >= 0) metrics.observe("cmd_reply_ms", performance.now() - startedAt);
      if (t.authed) this.host.preAuth.noteAuthed(session);
    });

    t.onPong((rttMs) => {
      session.lastPongAt = this.host.clock.now();
      if (rttMs !== null) this.host.lag.record(t, rttMs, performance.now());
    });

    t.onClose((code: number, reason: string, cause: TransportCause | null) => {
      this.host.lag.forget(t);
      if (cause) this.onTransportKick(session, cause);
      // SYS-platform-beta/disconnect-close-logging: who closed (closeSide is set before every server-initiated close), the
      // WebSocket code (1000/1001 = client, 1005/1006 = no close frame: network or proxy) and how long the socket lived.
      log("info", "socket_close", {
        account: session.accountName, player: session.player?.name ?? null, ip: maskIp(session.ip), code, // privacy-close-ip-mask: routine close, masked
        reason: reason || null, side: session.closeSide ?? closeSideOf(code), ageMs: this.host.clock.now() - session.openedAt,
        // SYS-platform-beta/ws-drop-diagnostics: a keepalive or probe drop says how long the link had been silent
        ...(session.dropStats ?? {}),
      });
      // SYS-platform-beta/metrics-collect: 1005/1006 = the socket fell (no close frame); anything else was closed.
      metrics.count(code === 1005 || code === 1006 ? "sockets_dropped" : "sockets_closed");
      this.onSocketClose(session);
    });

    session.sendText(welcomeLine(this.host.playerDb));
  }

  /**
   * The transport ended a link on its own (plan §3 rule 3). A missed keepalive or a full outbound buffer is the network's
   * fault: the reconnect grace holds the character (onSocketClose). A rate-limit kick ends the session at once, no grace.
   */
  private onTransportKick(session: Session, cause: TransportCause): void {
    session.closeSide = `server:${cause}`;
    // the edge closed a socket that never signed in (A5, the same events as the engine's own sweep and eviction below)
    if (cause === "preauth-evicted" || cause === "preauth-deadline") {
      log(cause === "preauth-evicted" ? "warn" : "info", cause === "preauth-evicted" ? "preauth_evicted" : "preauth_deadline", { ip: session.ip });
      this.host.onDisconnect(session);
      return;
    }
    if (cause === "rate-limit") {
      log("warn", "rate_limited", { ip: session.ip, account: session.accountName });
      this.host.onDisconnect(session);
      return;
    }
    if (cause === "slow-client") log("warn", "slow_client", { ip: session.ip, account: session.accountName, ageMs: this.host.clock.now() - session.openedAt });
    this.host.noteDropStats(session);
  }

  /**
   * The train editor's exit into a full realm (-2367): the white game-full line, then vanilla's main menu
   * which is the web character list (D-021). Saved where it stands with no hang-up (onDisconnect's quiet branch), and the
   * client goes to its list with the line. SYS-character-creation/train-stats-exit-game-full.
   */
  logOffGameFull(s: Session): void {
    s.sendText(`\x1b[1;37m${gameFullText()}`);
    this.host.logOffToList(s, gameFullText(), "server:game-full");
  }

  /** Saved and out of the realm without a hang-up, then the client's character list with `line` (CLOSE_TO_LIST). */
  logOffToList(s: Session, line: string, side: QuietLogoff): void {
    s.sendClosing(line);
    s.closeSide = side;
    this.host.onDisconnect(s);
    s.transport.close(CLOSE_TO_LIST, side);
  }

  /**
   * An unexpected socket close (SYS-quit-reroll-disconnect/reconnect-grace, owner 2026-11-05). A character in play is held for
   * the RECONNECT option's ticks exactly as if the link were up, then `onDisconnect` runs the vanilla hang-up. Everything else
   * ends at once: no character yet, `RECONNECT` 0, a server stop. Quit, kick, ban, inactivity and the nightly cleanup have
   * already run `onDisconnect` before they close the socket, so the session is gone and this is a no-op for them.
   */
  private onSocketClose(session: Session): void {
    if (!this.host.sessions.has(session.transport)) return;
    if (this.host.handingOver.has(session)) return; // the player's `go` closed it: the runner is taking the character
    const grace = sysopOptions.RECONNECT;
    if (!session.player || this.host.stopping || grace <= 0) return this.host.onDisconnect(session);
    session.heldTicks = grace;
    console.log(`${session.player.name} link dropped; held ${grace} ticks.`);
  }

  /**
   * SYS-platform-beta/ws-app-heartbeat: one beat frame to each open signed-in socket, every LAG_PING_MS (the lag ping's
   * interval). Sent raw: no dispatcher, panel sweep or prompt refresh. A pre-auth or lobby socket has no liveness check to feed.
   */
  sendBeats(): void {
    for (const [t, s] of this.host.sessions) {
      if (s.accountName && t.isOpen) t.send(BEAT_FRAME);
    }
  }

  /** SYS-platform-beta/ws-drop-diagnostics: what the server last heard on a socket it is about to drop as dead. */
  noteDropStats(session: Session): void {
    const now = this.host.clock.now();
    session.dropStats = {
      lastInboundAgoMs: session.lastInboundAt ? now - session.lastInboundAt : null,
      lastPongAgoMs: session.lastPongAt ? now - session.lastPongAt : null,
      bufferedAmount: session.transport.buffered,
    };
  }

  /** SYS-platform-beta/load-telemetry-counters: a person's character left the game (quit, hang-up, deleting death). */
  noteSessionEnded(session: Session, player: Player): void {
    const start = session.playStartAt || session.enteredAt;
    if (session.bot || player.bot || session.offline || start <= 0) return;
    if (this.host.stopping && this.host.startsHandedOn.has(player.id)) return; // the next engine ends it (load-telemetry-session-split)
    loadTelemetry.sessionEnded(this.host.clock.now() - start);
  }

  onDisconnect(session: Session): void {
    // Idempotent: the opt-in CLEANKICK cleanup (D-030 off by default) hangs sessions up synchronously, then their socket close re-enters.
    if (!this.host.sessions.delete(session.transport)) return;
    // An offline character left: by `quit` (the player is already detached) or a hang-up (the worker died, the link dropped).
    if (session.offline) this.host.offline.closeOfflineReport(session, "Autopilot stopped.", session.player === null);
    if (session.player) {
      const p = session.player;
      // The character leaves the game: an offline run the player armed ends with it (ADR-0027: per run).
      this.host.playerDb?.setOfflineRun(p.id, null);
      console.log(`${p.name} disconnected.`);
      // _LJNGAME_HUPROU (world/hangup.ts): branch + ExitRoom relocation + hung-up flag, then the
      // game-wide disconnected line, no hidden check, and no left-the-Realm line
      // (oracle 2026-10-10). Its recipients' SET ENTRANCES filter (player+0x7b7 & 1, `_TELL_GAME` mask 1) is
      // applied below. `_CHECK_KILL_USER` follows in the DLL (see below the broadcast).
      const { inAutocombat, beingAttacked, inPvp } = hangupCombatState(p, this.host.world.allPlayers());
      const leftRoom = p.room;
      // A quiet logoff saves the character where it stands: not a hang-up, so no HUPROU penalty, relocation or "just
      // disconnected!!!" line. Four ends take it: the idle check (SYS-host-services/idle-kick-quiet), a restart or stop (stop(), owner rule s503,
      // SYS-platform-beta/edge-restart-hangup-penalty), "Close the game" (SYS-platform-beta/maintenance-mode) and the train exit
      // into a full realm (SYS-character-creation/train-stats-exit-game-full).
      const maintenance = isQuietLogoff(session.closeSide);
      if (!maintenance) {
        // `ljngame_huprou`, before the protected-room test. A quiet end never calls it: what the player had found
        // stays found, for load_player zeroes his ST_SEARCHED and nobody takes him off the room's count.
        clearSearchFlags(p, this.host.world.getRoom(p.room));
        applyHangup(p, this.host.world.getRoom(p.room), inAutocombat, beingAttacked, {
          options: sysopOptions, rng: this.host.rng, world: this.host.world, gameData: this.host.gameData, inPvp,
        }, arenaSafeIn(this.host.world));
        const hearers = [...this.host.playerSessions].filter(([pid, s]) => pid !== p.id && !!s.player && hearsEntrances(s.player)).map(([, s]) => s);
        tellListeners(this.host.prfCarry, hearers, (s) => {
          s.sendText(`${C.bWhiteNb}${hangupBroadcast(givenName(p))}`);
          s.sendPrompt();
        });
      }
      // `_CHECK_KILL_USER`: at HP 0 or below but above DEATHHP it only lets go of the dragged player (+0x6e6
      // 0xffff), which the save keeps. At or below DEATHHP (only a punished hang-up gets there: world/hangup.ts `hangupKills`) it
      // kills at once, in the room the hang-up left him in: the killed line, "is dead." to the room, then the death pipeline
      // (SYS-quit-reroll-disconnect/punhup-death).
      if (!maintenance && hangupKills(p, deathHpInForce())) {
        session.sendText(`\x1b[1;31;40m${dllLine("1118:113c")}`);
        this.host.broadcastToRoom(p, `\x1b[1;31;40m\r\n${givenName(p)} is dead.`, true);
        this.host.executePlayerDeath(session, "combat", "Disconnected during a fight");
      } else if (p.hp <= 0) p.dragging = null;
      // the last life leaves session.player null: performPlayerDeath deleted the character, so only the save is skipped below
      const alive = session.player !== null;
      // `_CLEANUP_WHEN_USER_LEAVES`: `_STOP_FOLLOWING(me, 0xffff)` disbands the leaver's party. A train editor's exit into a
      // full realm tells the followers nothing: vanilla captured s483 (character-creation.md "2026-11-19 (s483)"), the party is
      // gone with no no-longer-following line, because the editor has cleared PS_VALIDATED, which
      // cleanup_when_user_leaves tests first. Quit and hang-up tell them (captured s540), and so does the idle
      // check: ljngame_huprou's last block (:5453) runs in any substate, and stop_following(-1) tests only the followers' one.
      // A restart's own leave here (edge-restart-party-kept) reaches nobody: a ws client is already closed with 1012 and a held
      // link has ended; the next engine re-links the party from stop()'s snapshot (net/restartParties.ts).
      const silentParty = session.closeSide === "server:game-full";
      leaveParty(silentParty ? { ...this.host.partyIo(), tell: () => {} } : this.host.partyIo(), p);
      cleanupAutocombatWhenUserLeaves(this.host.world, p); // kill_autocombat_against(p), then his own
      dismissUsersAngels(this.host.world, this.host.gameData, p);
      p.combatTarget = null;
      p.autocombatMonster = null;
      p.autocombatPlayer = null;
      p.resting = false;
      p.meditating = false;
      p.actionDelay = 0;
      p.pendingMove = null;
      if (alive && this.host.playerDb) {
        this.host.playerDb.savePlayer(p);
      }
      this.host.world.getRoom(leftRoom)?.players.delete(p.id); // the room left, not the ExitRoom
      this.host.world.getRoom(p.room)?.players.delete(p.id); // a hang-up death respawned him (punhup-death)
      this.noteSessionEnded(session, p);
      this.host.world.removePlayer(p.id);
      this.host.playerSessions.delete(p.id);
    }
    if (session.channel !== undefined) this.host.world.releaseChannel(session.channel);
  }
}
