/**
 * Live events (ADR-0025) and the offline allowance's accrue/spend, with their tick subsystems.
 * Moved verbatim from net/server.ts (SYS-platform-beta/split-server-and-database-files); state stays on GameServer, reached
 * through `LiveEventsHost` (`this.x` became `this.host.x`).
 */
import { offlineCapSec, offlineEarnPerMinuteSec } from "../../platform/offlineAllowance.js";
import { sysopOptions } from "../../data/sysopOptions.js";
import { log } from "@lazarus/protocol/log";
import type { Subsystem } from "../../loop.js";
import { Session } from "../session.js";
import { isDowned } from "../../commands/downedGate.js";
import { eventBoost, eventRunningNotice, isRunning, MINUTE_MS, sameBoost } from "../../world/liveEvents.js";
import { type EventSeries, nextRun } from "../../world/eventSeries.js";
import type { GameServer } from "../server.js";

/** Events that ended longer ago than this are dropped at boot (the console lists the recent ones). */
// cap: storage event rows kept 30 days
const EVENT_KEEP_MS = 30 * 24 * 3600_000;
/** A series run that ended this recently chains: the next run is planned from its end, not from now (a late tick skips none). */
// cap: engineering event chain slack
const CHAIN_SLACK_MS = 5 * MINUTE_MS;

/** The GameServer members LiveEvents reaches (state stays on GameServer). */
export type LiveEventsHost = Pick<GameServer,
  | "announcementId"
  | "bots"
  | "broadcastLine"
  | "clock"
  | "offline"
  | "eventAnnouncer"
  | "liveEvents"
  | "playerDb"
  | "sessions"
  | "world"
>;

export class LiveEvents {
  /** SYS-platform-beta/console-events-recurring: the repeating events (world/eventSeries.ts); their runs are in `liveEvents`. */
  series: EventSeries[] = [];

  constructor(private readonly host: LiveEventsHost) {}

  /**
   * Plan the next run of every series that has none upcoming or running: from the last run's end when it just ended (back
   * to back runs chain), else from now, so a window that passed while the server was down is skipped. A run planned before
   * a restart is a saved row, so a restart never misses it. True when a run was added.
   */
  planSeries(now: number): boolean {
    const db = this.host.playerDb;
    if (!db || this.series.length === 0) return false;
    let added = false;
    for (const s of this.series) {
      const runs = this.host.liveEvents.filter((e) => e.seriesId === s.id);
      if (runs.some((e) => e.endAt > now)) continue;
      const lastEnd = runs.reduce((m, e) => Math.max(m, e.endAt), -Infinity);
      const w = nextRun(s, lastEnd > now - CHAIN_SLACK_MS ? lastEnd : now);
      if (!w || w.endAt <= now) continue;
      const run = {
        name: s.name, startAt: w.startAt, endAt: w.endAt, expMultiplier: s.expMultiplier, cashMultiplier: s.cashMultiplier,
        dropMultiplier: s.dropMultiplier, spawnMultiplier: s.spawnMultiplier, regenMultiplier: s.regenMultiplier, seriesId: s.id,
      };
      const id = db.events.addLiveEvent(run);
      this.host.liveEvents.push({ id, ...run });
      log("info", "live_event_series_planned", { id, series: s.id, name: s.name, startAt: w.startAt, endAt: w.endAt });
      added = true;
    }
    return added;
  }

  /** Boot: load the kept events; the running ones count as announced (nobody is in the game yet). */
  loadLiveEvents(): void {
    if (!this.host.playerDb) return;
    const now = this.host.clock.now();
    this.host.playerDb.events.pruneLiveEvents(now - EVENT_KEEP_MS);
    this.host.liveEvents = this.host.playerDb.events.liveEvents();
    this.series = this.host.playerDb.events.eventSeries();
    this.planSeries(now);
    this.host.eventAnnouncer.seed(this.host.liveEvents, now);
    this.host.world.eventBoost = eventBoost(this.host.liveEvents, now);
    if (this.host.world.eventBoost.names.length) log("info", "live_events_running", { ...this.host.world.eventBoost });
  }
  /**
   * SYS-platform-beta/client-map-refetch-after-publish: the map files were built or rebuilt (boot, live publish). Each
   * signed-in page gets the new tags in `serverOptions` (sent only when they changed) and quietly fetches those files again.
   */
  syncDataTags(): void {
    for (const sess of this.host.sessions.values()) sess.syncServerOptions();
  }
  tickEvents(): void {
    const now = this.host.clock.now();
    this.planSeries(now);
    for (const text of this.host.eventAnnouncer.step(this.host.liveEvents, now)) this.host.broadcastLine(text, "event");
    const boost = eventBoost(this.host.liveEvents, now);
    if (sameBoost(boost, this.host.world.eventBoost)) return;
    log("info", "live_events_changed", { from: { ...this.host.world.eventBoost }, to: { ...boost } });
    this.host.world.eventBoost = boost;
    for (const sess of this.host.sessions.values()) sess.syncServerOptions();
  }
  /**
   * SYS-platform-beta/offline-play: once a minute, every account with a character in the game banks its offline allowance
   * (platform/offlineAllowance.ts), once however many of its characters are online. Host bookkeeping, no game effect.
   */
  createOfflineAllowanceSubsystem(): Subsystem {
    return { name: "offline-allowance", cadence: 60, update: () => this.accrueOfflineAllowance() };
  }
  accrueOfflineAllowance(): void {
    const earn = offlineEarnPerMinuteSec(sysopOptions);
    const db = this.host.playerDb;
    if (!earn || !db) return;
    const accounts = new Set<number>();
    // A character the runner plays is not the player online: it spends, never earns.
    for (const s of this.host.sessions.values()) if (s.player && !s.offline && s.accountId !== null) accounts.add(s.accountId);
    db.addOfflineBankMany(accounts, earn, offlineCapSec(sysopOptions)); // one transaction: one disk sync, not one per account (s446)
  }
  createEventsSubsystem(): Subsystem {
    return { name: "events", cadence: 1, update: () => this.tickEvents() };
  }
  /** @internal net/server modules */
  /** A player entering the game is told about each running event (the start broadcast went out before). */
  sendRunningEvents(session: Session): void {
    if (!session.player) return;
    const now = this.host.clock.now();
    for (const e of this.host.liveEvents) {
      if (!isRunning(e, now)) continue;
      session.sendAnnouncement(eventRunningNotice(e, now), ++this.host.announcementId, "event");
      session.sendPrompt();
    }
  }
  /** Offline characters spend their account's allowance, one second a tick each; OFFPLAY switched off stops them. */
  createOfflineSpendSubsystem(): Subsystem {
    return { name: "offline-spend", cadence: 1, update: () => this.spendOfflineAllowance() };
  }
  spendOfflineAllowance(): void {
    const db = this.host.playerDb;
    if (!db) return;
    const now = this.host.clock.now();
    for (const s of [...this.host.sessions.values()]) {
      // SYS-platform-beta/bots-yield-to-players: a person's own fight with a monster, in a browser or on offline Autopilot
      if (sysopOptions.BOTS && !s.bot && s.player && (s.player.combatTarget !== null || s.player.autocombatMonster != null)) {
        this.host.offline.hunters.fought(s.player.id, `${s.player.room.map}:${s.player.room.x}`, now); // the runner's room key, not `roomKey`
      }
      if (!s.offline || s.accountId === null) continue;
      if (s.offlineWindTicks !== null) {
        // On its way out (walking, then quit's six ticks): no spend; hung up if it takes too long.
        if (--s.offlineWindTicks <= 0) {
          const p = s.player;
          if (p && s.offlineLog) {
            const roomName = this.host.world.getRoom(p.room)?.template.name ?? "";
            s.offlineLog.report.leftIn = { room: `${p.room.map}:${p.room.x}`, roomName, hp: p.hp, maxHp: p.maxHp };
          }
          this.host.offline.endOffline(s, "The runner could not leave the game in time.", true);
        }
        continue;
      }
      if (s.bot) {
        // A bot spends no autopilot time (ADR-0031 d6); BOTS off sends it out as a player leaves.
        if (!sysopOptions.BOTS) this.host.offline.endOffline(s, "The sysop switched bots off.");
        else if (!sysopOptions.AUTOMATION) this.host.offline.endOffline(s, "The sysop switched Automation off.");
        else if (s.botDownWait !== null && s.player && !isDowned(s.player)) this.host.offline.endOffline(s, s.botDownWait); // up again, or dead and back at the temple
        else if (s.botPlanWait !== null && this.host.clock.now() >= s.botPlanWait.at && s.player && !isDowned(s.player)) this.host.bots.planAgain(s);
        else this.host.bots.betweenFights(s);
        continue;
      }
      if (!sysopOptions.OFFPLAY) {
        this.host.offline.endOffline(s, "The sysop switched autopilot off.");
        continue;
      }
      if (sysopOptions.OFFUNLIM) continue;
      if (db.addOfflineBank(s.accountId, -1, offlineCapSec(sysopOptions)) <= 0) this.host.offline.endOffline(s, "Your autopilot time ran out.");
    }
  }
}
