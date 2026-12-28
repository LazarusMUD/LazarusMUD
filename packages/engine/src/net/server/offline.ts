/**
 * Offline runs: the runner, bot play and caps, the offline report and the run's end.
 * Moved verbatim from net/server.ts (SYS-platform-beta/split-server-and-database-files); state stays on GameServer, reached
 * through `OfflineRunsHost` (`this.x` became `this.host.x`).
 */
import type { OfflineRunner } from "../../offline/offlineRunner.js";
import { WIND_DOWN_TICKS } from "../../offline/offlineReport.js";
import { sysopOptions } from "../../data/sysopOptions.js";
import { log } from "@lazarus/protocol/log";
import { BOT_POCKET_UNTIL, botCap, capWindowStart, NEW_BOT_TURN_MS, newBotLimit } from "../../platform/bots/governor.js";
import { Hunters } from "../../platform/bots/hunters.js";
import { isDowned } from "../../commands/downedGate.js";
import type { Player } from "../../types/player.js";
import { type RetiredBotRow } from "../../data/database.js";
import { Session } from "../session.js";
import { offlineEndMessage, pushSubject, pushToAccount } from "../../platform/playerPush.js";
import { loadTelemetry } from "../../platform/loadTelemetry.js";
import { runnerStopKey } from "@lazarus/protocol/runnerStops";
import { type BotListRow } from "./shared.js";
import { BOT_REST_MS } from "./shared.js";
import type { GameServer } from "../server.js";

/** A bot the start pocket still holds: under `BOT_POCKET_UNTIL`. */
const isNewBot = (level: number | null): boolean => (level ?? 1) < BOT_POCKET_UNTIL;

/** The GameServer members OfflineRuns reaches (state stays on GameServer). */
export type OfflineRunsHost = Pick<GameServer,
  | "allowedOrigin"
  | "bots"
  | "botsEntering"
  | "clock"
  | "gameData"
  | "gameFull"
  | "offlineRunner"
  | "onDisconnect"
  | "playerDb"
  | "pushFetch"
  | "pushesOut"
  | "sessions"
  | "stopping"
>;

export class OfflineRuns {
  constructor(private readonly host: OfflineRunsHost) {}
  /** Where people fight monsters, for the bots to give way by (`giveWay`). */
  readonly hunters = new Hunters();

  /** The process's shared offline runner (index.ts); without one, offline play is refused. */
  attachOfflineRunner(runner: OfflineRunner | null): void {
    this.host.offlineRunner = runner;
  }
  /**
   * SYS-platform-beta/bots-session-path (ADR-0031 d6): bring one active bot that is out of the game in, at most one per call
   * (bots arrive one at a time, d7). Until SYS-platform-beta/bots-schedule shapes their sessions, a bot whose run ended comes
   * back on a later call. Bots count against the game's capacity as players do (ADR-0029 d4): a full game takes none, and so does one with BOTLIMIT bots already in it.
   */
  playBots(): void {
    const db = this.host.playerDb;
    // A bot gets nothing a player doesn't (ADR-0031 d2): with the walking helper (AUTOMATION) off, no bot plays.
    if (!db || !this.host.offlineRunner || !sysopOptions.BOTS || !sysopOptions.AUTOMATION || this.host.stopping || this.host.gameFull()) return;
    const inGame = new Set<number>();
    for (const s of this.host.sessions.values()) if (s.accountId !== null) inGame.add(s.accountId);
    // SYS-platform-beta/bots-limit-caps-playing (owner 2026-11-21): BOTLIMIT also caps the bots in the game at once. At the
    // limit none comes in and the rest stay out; none is retired. A lower limit kicks no bot that is already playing: the
    // game just starts no more until fewer play than the limit.
    const playing = new Set<number>(this.host.botsEntering);
    const now = this.host.clock.now();
    for (const s of this.host.sessions.values()) {
      if (!s.bot || s.accountId === null) continue;
      playing.add(s.accountId);
      if (s.player && s.player.level > (s.botTopLevel?.level ?? 0)) s.botTopLevel = { level: s.player.level, at: now };
    }
    if (playing.size >= sysopOptions.BOTLIMIT) return;
    // The one out of the game longest comes in first (one that never played before all), so bots that wait for a start place take turns.
    const active = db.bots.listActiveBots();
    const ready = active.filter((b) => b.player_id !== null && !inGame.has(b.account_id) && !this.host.botsEntering.has(b.account_id)
      && now - (b.left_at ?? -Infinity) >= BOT_REST_MS).sort((a, b) => (a.left_at ?? 0) - (b.left_at ?? 0));
    const full = this.newBotsFull(active);
    const bot = ready.find((b) => !full || !isNewBot(b.level));
    if (full && ready.some((b) => isNewBot(b.level))) this.endNewBotTurn(now);
    if (bot) void this.host.bots.startBotSession(bot.account_id, bot.account_name);
  }
  /**
   * SYS-platform-beta/bots-yield-to-players (owner 2026-12-26), once a minute before `playBots`: tells the runner where people
   * hunt, so it names the bots on those loops (`onTaken`), and marks as many new bots to leave as people under level 4 leave no
   * place for, the ones longest without a level first. A marked bot goes once its fight is over (`BotSessions.betweenFights`).
   */
  giveWay(): void {
    if (!sysopOptions.BOTS) return this.hunters.clear();
    const people = new Set<number>();
    const newBots: Session[] = [];
    for (const s of this.host.sessions.values()) {
      if (!s.player) continue;
      if (!s.bot) people.add(s.player.id);
      else if (s.offlineWindTicks === null && isNewBot(s.player.level)) newBots.push(s);
    }
    this.host.offlineRunner?.people(this.hunters.report(people, this.host.clock.now()));
    for (const s of newBots) if (s.botYield === "place") s.botYield = null; // the people may have gone, or passed level 3
    const over = newBots.length - this.newBotPlaces();
    if (over <= 0 || this.newPeople() === 0) return;
    const since = (s: Session) => s.botTopLevel?.at ?? Number.MAX_VALUE; // none yet: it only just came in (`playBots` notes it)
    newBots.sort((a, b) => since(a) - since(b));
    for (const s of newBots.slice(0, over)) s.botYield = "place";
  }
  /** The people under level 4 in the game: each takes one new bot's place. */
  private newPeople(): number {
    let n = 0;
    for (const s of this.host.sessions.values()) if (!s.bot && s.player && isNewBot(s.player.level)) n++;
    return n;
  }
  /** The start places left for bots: the world's (`newBotLimit`) less one for each person under level 4, down to none. */
  private newBotPlaces(): number {
    return Math.max(0, newBotLimit(this.host.offlineRunner?.startRooms) - this.newPeople());
  }
  /**
   * SYS-platform-beta/bots-arena-attack-stall: whether the bots under level 4 in the game (by their live level) or on their way in
   * fill the start places (`newBotPlaces`). One that falls back under 4 while it plays counts, and is not sent out for it.
   */
  private newBotsFull(active: { account_id: number; level: number | null }[]): boolean {
    let playing = active.filter((b) => this.host.botsEntering.has(b.account_id) && isNewBot(b.level)).length;
    for (const s of this.host.sessions.values()) if (s.bot && s.player && isNewBot(s.player.level)) playing++;
    return playing >= this.newBotPlaces();
  }
  /** The new bot longest without a level gives up its place, once that is `NEW_BOT_TURN_MS`. A downed one can't quit: next minute. */
  private endNewBotTurn(now: number): void {
    let longest: Session | null = null;
    for (const s of this.host.sessions.values()) {
      if (!s.bot || !s.player || !s.botTopLevel || !isNewBot(s.player.level) || isDowned(s.player)) continue;
      if (s.offlineWindTicks !== null) return; // one is on its way out already
      if (!longest || s.botTopLevel.at < longest.botTopLevel!.at) longest = s;
    }
    if (longest && now - longest.botTopLevel!.at >= NEW_BOT_TURN_MS) this.endOffline(longest, "No level gained for 3 hours: another new bot's turn.");
  }
  /** @internal net/server modules */
  /**
   * SYS-platform-beta/bots-console-page (ADR-0031 d1, owner s492: Players > Bots): each active bot with its live level and
   * state, the traits it was made with, and the retired ones. `cap` is the governor's stored cap (SYS-platform-beta/bots-governor).
   * States: playing (in the game), entering (its session is opening), resting (until `restUntil`, BOT_REST_MS after it left),
   * waiting (it comes in when playBots picks it), queued (under level 4 with every start place taken; `newBotPlaces`), off (BOTS or the walking helper is off), none (no character yet).
   */
  botList(): { on: boolean; newBotLimit: number | null; active: BotListRow[]; retired: RetiredBotRow[] } {
    const db = this.host.playerDb;
    if (!db) return { on: false, newBotLimit: null, active: [], retired: [] };
    const on = sysopOptions.BOTS && sysopOptions.AUTOMATION;
    const now = this.host.clock.now();
    const playing = new Map<number, Player>();
    for (const s of this.host.sessions.values()) if (s.bot && s.accountId !== null && s.player) playing.set(s.accountId, s.player);
    const bots = db.bots.listActiveBots();
    const full = this.newBotsFull(bots);
    const limit = this.newBotPlaces();
    const active = bots.map((b): BotListRow => {
      const live = playing.get(b.account_id);
      const restUntil = (b.left_at ?? -Infinity) + BOT_REST_MS;
      const state: BotListRow["state"] = live ? "playing" : this.host.botsEntering.has(b.account_id) ? "entering"
        : b.player_id === null ? "none" : !on ? "off" : restUntil > now ? "resting" : full && isNewBot(b.level) ? "queued" : "waiting";
      return {
        account: b.account_name, name: live?.name ?? b.name, level: live?.level ?? b.level,
        race: b.race_id === null ? null : this.host.gameData.races.get(b.race_id)?.name ?? null,
        className: b.class_id === null ? null : this.host.gameData.classes.get(b.class_id)?.name ?? null,
        cap: b.cap, state, restUntil: state === "resting" ? new Date(restUntil).toISOString() : null,
        homeTz: b.home_tz, attacked: b.attacked, createdAt: b.created_at,
      };
    });
    return { on, newBotLimit: Number.isFinite(limit) ? limit : null, active, retired: db.bots.listRetiredBots() };
  }
  /** @internal net/server modules */
  /**
   * SYS-platform-beta/bots-governor (ADR-0031 d4): work out one bot's cap from the humans who played in the last 7 days and
   * store it (with none, it keeps the cap it has; platform/bots/governor.ts). Returns the cap.
   */
  refreshBotCap(accountId: number, level: number): number {
    const db = this.host.playerDb!;
    const stored = db.bots.botRecord(accountId)?.cap ?? null;
    const cap = botCap(db.bots.recentHumanLevels(capWindowStart(this.host.clock.now())), stored, level);
    if (cap !== stored) db.bots.setBotCap(accountId, cap);
    return cap;
  }
  /** Every active bot with a character gets its cap worked out again (the roster's once-a-minute pass), for the console. */
  refreshBotCaps(): void {
    const db = this.host.playerDb;
    if (!db) return;
    const humans = db.bots.recentHumanLevels(capWindowStart(this.host.clock.now()));
    for (const b of db.bots.listActiveBots()) {
      if (b.player_id === null || b.level === null) continue;
      const cap = botCap(humans, b.cap, b.level);
      if (cap !== b.cap) db.bots.setBotCap(b.account_id, cap);
    }
  }
  /** @internal net/server modules */
  /**
   * An offline run stops (ADR-0027 decision 4). The runner walks out of a room with monsters and types `quit` as a player
   * would; the report closes when the character has left. A runner that hasn't left in WIND_DOWN_TICKS is hung up, as is
   * one stopped with `hangUp` (the runner is gone or can't act).
   */
  endOffline(session: Session, why: string, hangUp = false): void {
    const handle = session.offline;
    if (!handle || !this.host.sessions.has(session.transport)) return;
    session.botDownWait = null;
    session.botPlanWait = null;
    const run = session.offlineLog;
    if (run && !run.report.why) run.report.why = why;
    this.pushRunEnd(session); // the moment it stops, not after the walk out and quit
    if (!hangUp && this.host.offlineRunner && session.player) {
      if (session.offlineWindTicks !== null) return; // already on its way out
      // The frames before the stop, so a live pass can tell why without a transcript (bots-rest-didnt-take, s508).
      // Bots only: an autopilot run is a person's own session (and `recent` never holds chat lines or tokens).
      const recent = session.bot ? handle.socket.recent() : undefined;
      log("info", session.bot ? "bot_stop" : "offline_stop", { account: session.accountName, player: session.player.name, why, recent });
      session.offlineWindTicks = WIND_DOWN_TICKS;
      this.host.offlineRunner.wind(handle, why);
      return;
    }
    log("info", session.bot ? "bot_hangup" : "offline_hangup", { account: session.accountName, player: session.player?.name ?? null, why });
    this.host.offlineRunner?.stop(handle, why);
    this.closeOfflineReport(session, why, false);
    session.offline = null;
    session.closeSide = "server:offline-stop";
    this.host.onDisconnect(session);
    handle.socket.close(1000, "offline run ended");
  }
  /** @internal net/server modules */
  /** The report so far, written to the character's settings. */
  saveOfflineReport(session: Session): void {
    const log = session.offlineLog;
    if (!log || !this.host.playerDb) return;
    log.savedAt = this.host.clock.now();
    this.host.playerDb.setOfflineReport(log.playerId, JSON.stringify(log.report));
  }
  /** @internal net/server modules */
  /** The run is over: the report takes its end, why, how it left and the character's level and lives now, and is written. */
  closeOfflineReport(session: Session, why: string, quit: boolean, seen = false): void {
    const run = session.offlineLog;
    if (!run) return;
    session.offlineLog = null;
    const r = run.report;
    const tally = session.offline?.report;
    if (tally) Object.assign(r, tally);
    r.endedAt = this.host.clock.isoNow();
    if (!r.why) r.why = why;
    r.quit = quit;
    r.seen = r.seen || seen;
    const p = this.host.playerDb?.loadById(run.playerId);
    if (session.player) {
      r.levelTo = session.player.level;
      r.livesLeft = session.player.lives;
    } else if (p) {
      r.levelTo = p.level;
      r.livesLeft = p.lives;
    }
    run.savedAt = 0;
    session.offlineLog = run; // write it, then let go
    this.saveOfflineReport(session);
    session.offlineLog = null;
    log("info", "offline_report", { player: run.playerId, why: r.why, quit, xp: r.xp, kills: r.kills, deaths: r.deaths.length });
    this.pushRunEnd(session, run, p?.name);
  }
  /** @internal net/server modules */
  /**
   * SYS-platform-beta/offline-push (owner s353): the run's end, with why (a death is one: it ends the run), to the account's
   * devices, once per run: when it stops (`endOffline`), else when its report closes (a restart, a runner that died).
   */
  pushRunEnd(session: Session, run = session.offlineLog, savedName?: string): void {
    if (!run || run.pushed || session.accountId === null) return;
    const name = session.player?.name ?? savedName;
    if (!name) return;
    run.pushed = true;
    this.pushOfflineEnd(session.accountId, name, run.report.why);
  }
  /** The run-end push, sent in the background; a failure is logged, never thrown into the game. */
  private pushOfflineEnd(accountId: number, character: string, why: string): void {
    const db = this.host.playerDb;
    if (!db || db.settings.playerPushes(accountId).length === 0) return;
    const sending = pushToAccount(db.settings, accountId, offlineEndMessage(character, why), pushSubject(this.host.allowedOrigin), { fetch: this.host.pushFetch, now: () => this.host.clock.now() })
      .then((r) => log("info", "offline_push", { account: accountId, ...r }))
      .catch((err: Error) => log("warn", "offline_push_failed", { account: accountId, error: err.message }));
    this.host.pushesOut.add(sending);
    void sending.finally(() => this.host.pushesOut.delete(sending));
  }
  /** A person's away (offline autopilot) run ended on its own, with the runner's note: counted by its key. */
  countAwayStop(session: Session, note: string): void {
    if (session.bot || !session.offline || session.offlineWindTicks !== null) return; // once per run end
    loadTelemetry.runnerStopped("away", runnerStopKey(note));
  }
}
