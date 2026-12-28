/**
 * Bot sessions: starting a bot session and its offline run.
 * Moved verbatim from net/server.ts (SYS-platform-beta/server-ts-split); state stays on GameServer, reached through
 * `BotSessionsHost` (`this.x` became `this.host.x`).
 */
import type { OfflineHandle, OfflineRunner } from "../../offline/offlineRunner.js";
import { log, logError } from "@lazarus/protocol/log";
import { sysopOptions } from "../../data/sysopOptions.js";
import { botNoteToLog } from "../../platform/bots/notes.js";
import { type GameData, roomKey } from "../../types/templates.js";
import { Session } from "../session.js";
import { totalCopperOnHand } from "../../commands/currency.js";
import { bookBalance } from "../../commands/bank.js";
import { BOT_POCKET_UNTIL, BOT_RUN_SETTINGS, botPicks, botUnarmedPicks } from "../../platform/bots/governor.js";
import { botKit, botUnarmed } from "../../platform/bots/kit.js";
import { botStatGoals } from "../../platform/bots/statGoals.js";
import { BOT_PLAN_WAIT_MS, BOT_REST_MS } from "./shared.js";
import { isDowned } from "../../commands/downedGate.js";
import type { Player } from "../../types/player.js";
import { insideAutocombat } from "../../player/autocombat.js";
import type { SessionTransport } from "@lazarus/protocol/transports/sessionTransport";
import { PlayerDatabase } from "../../data/database.js";
import type { Clock } from "../../util/rng.js";
import type { AccountFlow } from "./account.js";
import type { OfflineRuns } from "./offline.js";

/**
 * The stops after which a bot leaves for `BOT_REST_MS`: it died, a player attacked it, it ran from a fight with nowhere left to go, or
 * people hunt every loop it was offered (web-client HeadlessClient.ts `LOOPS_TAKEN`). After any other it is
 * alive and only without a plan, so it stays in (SYS-platform-beta/bots-quit-no-lap-in-reach).
 */
const LEAVES_AFTER = /^The character was killed|you died|attacked you|nowhere safe to run|no safe room found|^Players hunt every loop/;

/** The GameServer members BotSessions reaches (state stays on GameServer). */
export interface BotSessionsHost {
  sessions: Map<SessionTransport, Session>;
  stopping: boolean;
  playerDb: PlayerDatabase | null;
  clock: Clock;
  gameData: GameData;
  connectLocal(t: SessionTransport): Session;
  offlineRunner: OfflineRunner | null;
  offline: OfflineRuns;
  readonly botsStarting: Set<Session>;
  readonly botStartGen: WeakMap<Session, number>;
  readonly botsEntering: Set<number>;
  readonly account: AccountFlow;
}

export class BotSessions {
  constructor(private readonly host: BotSessionsHost) {}

  /**
   * Opens a loopback session on the runner's worker for a bot account and enters its character as a sign-in would
   * (`enterAccount`: maintenance, a full game and the duplicate rules all apply); the runner then plays a loop the planner
   * makes for it where it stands (the `planned` pick). Resolves with why it didn't enter, or null.
   */
  async startBotSession(accountId: number, accountName: string): Promise<string | null> {
    const runner = this.host.offlineRunner;
    const db = this.host.playerDb;
    if (!runner || !db || !db.bots.isBotAccount(accountId)) return "not a bot";
    this.host.botsEntering.add(accountId);
    let handle: OfflineHandle;
    try {
      handle = await runner.open(accountName);
    } catch (err) {
      log("warn", "bot_session_failed", { account: accountName, error: (err as Error).message });
      return "runner";
    } finally {
      this.host.botsEntering.delete(accountId);
    }
    if (!sysopOptions.BOTS || this.host.stopping) {
      handle.socket.terminate();
      return "bots off";
    }
    const session = this.host.connectLocal(handle.socket);
    // A stopping server ends the session, not the bot: only a bot that left by itself rests, and comes back by the clock.
    handle.socket.onClose(() => {
      if (!this.host.stopping) db.bots.setBotLeft(accountId, this.host.clock.now());
    });
    // The handle goes on after the entry: before it, `heldSessionOf` would take this session (offline, no character yet) for
    // a held one and end it. The entry's CHARSPERIP count never counts the session itself.
    this.host.account.enterAccount(session, accountId, accountName);
    const player = session.player;
    if (!player || !this.host.sessions.has(session.transport)) {
      log("info", "bot_session_refused", { account: accountName });
      handle.socket.terminate(); // the transport's close runs the ordinary disconnect
      return "refused";
    }
    session.offline = handle; // from here an offline session: counts toward no address's CHARSPERIP; the wind-down is autopilot's
    session.bot = true;
    session.botNoteLogged = null;
    handle.onStatus = (status) => {
      // SYS-platform-beta/bots-run-notes-logged: the run's non-routine notes, with the room, so faults show in the log
      const note = botNoteToLog(status.note, session.botNoteLogged);
      if (note !== null) {
        session.botNoteLogged = note;
        log("info", "bot_note", { account: accountName, player: session.player?.name, room: session.player ? roomKey(session.player.room) : null, target: status.target, note });
      }
      // A stop while a run is starting is the last run's echo or the new pick's refusal: `startBotRun` reads both itself
      // (live s509: the stopped run's status came again just after a re-plan began, and ended the session).
      if (!status.running && session.offline === handle && !this.host.botsStarting.has(session)) {
        this.botRunStopped(session, status.note || "The run stopped.");
      }
    };
    // A new bot shares the start pocket: there people take places (`giveWay`), not loops.
    handle.onTaken = () => {
      if (session.offline === handle && session.player && session.player.level >= BOT_POCKET_UNTIL) session.botYield ??= "loop";
    };
    log("info", "bot_session", { account: accountName, player: player.name });
    session.botAccountId = accountId;
    await this.startBotRun(session, handle, runner);
    return null;
  }

  /**
   * A bot session's run: the picks for its level and cap, in order, until one starts. Also a re-plan after the bot trained
   * out of the place its last run could reach (`botRunStopped`).
   */
  private async startBotRun(session: Session, handle: OfflineHandle, runner: OfflineRunner): Promise<void> {
    const player = session.player;
    const accountId = session.botAccountId;
    if (!player || accountId === null) return;
    session.botRunLevel = player.level;
    // SYS-platform-beta/bots-governor (ADR-0031 d4, d9): the cap is worked out as the run starts. The bot never trains
    // past it; at it, the planner is asked for a band well under its level, so it hunts gold.
    const cap = this.host.offline.refreshBotCap(accountId, player.level);
    // SYS-platform-beta/bots-starter-kit: a weapon and body armour for an empty slot, priced against its purse and bank
    const wealth = totalCopperOnHand(player) + (this.host.playerDb?.listBankAccounts(player.id) ?? []).reduce((sum, b) => sum + bookBalance(b.balance), 0);
    // SYS-platform-beta/bots-stat-goals (owner s515): the class's plan for its character points (platform/bots/statGoals.ts).
    const cls = this.host.gameData.classes.get(player.classId);
    const kit = botKit(player, this.host.gameData, wealth);
    // SYS-platform-beta/bots-death-recovery: no weapon in hand: only the weakest monsters until it wields one
    session.botYield = null;
    session.botUnarmed = botUnarmed(player, this.host.gameData);
    const picks = (session.botUnarmed ? botUnarmedPicks : botPicks)(player.level, cap, player.maxHp);
    const settings = { ...BOT_RUN_SETTINGS, trainCap: cap, kit, ...(cls ? { statGoals: botStatGoals(cls) } : {}) };
    const waited = session.botPlanWait?.wait ?? 0;
    session.botPlanWait = null;
    let refused: string | null = null;
    const gen = (this.host.botStartGen.get(session) ?? 0) + 1;
    this.host.botStartGen.set(session, gen);
    this.host.botsStarting.add(session);
    try {
      for (const pick of picks) {
        refused = await runner.start(handle, { pick, settings, monsters: {}, loot: [] });
        // A newer start (a re-plan) replaced this one: the runner answered this one "Replaced", and the newer owns the rest.
        if (this.host.botStartGen.get(session) !== gen) return;
        if (!refused || session.offline !== handle) break;
      }
    } finally {
      if (this.host.botStartGen.get(session) === gen) this.host.botsStarting.delete(session);
    }
    session.botRunFrom = { at: this.host.clock.now(), wait: waited };
    if (refused && session.offline === handle) this.botRunStopped(session, refused);
  }

  /**
   * A playing bot between fights (`spendOfflineAllowance`, every tick): it leaves if a new player takes its place, and plans
   * anew if its run no longer fits.
   */
  betweenFights(session: Session): void {
    const p = session.player;
    if (!p || this.host.botsStarting.has(session) || isDowned(p) || insideAutocombat(p)) return;
    if (session.botYield === "place") this.host.offline.endOffline(session, "A new player takes its place in the start area.");
    else if (session.botPlanWait === null && this.runOutgrown(session, p)) this.planAgain(session);
  }

  /**
   * Whether a bot's run no longer fits it: a person hunts its loop (SYS-platform-beta/bots-yield-to-players), or it has a weapon
   * in hand and its run was planned without one, or the other way round (SYS-platform-beta/bots-death-recovery). Still without
   * one BOT_REST_MS on, it plans again too: the shops may have stock by then.
   */
  private runOutgrown(session: Session, p: Player): boolean {
    if (session.botYield === "loop") return true;
    const bare = botUnarmed(p, this.host.gameData);
    return bare !== session.botUnarmed || (bare && session.botRunFrom !== null && this.host.clock.now() - session.botRunFrom.at >= BOT_REST_MS);
  }

  /** Plans a bot's run anew from where it stands: its wait without a plan is over, or its run no longer fits it. */
  planAgain(session: Session): void {
    const runner = this.host.offlineRunner;
    if (!runner || !session.offline) return;
    void this.startBotRun(session, session.offline, runner).catch((err) => logError("bot_replan_failed", err));
  }

  /**
   * SYS-platform-beta/bots-reentry-down (s498): a bot's run stopped. Down (HP < 1), it cannot quit (`_CMD_QUIT` refuses,
   * net/lifecycle.ts), so the wind-down used to time out and hang it up at HP < 1, saved down: it came back down 30 min later
   * (8 of 8 bot hang-ups in live pass s494). A player who is down waits; so does the bot, until the bleed ladder kills it or
   * it is back up (`spendOfflineAllowance`), then it leaves as usual. Bots off, the walking helper off or a stopping server
   * end it at once.
   */
  private botRunStopped(session: Session, why: string): void {
    const p = session.player;
    if (p && isDowned(p) && !this.host.stopping && sysopOptions.BOTS && sysopOptions.AUTOMATION) {
      if (session.botDownWait === null) log("info", "bot_down_wait", { account: session.accountName, player: p.name, hp: p.hp, why });
      session.botDownWait = why;
      return;
    }
    // SYS-platform-beta/bots-newhaven-skiff-live (s508): the run trained the bot out of the only place its pick could reach
    // (the Newhaven pocket shuts at level 4: "no route (levels 1–3)"). A player plans the next hunting ground; so does the
    // bot, once per level, instead of leaving for BOT_REST_MS.
    const runner = this.host.offlineRunner;
    const handle = session.offline;
    if (p && runner && handle && !this.host.stopping && sysopOptions.BOTS && sysopOptions.AUTOMATION && why.startsWith("Stopped: no route")
      && session.botRunLevel !== null && p.level > session.botRunLevel) {
      log("info", "bot_replan", { account: session.accountName, player: p.name, level: p.level, why });
      void this.startBotRun(session, handle, runner).catch((err) => logError("bot_replan_failed", err));
      return;
    }
    if (p && runner && handle && !this.host.stopping && sysopOptions.BOTS && sysopOptions.AUTOMATION && !LEAVES_AFTER.test(why)) {
      if (session.botPlanWait !== null || session.offlineWindTicks !== null) return; // the same stop reported again
      const now = this.host.clock.now();
      const from = session.botRunFrom;
      const wait = from && from.wait > 0 && now - from.at <= from.wait ? Math.min(2 * from.wait, BOT_REST_MS) : BOT_PLAN_WAIT_MS;
      session.botPlanWait = { at: now + wait, wait };
      log("info", "bot_plan_wait", { account: session.accountName, player: p.name, room: roomKey(p.room), hp: p.hp, maxHp: p.maxHp, waitSec: wait / 1000, why });
      runner.hold(handle, BOT_RUN_SETTINGS);
      return;
    }
    this.host.offline.endOffline(session, why);
  }
}
