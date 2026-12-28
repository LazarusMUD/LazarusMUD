/**
 * The player tick subsystems the loop registers: action delay, regen, energy, medium tick, inactivity, saves, bot roster.
 * Moved verbatim from net/server.ts (SYS-platform-beta/engine-server-ts-split); state other parts use stays on GameServer
 * (`this.x` became `this.host.x`).
 */
import { logError } from "@lazarus/protocol/log";
import { knockdownFastCycle, TRN_ALWAYS } from "../../combat/pvpRound.js";
import { performPendingMove } from "../../commands/move.js";
import { pollFollower } from "../../commands/moveFollow.js";
import { dropParty } from "../../commands/party.js";
import { sysopOptions } from "../../data/sysopOptions.js";
import type { Subsystem } from "../../loop.js";
import { ownText } from "../../originals/text.js";
import { mediumRoomCast } from "../../quests/host.js";
import type { Player } from "../../types/player.js";
import {
  createEnergyRegenSubsystem as makeEnergyRegenSubsystem, createMediumTickSubsystem as makeMediumTickSubsystem,
  createRegenSubsystem as makeRegenSubsystem, type PlayerTickDeps, restingRegenStep,
} from "../../world/playerTicks.js";
import type { GameServer } from "../server.js";

/** WCCMMUD.MSG `INACHUP`, the line of an inactivity hang-up: the entry less its last line end, else our words. */
const inactivityText = (): string => ownText("cnf:INACHUP")?.replace(/\n$/, "") ?? "\x1b[0m\nYou did nothing for a while, so the game closed your connection.\n";

/** The GameServer members TickSubsystems reaches (state stays on GameServer). */
export type TickSubsystemsHost = Pick<GameServer,
  | "botRoster"
  | "broadcastToRoom"
  | "cmds"
  | "commandContext"
  | "executePlayerDeath"
  | "gameData"
  | "getSession"
  | "keptStarts"
  | "lifecycle"
  | "offline"
  | "onDisconnect"
  | "openForPlayers"
  | "partyIo"
  | "playerDb"
  | "playerSessions"
  | "preAuth"
  | "sessions"
  | "sweepInactivity"
  | "world"
>;

export class TickSubsystems {
  constructor(private readonly host: TickSubsystemsHost) {}

  /**
   * `_BACKGROUND_INACTIVITY`, rescheduled every INACTIVE seconds (option 0x3d, shipped 900, 60..32000)
   * each in-game user without the mark gets it; one still marked from the previous sweep (no typed line since) is
   * sent off with INACHUP (`BYENOW`, WCCMMUD.MSG) as a quiet logoff (net/server/connections.ts `QuietLogoff`), no hang-up. So the idle limit is 1-2 intervals. The
   * DLL exempts holders of the sysop key (`[user*8+1]`, set at entry by `HASKEY`): no-finding: the
   * engine has no host keys, so no one is exempt. SYS-host-services/inactivity-kick.
   */
  createInactivitySubsystem(intervalSeconds = 900): Subsystem {
    return { name: "inactivity", cadence: intervalSeconds, update: () => this.host.sweepInactivity() };
  }

  sweepInactivity(): void {
    for (const s of [...this.host.sessions.values()]) {
      if (!s.player) continue; // in the game
      if (s.heldTicks !== null) continue; // a dropped link: it ends as a hang-up when its grace runs out, never quietly here (the original hung it up at the drop)
      if (!s.inactiveMark) {
        s.inactiveMark = true;
        continue;
      }
      s.sendText(inactivityText());
      s.closeSide = "server:inactivity";
      this.host.onDisconnect(s);
      s.transport.close();
    }
  }

  /**
   * The autosave: every character in the game, whether or not anything marked it `dirty`, as `_SAVE_CHARACTERS` does (no change
   * check, `background_other`). A pass that trusted the flag skipped health, mana and spell time, which change in
   * dozens of places that set none (SYS-persistence/health-change-not-saved). Nor would comparing rows skip anyone: the
   * played-time count (`halfMinutes`) moves every 30 s. Batching by cursor stays out (host pacing, ADR-0015).
   */
  createSaveSubsystem(): Subsystem {
    return {
      name: "save",
      cadence: 120,
      update: () => {
        if (!this.host.playerDb) return;
        const players = this.host.world.allPlayers();
        if (players.length) this.host.playerDb.savePlayers(players, (p, err) => logError("save_failed", err, { player: p.name }));
      },
    };
  }

  /**
   * `fast_update_characters` as `background_fast` runs it after `perform_kicks` (:698): channels in order, and each
   * player's WHOLE fast work in turn (`fast_update_character`, :2063) before the next channel's - the follower poll (:2086), rest regen
   * and its prompt (:2106), meditation (:2150), the knock-down rise (:2228), then the delay / queued move / typed-ahead command / quit
   * countdown (:2249). Driven (configs/background_fast_passes.json; loop.kickOrder.drivenDiff.test.ts, SYS-action-delay/kick-order-residuals):
   * a resting player's prompt goes out after a lower channel's walk and before a higher channel's, never batched into one pass per kind of work.
   */
  /**
   * The action-delay pass's walk: every player, by its session's channel (no session: its id), ties in world order.
   * SYS-platform-beta/tick-roster-sort-alloc (audit EG-15): it was copied and sorted every 1 s tick; it changes only with the
   * roster (`rosterStamp`) or the player-to-session map (`playerSessions.version`; a session's channel is fixed at connect),
   * so it is kept until one of those moves. Same order as before; under vitest every hit is rebuilt and compared.
   */
  private actionDelayWalk(): readonly Player[] {
    const roster = this.host.world.rosterStamp;
    const sessions = this.host.playerSessions.version;
    const held = this.walkCache;
    if (held && held.roster === roster && held.sessions === sessions) {
      if (process.env.VITEST === "true") {
        const fresh = this.buildActionDelayWalk();
        if (fresh.length !== held.list.length || fresh.some((p, i) => p !== held.list[i])) throw new Error("actionDelayWalk: stale cache (a roster or session write skipped its version)");
      }
      return held.list;
    }
    const list = this.buildActionDelayWalk();
    this.walkCache = { roster, sessions, list };
    return list;
  }

  private walkCache: { roster: number; sessions: number; list: readonly Player[] } | null = null;

  private buildActionDelayWalk(): Player[] {
    const channelOf = (p: Player) => this.host.playerSessions.get(p.id)?.channel ?? p.id;
    return this.host.world.allPlayers().sort((a, b) => channelOf(a) - channelOf(b));
  }

  createActionDelaySubsystem(): Subsystem {
    return {
      name: "actionDelay",
      cadence: 1,
      update: () => {
        this.host.preAuth.tickReconnectGrace();
        // restart-party-window-gated-boot: both restart windows count from the open, not the boot; a gated boot (deferOpen)
        // ticks for minutes while the edge holds its players, and a window spent then would end parties nobody could rejoin.
        if (this.host.openForPlayers) {
          this.host.preAuth.tickKeptParties();
          this.host.keptStarts?.tick();
        }
        if (this.host.keptStarts && !this.host.keptStarts.open) this.host.keptStarts = null;
        this.host.preAuth.sweepPreAuth();
        for (const player of this.actionDelayWalk()) {
          // a channel emptied by an earlier channel's pass (a quit completing) is skipped: `get_player` is NULL
          if (this.host.world.getPlayer(player.id) !== player) continue;
          const session = this.host.playerSessions.get(player.id);
          const live = session?.player === player ? session : undefined;

          // the follower poll: after the leader's own update this tick when the leader is a lower channel (its hop moved
          // the ones that could); a leader on a higher channel has not acted yet, and moves this follower from its own pass
          if (live && player.leaderId != null && live.quitTicks <= 0) pollFollower(this.host.commandContext(live, ""));

          // rest regen, meditation (their prompts and the wake line)
          restingRegenStep(this.playerTickDeps(), player);

          // the knock-down count: after meditation, before the delay. SYS-pvp/knockdown-recovery
          knockdownFastCycle(player, { user: (l) => live?.sendText(l), room: (l) => this.host.broadcastToRoom(player, l, true, TRN_ALWAYS) });

          if (!live) continue;
          if (live.quitTicks > 0) {
            this.host.lifecycle.tickQuit(live);
            continue;
          }

          // DLL `_EXECUTE_PENDING_COMMAND`: one pending command per tick once the delay is clear
          // (live 2026-09-30: a 14-command burst ran one prompt per command).
          const delayEnded = player.actionDelay === 1;
          if (player.actionDelay > 0) player.actionDelay--;
          if (player.actionDelay === 0) {
            // `_FAST_UPDATE_CHARACTER`: the move `_CMD_MOVE` queued at player[0x6e4]
            // runs on the tick the delay reaches 0, then the prompt, then one pending command.
            // (only on the tick the delay ran out: with no delay running a queued move waits, every producer sets a delay >= 1)
            const hadMove = delayEnded && player.pendingMove != null;
            if (hadMove) {
              const lowerFollowers: { run?: () => void } = {};
              performPendingMove(this.host.commandContext(live, ""), undefined, lowerFollowers);
              live.sendPrompt();
              lowerFollowers.run?.(); // the prompt first, then the followers below this user number
            }
            // While a typed password is being checked the queue waits (the original checks it at once), so a queued line runs after the answer.
            const queued = live.inputHold ? undefined : live.dequeueCommand();
            if (queued !== undefined) { // a blank line typed ahead runs as one
              this.host.cmds.handleCommand(live, queued, true);
            } else if (delayEnded && !hadMove) {
              // fast_update_character: a delay that ends with no move and nothing typed ahead shows the
              // prompt again (live 2026-10-25 rob-live: `rob` answers, then a second prompt one round later).
              live.sendPrompt();
            }
          }
        }
      },
    };
  }

  // Background-tick subsystems live in world/playerTicks.ts (P5.2). These thin
  // wrappers supply the server collaborators via `playerTickDeps()`; index.ts and
  // the harness register them unchanged.
  private playerTickDeps(): PlayerTickDeps {
    return {
      world: this.host.world,
      gameData: this.host.gameData,
      getSession: (id) => this.host.getSession(id),
      broadcastToRoom: (player, text, excludeSelf) => this.host.broadcastToRoom(player, text, excludeSelf),
      executePlayerDeath: (session, cause) => this.host.executePlayerDeath(session, "combat", cause),
      disbandParty: (player) => dropParty(this.host.partyIo(), player),
      roomCast: (player) => {
        const s = this.host.playerSessions.get(player.id);
        if (s?.player) mediumRoomCast(this.host.commandContext(s, ""));
      },
    };
  }

  createRegenSubsystem(deathThreshold?: number): Subsystem {
    return makeRegenSubsystem(this.playerTickDeps(), deathThreshold);
  }

  createEnergyRegenSubsystem(): Subsystem {
    return makeEnergyRegenSubsystem(this.playerTickDeps());
  }

  /** `spellRounds`: each player's spell rounds inside that player's pass (SYS-spells/medium-pass-player-interleave). */
  createMediumTickSubsystem(spellRounds?: (player: Player) => void): Subsystem {
    return makeMediumTickSubsystem(this.playerTickDeps(), spellRounds);
  }

  /**
   * SYS-platform-beta/bots-accounts (ADR-0031 d1, d8): once a minute, top the bot roster up to BOTLIMIT while BOTS is on, which
   * also replaces a retired bot. Host pacing (ADR-0015): no player sees when a bot's record is made. Then one bot that is
   * out of the game comes in (`playBots`), after bots gave way to people (`giveWay`).
   */
  createBotRosterSubsystem(intervalSeconds = 60): Subsystem {
    return {
      name: "bot-roster",
      cadence: intervalSeconds,
      update: () => {
        try {
          this.host.botRoster?.fill();
          if (sysopOptions.BOTS) this.host.offline.refreshBotCaps();
          this.host.offline.giveWay();
          this.host.offline.playBots();
        } catch (err) {
          logError("bot_roster_failed", err);
        }
      },
    };
  }
}
