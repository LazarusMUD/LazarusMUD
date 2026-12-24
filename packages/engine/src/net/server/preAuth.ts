/**
 * Pre-auth sockets (count, evict the oldest, sweep), kept parties and the reconnect grace, ticked by the server.
 * Moved verbatim from net/server.ts (SYS-platform-beta/split-server-and-database-files); state stays on GameServer, reached
 * through `PreAuthHost` (`this.x` became `this.host.x`).
 */
import { log } from "@lazarus/protocol/log";
import type { Player } from "../../types/player.js";
import { partyView } from "../../commands/party.js";
import { Session } from "../session.js";
import type { GameServer } from "../server.js";

/** The GameServer members PreAuth reaches (state stays on GameServer). */
export type PreAuthHost = Pick<GameServer,
  | "clock"
  | "gameData"
  | "handingOver"
  | "keptParties"
  | "limits"
  | "onDisconnect"
  | "partyIo"
  | "playerSessions"
  | "sessions"
  | "turnstileBusy"
  | "world"
>;

export class PreAuth {
  constructor(private readonly host: PreAuthHost) {}

  /** A5: a socket with no account, no character, no sign-in or creation in progress (it may still be about to sign in). */
  private isPreAuth(s: Session): boolean {
    return s.accountId === null && !s.player && !s.offline && !s.authPending && s.creation.step === "none" && !this.host.turnstileBusy.has(s);
  }
  /**
   * SYS-platform-beta/edge-gateway-process (plan §4 `authed`): the edge enforces the pre-login cap and deadline, so it is told
   * once a session leaves that state (and again when the account name is known; the transport drops repeats). The engine's
   * own A5 checks stay as the backstop, including for a socket that falls back to pre-login after a failed password.
   */
  noteAuthed(s: Session): void {
    if (!this.isPreAuth(s)) s.transport.authed?.(s.accountName ?? null);
  }
  /** Closes the longest-open socket that has not signed in (A5's cap). */
  evictOldestPreAuth(): void {
    let oldest: Session | null = null;
    for (const s of this.host.sessions.values()) if (this.countsPreAuth(s) && (!oldest || s.openedAt < oldest.openedAt)) oldest = s;
    if (!oldest) return;
    log("warn", "preauth_evicted", { ip: oldest.ip });
    oldest.closeSide = "server:preauth-evicted";
    this.host.onDisconnect(oldest);
    oldest.transport.close(1013, "Too many connections");
  }
  preAuthCount(): number {
    let n = 0;
    for (const s of this.host.sessions.values()) if (this.countsPreAuth(s)) n++;
    return n;
  }
  /**
   * A5's cap counts (and evicts) pre-login sockets, less a held link client (SYS-platform-beta/edge-relink-preauth-cap): at a
   * relink the edge opens every held player again before any can resend its resume, so past the cap A5 closed held players.
   * The edge already leaves them out of its own cap; the pre-login deadline (sweepPreAuth) still closes one that never resumes.
   */
  private countsPreAuth(s: Session): boolean {
    return this.isPreAuth(s) && !s.transport.held;
  }
  /** A5 (SYS-platform-beta/auth-preauth-socket-deadline): closes sockets that stayed unauthenticated past `preAuthDeadlineMs` (the injected clock). */
  sweepPreAuth(): void {
    const cutoff = this.host.clock.now() - this.host.limits.preAuthDeadlineMs;
    for (const s of this.host.sessions.values()) { // onDisconnect deletes the current entry: safe while iterating a Map
      if (s.transport.authed) this.noteAuthed(s); // a sign-in that finished off the frame path (a queued password check)
      if (s.openedAt > cutoff || !this.isPreAuth(s)) continue;
      log("info", "preauth_deadline", { ip: s.ip });
      s.closeSide = "server:preauth-deadline";
      this.host.onDisconnect(s);
      s.transport.close(1000, "Not signed in");
    }
  }
  /** edge-restart-party-kept: the window's countdown; at its end the members not back leave their parties. */
  tickKeptParties(): void {
    if (!this.host.keptParties) return;
    const touched = this.host.keptParties.tick(this.host.partyIo());
    if (!this.host.keptParties.open) this.host.keptParties = null;
    this.pushParties(touched);
  }
  /** @internal net/server modules */
  /** The group panel of each player whose party a restart re-linked or ended. */
  pushParties(players: Player[]): void {
    for (const p of players) this.host.playerSessions.get(p.id)?.syncParty(partyView(this.host.world, this.host.gameData, p));
  }
  /** One game tick of every held session: the grace runs out into the vanilla hang-up; a held session with no character left (a final death) ends. */
  tickReconnectGrace(): void {
    for (const s of [...this.host.sessions.values()]) {
      if (s.heldTicks === null || this.host.handingOver.has(s)) continue;
      s.heldTicks--;
      if (s.heldTicks > 0 && s.player) continue;
      // Owner s477 (ADR-0027 amended): a drop never hands over to the offline runner; only the player's own `go` does.
      this.host.onDisconnect(s);
    }
  }
}
