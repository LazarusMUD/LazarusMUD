/**
 * Sysop admin commands: the console verb runner, sysop options, rates, restart scheduling, events, character verbs and the nightly passes.
 * Moved verbatim from net/server.ts (SYS-platform-beta/server-ts-split); state stays on GameServer, reached through
 * `AdminHost` (`this.x` became `this.host.x`).
 */
import { randomUUID } from "node:crypto";
import { operatorProfile } from "../../platform/cpuProfile.js";
import { cleanupPlayerRecord, cleanupRunTime, NIGHTLY_CLEANUP_AT_KEY, NIGHTLY_EVICTION_LINE, type PlayerPassHouses, runNightlyPlayerPass } from "../../world/nightlyCleanup.js";
import { buildGangHouseTable, gangHouseNoteText, houseOutcomeLog } from "../../world/gangHouses.js";
import { type AccountRow, type BugReportRow, PlayerDatabase, isAdminLookup, type PlayerRequestRow, type PlayerRow, type RetiredBotRow, rowToPlayer } from "../../data/database.js";
import { type GangHouseCtx, runNightlySweep } from "../../world/nightlySweep.js";
import { log, logError } from "@lazarus/protocol/log";
import { describeSysopOptions, optionKey, parseSysopOption, RESTART_ONLY_OPTIONS, setSysopOption, sysopOptionName, type SysopOptionName, sysopOptions, type SysopOptionValue } from "../../data/sysopOptions.js";
import { worldAnchors } from "../../data/worldData.js";
import type { Player } from "../../types/player.js";
import { ARENA_ROOM_TYPE, type RoomCoords } from "../../types/common.js";
import { type GameData, roomKey } from "../../types/templates.js";
import { type PartyIo, stopFollowing } from "../../commands/party.js";
import { C, type CommandResidue } from "../../commands/colors.js";
import { displayRoom } from "../../commands/look.js";
import { loadHouseNotices } from "../../player/loadValidation.js";
import { type BotListRow, KICKED_TEXT, RESTART_CANCELLED_TEXT, RESTART_VERB_MAX_AGE_MS, restartNotice, sha256, STOP_CANCELLED_TEXT } from "./shared.js";
import { canonicalIp, ipGroups, maskIp } from "@lazarus/protocol/ipMask";
import { decodeGangSpec, runGangVerb } from "../../admin/gangVerbs.js";
import type { ResetWorldRequest } from "../../admin/resetWorld.js";
import { givenName } from "../../player/names.js";
import { banDays, banText, banUntil, REVOKE_TEXT } from "../../platform/bans.js";
import { deletionMail, requestReopenedMail, requestReplyMail } from "../../platform/emailPack.js";
import { runCoinSweep } from "../../world/coinSweep.js";
import { refreshAvatarsInstalled } from "../../platform/avatarsFolder.js";
import { cleanBannerLabel, MAX_BANNER_LABEL, MAX_MULTIPLIER, RATE_KEYS, TEXT_KEYS, rateMax, validRate, VANILLA_OPERATOR_OPTIONS, type OperatorOptions, type RateKey, type TextKey } from "../../world/operatorOptions.js";
import { MAINTENANCE_CLOSE_AT_KEY } from "../../platform/maintenance.js";
import { mapBuildHeap } from "../../platform/mapBuildHeap.js";
import { BOOST_KEYS, boostCapped, everydayRate, checkEventSpec, isRunning, checkPresetSpec, EventAnnouncer, type EventSpec, type LiveEvent, MAX_BOOST, MAX_PRESETS, type PresetSpec } from "../../world/liveEvents.js";
import { checkSeriesSpec, type SeriesSpec } from "../../world/eventSeries.js";
import { applySet, decodeSetSpec } from "../../admin/setCharacter.js";
import { calculateSecondaryStats } from "../../player/stats.js";
import { Session } from "../session.js";
import { OFFLINE_SYSOP_STOP } from "../../offline/offlineReport.js";
import { releasePlayerItems } from "../../world/itemLimits.js";
import { dropDeletedMember } from "../../world/gangs.js";
import { userKey } from "../../world/retainedExp.js";
import { validateName } from "../creation.js";
import { BUG_REPLY_MAX, type BugForwarder, bugIssueCloseComment, issueSyncComment } from "../../platform/bugReports.js";
import { REQUEST_REPLY_MAX } from "../accountSettings.js";
import { refreshChatRules } from "./ignore.js";
import type { ChatTag, RequestAnsweredMessage } from "@lazarus/protocol/messages";
import type { MailMessage } from "../../platform/mailer.js";
import { WindowCounter } from "@lazarus/protocol/rateLimit";
import type { SessionTransport } from "@lazarus/protocol/transports/sessionTransport";
import type { Clock, Rng } from "../../util/rng.js";
import { LagMeter } from "@lazarus/protocol/lagMeter";
import type { WorldState } from "../../world/state.js";
import { MailOutbox, type OutboxKind } from "../../platform/outbox.js";
import type { CommandContext } from "../../commands/dispatch.js";
import type { LivePublisher } from "../../content/livePublish.js";
import { parsePublishRow } from "../../content/publishRow.js";
import { CONTENT_KINDS, type ContentKind } from "@lazarus/game-model";
import type { Maintenance } from "./maintenance.js";
import type { LiveEvents } from "./events.js";
import type { OfflineRuns } from "./offline.js";
import type { CommandRunner } from "./commands.js";
import { runTestTool, spawnInRoom } from "./testTools.js";

/** The GameServer members AdminCommands reaches (state stays on GameServer). */
export interface AdminHost {
  sessions: Map<SessionTransport, Session>;
  restartIn: number | undefined;
  restartStop: boolean;
  restartSaysRestart: boolean;
  restartReset: boolean;
  resetWorld?: ResetWorldRequest;
  restartAnnounced: boolean;
  readonly restartWordedStop: boolean;
  stopDue: boolean;
  stopDueIsStop: boolean;
  hostStats?: () => { uptimeSec: number; rssMb: number; cpuPct: number | null };
  playerDb: PlayerDatabase | null;
  rng: Rng;
  blankLastNameAllowed: boolean | undefined;
  clock: Clock;
  readonly lag: LagMeter<SessionTransport>;
  bugForwarder: BugForwarder | null;
  authFailures: WindowCounter;
  tokenFailures: WindowCounter;
  accountFailures: WindowCounter;
  world: WorldState;
  gameData: GameData;
  adminInFlight: Set<number>;
  readonly outbox: MailOutbox | null;
  readonly adminDoneListeners: Set<(id: number, verb: string, result: string, lookup?: boolean) => void>;
  sessionsOfAccount(accountId: number): Session[];
  hangUpSession(s: Session, text: string, side: string, expired?: boolean): void;
  broadcastLine(text: string): number;
  maint: Maintenance;
  closeAtMs: number | null | undefined;
  liveEvents: LiveEvent[];
  eventAnnouncer: EventAnnouncer;
  events: LiveEvents;
  banAppeal(db: PlayerDatabase): string;
  getSession(playerId: number): Session | undefined;
  notifyRequestAnswered(db: PlayerDatabase, accountId: number, id: number, outcome: RequestAnsweredMessage["outcome"], kind?: "bug"): number;
  tellBugReporter(db: PlayerDatabase, row: BugReportRow, reply: string): Promise<string[]>;
  bugForwardPass(): Promise<string>;
  emailPackOn(): boolean;
  gameName(): string;
  mailAccount(account: AccountRow | undefined, make: (to: string, name: string, game: string) => MailMessage, kind: OutboxKind): void;
  eraseAccount(db: PlayerDatabase, accountId: number, idle?: boolean): boolean;
  cmds: CommandRunner;
  commandContext(session: Session, args: string, residue?: CommandResidue): CommandContext;
  broadcastToRoom(player: Player, text: string, excludeSelf?: boolean, level?: number, sightOnly?: boolean, alsoExclude?: number, chat?: ChatTag): void;
  offline: OfflineRuns;
  partyIo(): PartyIo;
  /** The running world's live publisher (ADR-0034); null on a JSON-sourced world (no content.db). Set by boot. */
  publisher: LivePublisher | null;
}

/** The most records one `content-live-use` asks about (a draft's bare deletes; the editor sends no more). */
// cap: input live-use keys per content request
export const CONTENT_LIVE_USE_MAX_KEYS = 1000;

export class AdminCommands {
  constructor(private readonly host: AdminHost) {}

  /** @internal net/server modules */
  /** Pass 1, the room sweep, the per-player pass and the gang purge (MCUROU), after the hang-up or with everyone online. */
  nightlyPasses(live: boolean): ReturnType<typeof runNightlyPlayerPass> | null {
    // Pass 1 (world/gangHouses.ts): the gang-house table from the deed holders, then the bank-8 house tax.
    const db = this.host.playerDb;
    const houses = db
      ? buildGangHouseTable(db.loadAllRowsByUserId().map((r) => ({ player: rowToPlayer(r), userId: r.account_name ?? undefined })), this.host.gameData, {
          firstBookFrom: (id, bank) => db.firstBankBookFrom(id, bank),
          setBalance: (id, bank, balance) => db.setBankBalance(id, bank, balance),
        })
      : null;
    // MCUROU's room pass (M3-M10) comes before its player pass (world/nightlySweep.ts); its rooms are saved by the restart.
    const ctx: GangHouseCtx = { table: houses?.table ?? null, log: houses?.log ?? [] };
    const swept = runNightlySweep(this.host.world, this.host.gameData, ctx);
    // Console only, so our own words (dll-originals.md §B, ADR-0021); SHOCST prints this on.
    console.log(`Nightly cleanup: ${swept.hid} items on the ground hidden`);
    if (ctx.table) ctx.log.push(...houseOutcomeLog(ctx.table));
    for (const n of ctx.log) log("info", "ganghouse", { line: gangHouseNoteText(n) }); // sysop-only (vanilla: WCCMMUD.LOG)
    if (sysopOptions.NIGHTSWP) log("info", "coin_sweep", { nightly: true, ...this.coinSweep() });
    // owner 2026-11-05: full sign-in addresses go after LOGIN_HISTORY_DAYS (host housekeeping, no game effect)
    const loginsPurged = this.host.playerDb?.bans.purgeLoginHistory() ?? 0;
    if (loginsPurged) log("info", "login_history_purged", { rows: loginsPurged });
    const bugScrubbed = this.host.playerDb?.bugs.purgeBugSnapshotSpeech() ?? 0; // SYS-platform-beta/bug-report-other-speech
    if (bugScrubbed) log("info", "bug_snapshot_speech_purged", { rows: bugScrubbed });
    if (!db) return null;
    db.settings.setServerSetting(NIGHTLY_CLEANUP_AT_KEY, this.host.clock.isoNow()); // console-host-stats: the Overview's last cleanup
    const passHouses: PlayerPassHouses = {
      table: ctx.table,
      roomAt: (c) => this.host.world.getRoom(c)?.template,
      reincarnation: (evil) => {
        const a = worldAnchors(this.host.gameData);
        return this.host.world.getRoom(evil >= 40 ? a.evilRecallRoom : a.recallRoom)?.coords;
      },
    };
    const online = live ? new Map(this.host.world.allPlayers().map((p) => [p.id, p])) : new Map<number, Player>();
    const totals = runNightlyPlayerPass(db, this.host.gameData, undefined, passHouses, (id) => online.has(id));
    for (const p of online.values()) {
      totals.seen++;
      const from = { ...p.room };
      const r = cleanupPlayerRecord(p, this.host.gameData, undefined, passHouses);
      if (!r.processed) continue;
      totals.processed++;
      totals.minutes += r.minutes;
      totals.forgiven += r.forgiven;
      this.nightlyLiveAftermath(p, from);
    }
    // Console only, so our own words (dll-originals.md §B, ADR-0021); SHOCST's audit line is.
    console.log(`Nightly cleanup: ${totals.processed} of ${totals.seen} characters updated, ${totals.minutes} minutes counted, ${totals.forgiven} experience forgiven`);
    // Pass 4: gangs with no members or GF_DELETE are deleted.
    const purged = this.host.world.gangs.purgeNightly();
    if (purged.length) log("info", "gang_purge", { gangs: purged });
    return totals;
  }

  /**
   * ADR-0026: what a re-login would have shown, at once, for a live character the pass changed. The pass wrote its eviction
   * (M11.5) straight into `room`; it becomes a real move (the room lists follow, no leave/arrive lines), the owner's eviction line
   * (NIGHTLY_EVICTION_LINE, D-030), then the new room shown. A connected player
   * gets the house notices now and their flags clear (load_player's lines); a link-held one keeps them for
   * the next login. Then the live record is saved whole.
   */
  private nightlyLiveAftermath(p: Player, from: RoomCoords): void {
    const to = { ...p.room };
    const session = this.host.getSession(p.id);
    if (roomKey(to) !== roomKey(from)) {
      p.room = from;
      stopFollowing(this.host.partyIo(), p, null);
      this.host.world.enterRoom(p, to, true, true); // no leave/arrive lines
      if (session?.player) session.sendText(`${C.bWhiteNb}${NIGHTLY_EVICTION_LINE}`); // D-030 amendment (owner s350)
      if (session?.player) displayRoom(this.host.commandContext(session, ""), p.room, undefined, false);
    }
    if (session?.player) for (const t of loadHouseNotices(p)) session.sendText(`${C.bWhiteNb}${t}`);
    p.dirty = true;
    this.host.playerDb?.savePlayer(p);
  }

  /** @internal net/server modules */
  /**
   * One pending admin row, run once: its result stored, every done listener told. Resolves when the row is done (a network
   * verb later). The poll comes here.
   */
  runAdminRow(db: PlayerDatabase, cmd: { id: number; verb: string; arg: string; created_at: string }): Promise<void> {
    const now = this.host.clock.now();
    const finish = (text: string): void => {
      if (this.host.playerDb) this.host.playerDb.adminCommands.completeAdminCommand(cmd.id, text);
      // vps-engine-cpu-episodes: a lookup changed nothing, and the console must not re-read on it (it re-read `status`, a lookup, in a loop)
      for (const f of this.host.adminDoneListeners) f(cmd.id, cmd.verb, text, isAdminLookup(cmd.verb, cmd.arg));
    };
    if ((cmd.verb === "restart" || cmd.verb === "restart-cancel") && now - Date.parse(cmd.created_at) > RESTART_VERB_MAX_AGE_MS) {
      log("info", "admin_command_expired", { id: cmd.id, verb: cmd.verb });
      finish("expired");
      return Promise.resolve();
    }
    let result: string | Promise<string>;
    try {
      result = this.runAdminCommand(db, cmd.verb, cmd.arg);
    } catch (err) {
      logError("admin_command_failed", err, { id: cmd.id, verb: cmd.verb });
      result = "failed";
    }
    if (typeof result === "string") {
      finish(result);
      return Promise.resolve();
    }
    this.host.adminInFlight.add(cmd.id);
    const running = result
      .catch((err) => {
        logError("admin_command_failed", err, { id: cmd.id, verb: cmd.verb });
        return "failed";
      })
      .then((text) => {
        this.host.adminInFlight.delete(cmd.id);
        finish(text);
      });
    return running;
  }

  /**
   * SYS-platform-beta/admin-lookup-no-db: a lookup's text, for the console channel: the same code as a queued row, with no row
   * written. The check is made here, on the game thread, so nothing but a lookup ever runs unqueued and unrecorded. Null = no
   * player database.
   */
  adminLookup(verb: string, arg: string): string | null | Promise<string | null> {
    if (!isAdminLookup(verb, arg)) throw new Error(`not a lookup: ${verb}`);
    const db = this.host.playerDb;
    if (!db) return null;
    const failed = (err: unknown): string => {
      logError("admin_command_failed", err, { verb });
      return "failed";
    };
    try {
      const result = this.runAdminCommand(db, verb, arg);
      return typeof result === "string" ? result : result.catch(failed);
    } catch (err) {
      return failed(err);
    }
  }

  private runAdminCommand(db: PlayerDatabase, verb: string, arg: string): string | Promise<string> {
    if (verb === "bugs-forward") return this.host.bugForwardPass();
    if (verb === "profile-cpu") return operatorProfile(arg); // vps-engine-cpu-episodes
    if (verb === "bug-close") return this.adminCloseBug(db, arg);
    if (verb === "request-close") return this.adminCloseRequest(db, arg);
    if (verb === "request-reopen") return this.adminReopenRequest(db, arg);
    // SYS-platform-beta/editor-publish-backend: the content editor's publish (a write row: it stays in the action history)
    // and its preview's read of live use (a lookup). Queued only by the operator CLI (`content publish|live-use`), which
    // the console's editor route runs over the console channel; no game command queues an admin row.
    if (verb === "content-publish") return this.contentPublish(arg);
    if (verb === "content-live-use") return this.contentLiveUse(arg);
    if (verb === "broadcast") return `broadcast to ${this.host.broadcastLine(arg)}`;
    if (verb === "restart") return this.scheduleRestart(arg);
    if (verb === "maintenance") return this.host.maint.applyMaintenance(db);
    if (verb === "restart-cancel") {
      // `reset`: the World reset card calls off its reset, never a plain restart that took its place
      if (arg === "reset" && !this.host.restartReset) return "no world reset pending";
      if (this.host.restartIn === undefined) return "no restart pending";
      this.host.restartIn = undefined;
      const reset = this.host.maint.callOffReset(); // it tells the players
      if (this.host.restartAnnounced && !reset) this.host.broadcastLine(this.host.restartWordedStop ? STOP_CANCELLED_TEXT : RESTART_CANCELLED_TEXT);
      this.host.restartAnnounced = false;
      this.host.restartStop = false;
      this.host.restartSaysRestart = false;
      log("info", "restart_cancelled", {});
      return reset ? "world reset cancelled" : "cancelled";
    }
    if (verb === "status") {
      // SYS-platform-beta/admin-console: who is in the game and any restart countdown, as JSON (the console's live panel).
      // admin-connections-tab: connected/idle seconds, room, and the address MASKED with a same-address group letter (the full
      // address never leaves the server; owner-questions-2026-11-05 §14).
      const live = [...this.host.sessions.values()].filter((s) => s.player);
      // Bots all run on the server's own loopback address, so they never form a same-address group (and show no address).
      const groups = ipGroups(live.map((s) => (s.bot ? "unknown" : s.ip)));
      const now = this.host.clock.now();
      const players = live.map((s, i) => {
        const p = s.player!;
        return {
          account: s.accountId === null ? null : db.accountName(s.accountId) ?? null, name: p.name, level: p.level, classId: p.classId,
          className: this.host.gameData.classes.get(p.classId)?.name ?? null,
          hp: p.hp, maxHp: p.maxHp, room: this.host.world.getRoom(p.room)?.template.name ?? null,
          // console-connected-since-signin: from the sign-in that brought the character in, not this socket
          connectedSec: Math.max(0, Math.floor((now - (s.enteredAt || s.openedAt)) / 1000)),
          idleSec: Math.max(0, Math.floor((now - (s.lastInputAt || s.openedAt)) / 1000)),
          ip: s.bot ? undefined : maskIp(s.ip), ipGroup: groups[i],
          // SYS-platform-beta/lag-meter: round trip now and the worst in 10 minutes (null before the first pong)
          lag: this.host.lag.of(s.transport, performance.now()),
          // SYS-platform-beta/offline-console: played by the offline runner (ADR-0027): the run, since when, on its way out
          // SYS-platform-beta/bots-session-path: a bot is marked as one, never as an autopilot run (its badge: bots-console-page)
          ...(s.bot ? { bot: true } : s.offline ? { offline: { target: s.offlineLog?.report.target ?? "", startedAt: s.offlineLog?.report.startedAt ?? null, stopping: s.offlineWindTicks !== null } } : {}),
        };
      });
      // The rates players get now: the operator's times any running event's (SYS-platform-beta/live-events).
      const { expMultiplier, cashMultiplier, dropMultiplier, spawnMultiplier, regenMultiplier, bannerLabel, notice } = this.host.world.effectiveOptions();
      // console-host-stats: process facts plus the nightly cleanup's last run (kept in the DB, so a restart keeps it) and time.
      const host = { ...(this.host.hostStats?.() ?? {}), lastCleanupAt: db.settings.serverSettings()[NIGHTLY_CLEANUP_AT_KEY] ?? null, cleanupAt: cleanupRunTime(sysopOptions.CLEANUP) };
      return JSON.stringify({ players, restartIn: this.host.restartIn ?? null, restartStop: this.host.restartStop, restartReset: this.host.restartReset, closeIn: this.host.maint.pendingCloseSeconds() ?? null, stopDue: this.host.stopDue, rates: { expMultiplier, cashMultiplier, dropMultiplier, spawnMultiplier, regenMultiplier, bannerLabel, notice }, events: this.eventRows(now), host });
    }
    if (verb === "lockouts") return JSON.stringify(this.lockoutList());
    if (verb === "bots") return JSON.stringify(this.host.offline.botList());
    if (verb === "clear-lockout") {
      const hit = this.lockoutRows().find((l) => l.id === arg);
      if (!hit) return "no such lockout";
      hit.counter.clear(hit.key);
      log("info", "lockout_cleared", { kind: hit.kind, ip: hit.ip, account: hit.account });
      return "lockout cleared";
    }
    if (verb === "rates") return this.setRates(db, arg);
    if (verb === "events") return this.adminEvents(db, arg);
    if (verb === "options") return this.setSysopOptions(db, arg);
    if (verb === "coin-sweep") {
      const totals = this.coinSweep();
      log("info", "coin_sweep", { nightly: false, ...totals });
      return JSON.stringify(totals);
    }
    if (verb === "spawn") {
      const answer = spawnInRoom(this.host, arg);
      return answer ? JSON.stringify(answer) : "bad arg";
    }
    if (verb === "wipe" && arg === "--all") {
      let wiped = 0;
      for (const id of db.allAccountIds()) if (this.wipeAccount(db, id)) wiped++;
      // wipe-all-keeps-browser-settings: every character is gone, so this is a fresh start as Reset world is: a browser drops
      // the settings it kept, and a new character of an old name inherits none (the id is a name, not game randomness).
      db.settings.markFreshStart(randomUUID());
      return `wiped ${wiped} character(s)`;
    }
    if (verb === "set") return this.adminSet(db, arg);
    if (verb === "test-tools") return runTestTool(this.host, db, arg, (name) => this.characterRowNamed(db, name));
    if (verb === "gang") {
      // SYS-gangs/sysop-gang-verbs (admin/gangVerbs.ts): the store is the world's, so the running server applies it.
      const spec = decodeGangSpec(arg);
      if (!spec) return "bad arg";
      return runGangVerb(this.host.world.gangs, spec, () => {
        const live = new Map<number, Player>();
        for (const sess of this.host.sessions.values()) if (sess.player) live.set(sess.player.id, sess.player);
        return db.loadAllRows().map((row) => {
          const p = live.get(row.id);
          return { name: givenName(p ?? row), gang: p ? p.gang : row.gang ?? "", online: p !== undefined };
        });
      });
    }
    if (verb === "kick-char" || verb === "wipe-char" || verb === "rename" || verb === "ban-ip" || verb === "unban-ip" || verb === "offline-stop") {
      return this.runCharacterVerb(db, verb, arg);
    }
    // The whole arg is the account name; a ban carries {account, reason} as JSON, so no name is ever split on a space.
    let name = arg;
    let reason = "";
    let until: string | null = null;
    let showReason = false;
    if (verb === "ban" || verb === "mute") {
      try {
        const parsed = JSON.parse(arg) as { account?: unknown; reason?: unknown; days?: unknown; showReason?: unknown };
        if (typeof parsed.account !== "string") return "bad arg";
        name = parsed.account;
        reason = typeof parsed.reason === "string" ? parsed.reason : "";
        until = banUntil(banDays(parsed.days), this.host.clock.now()); // s306 (audit gap 6): optional timed ban
        showReason = parsed.showReason === true; // audit gap 15: the sysop picks per ban (owner s307)
      } catch {
        return "bad arg";
      }
    }
    // Audit gap 8: `signout {"account","reason"}` hangs up the account's live sessions with a REVOKE_TEXT text (the
    // CLI's password reset queues it after revoking the sign-ins itself).
    let signoutText = "";
    if (verb === "signout") {
      try {
        const parsed = JSON.parse(arg) as { account?: unknown; reason?: unknown };
        const text = typeof parsed.reason === "string" ? (REVOKE_TEXT as Record<string, string>)[parsed.reason] : undefined;
        if (typeof parsed.account !== "string" || !text) return "bad arg";
        name = parsed.account;
        signoutText = text;
      } catch {
        return "bad arg";
      }
    }
    const account = db.findAccount(name);
    if (!account) return "no such account";
    const live = this.host.sessionsOfAccount(account.id);
    switch (verb) {
      case "kick":
        if (live.length === 0) return "not online";
        for (const s of live) this.host.hangUpSession(s, KICKED_TEXT, "server:kick");
        return "kicked";
      case "signout":
        for (const s of live) this.host.hangUpSession(s, signoutText, "server:signout", true);
        return live.length ? "signed out" : "not online";
      case "ban": {
        db.bans.setAccountBan(account.id, reason, until, showReason);
        db.sessions.deleteAccountSessions(account.id, "banned");
        const text = banText("account", { reason, until, showReason }, this.host.banAppeal(db));
        for (const s of live) this.host.hangUpSession(s, text, "server:ban", true);
        return live.length ? "banned+kicked" : "banned";
      }
      case "mute":
        db.chatRules.setMute(account.id, reason, until, showReason);
        refreshChatRules(db, account.id, live);
        return "muted";
      case "unmute":
        db.chatRules.liftMute(account.id);
        refreshChatRules(db, account.id, live);
        return "unmuted";
      case "unban":
        db.bans.setAccountBan(account.id, null);
        return "unbanned";
      case "wipe":
        return this.wipeAccount(db, account.id) ? "wiped" : "no character";
      case "delete-account": {
        this.wipeAccount(db, account.id); // kick, release item counts, drop sessions and the character
        for (const slot of db.listSlots(account.id)) this.host.world.retainedExp.delete(slot.user_id); // each slot's record (ADR-0024 §7)
        const gone = db.deleteAccountCompletely(account.id);
        // s306 (audit gap 20): as the self-serve erase does, its waiting mail goes and the confirmed address is told
        db.outbox.purgeOutbox(0, account.id);
        if (gone) this.host.mailAccount(account, (to, n, game) => deletionMail(to, n, { kind: "erased", bySysop: true }, game), "deletion");
        return gone ? "account deleted" : "no such account";
      }
      case "erase-account":
        // The self-serve delete's erase, now (account-settings.md §2): REROLL per character, then the account.
        try {
          return this.host.eraseAccount(db, account.id) ? "account erased" : "no such account";
        } catch (err) {
          db.noteEraseFailure(account.id, err instanceof Error ? err.message : String(err)); // deletion-cleanup (gap 18)
          throw err;
        }
      case "cancel-deletion":
        // s302 (audit gap 17): the sysop undoes a pending self-serve delete; the confirmed address hears about it.
        if (!account.deleting_at) return "no deletion pending";
        db.setDeletingAt(account.id, null);
        log("info", "account_delete_cancelled", { account: account.account_name, by: "sysop" });
        this.host.mailAccount(account, (to, name, game) => deletionMail(to, name, { kind: "cancelled", bySysop: true }, game), "deletion");
        return "deletion cancelled";
      default:
        return "unknown verb";
    }
  }

  /**
   * SYS-platform-beta/live-knobs (ADR-0014, D-010): arg is `{"expMultiplier"?: n | null, "cashMultiplier"?: n | null}`. A
   * number (validated as the environment's, (0, 1000]) applies at the next award and is saved so a restart keeps it; null
   * drops the saved override and goes back to the boot environment's value; `{}` only reports. Sessions in the game get
   * the new `serverOptions` at once (the client's badge). Returns the effective rates, the env values and the saved keys.
   */
  /**
   * The `options` admin verb (owner 2026-10-28: sysop options live in the admin console): arg is `{"NAME": "value" | null}`.
   * Each value is checked against the DLL's range, applied at once and saved (`option.<NAME>`); null puts back the
   * default. Returns every option's value, default and range.
   */
  /** The utility's coin sweep with the console's COINSWP / GCOINSW (world/coinSweep.ts); the rooms save with the next snapshot. */
  private coinSweep(): ReturnType<typeof runCoinSweep> {
    return runCoinSweep(this.host.world, sysopOptions.COINSWP, sysopOptions.GCOINSW);
  }

  private setSysopOptions(db: PlayerDatabase, arg: string): string {
    let req: Record<string, unknown>;
    try {
      req = JSON.parse(arg || "{}") as Record<string, unknown>;
    } catch {
      return "bad arg";
    }
    if (typeof req !== "object" || req === null || Array.isArray(req)) return "bad arg";
    const changes: [SysopOptionName, SysopOptionValue | null][] = [];
    for (const [raw, value] of Object.entries(req)) {
      const name = sysopOptionName(raw);
      if (!name) return `unknown option ${raw}`;
      if (value === null) { changes.push([name, null]); continue; }
      if (typeof value !== "string") return "bad arg";
      const v = parseSysopOption(name, value);
      if ("error" in v) return v.error;
      changes.push([name, v.value]);
    }
    // SYSOP ARENA's guard (arena_has_users): the switch waits until no player is in an arena room, so a
    // fight there never changes its death rules part-way.
    if (changes.some(([name, v]) => name === "ARENASAFE" && (v ?? true) !== this.host.world.arenaSafe)
      && this.host.world.allPlayers().some((p) => this.host.world.getRoom(p.room)?.template.roomType === ARENA_ROOM_TYPE)) {
      return "players in arena rooms"; // sysop-only reply, our words (§B, ADR-0021); the DLL's is
    }
    for (const [name, v] of changes) {
      const before = sysopOptions[name];
      setSysopOption(name, v);
      db.settings.setServerSetting(optionKey(name), v === null ? null : String(v));
      log("info", "sysop_option_changed", { option: name, from: before, to: sysopOptions[name] });
    }
    this.host.world.arenaSafe = sysopOptions.ARENASAFE;
    // SYS-platform-beta/avatars-server-toggle: turning Avatars on looks for the pack again (it may have been added since boot).
    if (changes.some(([name]) => name === "AVATARS")) refreshAvatarsInstalled();
    // SYS-platform-beta/loop-drops-option-live-push: an option the client reads (LOOPDROPS, USRCURNM) reaches every
    // session in the game now, not at its next prompt (an idle client sees none).
    for (const sess of this.host.sessions.values()) sess.syncServerOptions();
    return JSON.stringify({ options: describeSysopOptions(), restartOnly: RESTART_ONLY_OPTIONS });
  }

  private setRates(db: PlayerDatabase, arg: string): string {
    let req: Record<string, unknown>;
    try {
      req = JSON.parse(arg || "{}") as Record<string, unknown>;
    } catch {
      return "bad arg";
    }
    if (typeof req !== "object" || req === null || Array.isArray(req)) return "bad arg";
    const keys = Object.keys(req);
    const rateKeys = keys.filter((k) => !(TEXT_KEYS as readonly string[]).includes(k));
    if (rateKeys.some((k) => !(RATE_KEYS as readonly string[]).includes(k))) return "bad arg";
    for (const k of rateKeys as RateKey[]) {
      if (req[k] !== null && !validRate(k, req[k])) return `bad rate: above 0 and at most ${rateMax(k)}`;
    }
    // SYS-platform-beta/event-banner-label: free text, or null for none.
    const texts: Partial<Record<TextKey, string | null>> = {};
    for (const key of TEXT_KEYS) {
      if (!(key in req)) continue;
      const raw = req[key];
      const clean = typeof raw === "string" ? cleanBannerLabel(raw) : null;
      if (raw !== null && clean === null) return `bad ${key === "notice" ? "notice" : "banner label"}: at most ${MAX_BANNER_LABEL} characters`;
      texts[key] = clean;
    }
    const before = { ...this.host.world.operatorOptions };
    const next = { ...before };
    for (const key of RATE_KEYS) {
      if (!(key in req)) continue;
      const v = req[key] as number | null;
      next[key] = v === null ? VANILLA_OPERATOR_OPTIONS[key] : v;
      db.settings.setServerSetting(key, v === null ? null : String(v));
    }
    for (const key of TEXT_KEYS) {
      const t = texts[key];
      if (t === undefined) continue;
      next[key] = t ?? VANILLA_OPERATOR_OPTIONS[key];
      db.settings.setServerSetting(key, t);
    }
    this.host.world.operatorOptions = next;
    if (keys.length) {
      const pick = (o: OperatorOptions) => ({ ...Object.fromEntries(RATE_KEYS.map((k) => [k, o[k]])), bannerLabel: o.bannerLabel, notice: o.notice });
      log("info", "operator_options_changed", { from: pick(before), to: pick(next) });
      for (const sess of this.host.sessions.values()) sess.syncServerOptions();
    }
    const saved = Object.keys(db.settings.serverSettings()).filter((k) => (RATE_KEYS as readonly string[]).includes(k) || (TEXT_KEYS as readonly string[]).includes(k));
    return JSON.stringify({
      expMultiplier: next.expMultiplier,
      cashMultiplier: next.cashMultiplier,
      dropMultiplier: next.dropMultiplier,
      spawnMultiplier: next.spawnMultiplier,
      regenMultiplier: next.regenMultiplier,
      bannerLabel: next.bannerLabel,
      notice: next.notice,
      saved,
    });
  }

  /**
   * SYS-platform-beta/timed-restart: arg is `{"seconds": n}`. Announce at once, then at 10/5/1 minutes left
   * (`tickRestart`, once a loop second), then save everyone and exit through `onPlannedRestart`. A new schedule replaces
   * a pending one. `"reset": true` (SYS-platform-beta/reset-world): the restart resets the world (admin/resetWorld.ts); the
   * request alone changes nothing.
   */
  private scheduleRestart(arg: string): string {
    let seconds: number;
    let stop: boolean;
    let saysRestart: boolean;
    let reset: boolean;
    try {
      const j = JSON.parse(arg) as { seconds?: unknown; stop?: unknown; say?: unknown; reset?: unknown };
      seconds = j.seconds as number;
      stop = j.stop === true;
      saysRestart = stop && j.say === "restart";
      reset = j.reset === true;
    } catch {
      return "bad arg";
    }
    if (!Number.isInteger(seconds) || seconds < 0 || seconds > 24 * 3600 || (reset && stop)) return "bad arg";
    const refused = reset ? (this.host.resetWorld ? this.host.resetWorld.refusal() : "No reset was scheduled. This game server cannot reset its world.") : null;
    if (refused !== null) return refused;
    return this.beginCountdown(seconds, stop, saysRestart, reset);
  }

  /** True while a timed restart or stop, a stop waiting for the console, or a maintenance close is pending. */
  restartPending(): boolean {
    return this.host.restartIn !== undefined || this.host.stopDue || this.host.closeAtMs != null;
  }

  /** The countdown itself, shared by the admin verb and the daily restart (SYS-platform-beta/beta-daily-restart-tick-alert). */
  beginCountdown(seconds: number, stop: boolean, saysRestart: boolean, reset = false): string {
    const replaced = this.host.restartIn !== undefined || this.dropPendingClose();
    const calledOff = !reset && this.host.maint.callOffReset();
    this.host.restartReset = reset;
    this.host.restartIn = seconds;
    this.host.restartStop = stop;
    this.host.restartSaysRestart = saysRestart;
    this.host.stopDue = false;
    this.host.stopDueIsStop = false;
    log("info", stop ? "stop_scheduled" : "restart_scheduled", { seconds, ...(reset ? { reset } : {}) });
    // A 0-second restart fires on the restart subsystem's next tick, never here: onPlannedRestart exits the process,
    // and an exit inside this verb leaves its admin_commands row pending, so every boot ran it again (s405 VPS loop).
    if (seconds > 0) {
      this.host.broadcastLine(restartNotice(seconds, this.host.restartWordedStop, reset));
      this.host.restartAnnounced = true;
    }
    return `${replaced ? "rescheduled" : "scheduled"} ${stop ? "stop " : reset ? "world reset " : ""}in ${seconds} s${calledOff ? "; world reset called off" : ""}`;
  }

  /** A restart or stop replaces the pending close: the DB time goes too. True when one was pending. */
  private dropPendingClose(): boolean {
    if (this.host.closeAtMs == null) return false;
    this.host.closeAtMs = null;
    this.host.playerDb?.settings.setServerSetting(MAINTENANCE_CLOSE_AT_KEY, null);
    log("info", "maintenance_close_replaced", {});
    return true;
  }

  /** The console's list: running and upcoming events, then up to 10 recent ones, each with its state. */
  private eventRows(now: number): (LiveEvent & { state: "running" | "upcoming" | "ended" })[] {
    const state = (e: LiveEvent) => (now >= e.endAt ? "ended" : e.startAt <= now ? "running" : "upcoming") as "running" | "upcoming" | "ended";
    const live = this.host.liveEvents.filter((e) => now < e.endAt).map((e) => ({ ...e, state: state(e) }));
    const past = this.host.liveEvents.filter((e) => now >= e.endAt).sort((a, b) => b.endAt - a.endAt).slice(0, 10).map((e) => ({ ...e, state: state(e) }));
    return [...live, ...past];
  }

  /**
   * The `events` admin verb (SYS-platform-beta/live-events, ADR-0025): arg `{}` lists; `{"start": {name, minutes,
   * expMultiplier?, cashMultiplier?, startAt?}}` starts one now or schedules it (epoch ms); `{"end": id}` ends a running
   * event now or cancels an upcoming one. Returns `{now, rates, events}` (rates = what players get now) or a refusal.
   * SYS-platform-beta/live-events-more-effects (s435): a start may carry drop/spawn/regen boosts (D-031..D-033);
   * `{"presetSave": {name, minutes, ...rates}}` saves a preset (same name = replaced), `{"presetDelete": id}` deletes one;
   * the answer also carries `presets`, the boosts in `rates`, their `capped` flags and `boostCap`.
   */
  private adminEvents(db: PlayerDatabase, arg: string): string {
    let req: {
      start?: EventSpec; end?: unknown; presetSave?: PresetSpec & SeriesSpec; presetDelete?: unknown;
      seriesStart?: SeriesSpec; seriesEdit?: SeriesSpec & { id?: unknown }; seriesStop?: { id?: unknown; endRunning?: unknown };
    };
    try {
      req = JSON.parse(arg || "{}") as typeof req;
    } catch {
      return "bad arg";
    }
    if (typeof req !== "object" || req === null || Array.isArray(req)) return "bad arg";
    const now = this.host.clock.now();
    if (req.start !== undefined) {
      if (typeof req.start !== "object" || req.start === null) return "bad arg";
      const checked = checkEventSpec(req.start, now);
      if ("error" in checked) return checked.error;
      const id = db.events.addLiveEvent(checked);
      this.host.liveEvents.push({ id, ...checked });
      log("info", "live_event_added", { id, ...checked });
    } else if (req.end !== undefined) {
      const e = this.host.liveEvents.find((x) => x.id === req.end);
      if (!e) return "There is no such event.";
      if (now >= e.endAt) return "That event is already over.";
      if (e.startAt > now) {
        db.events.deleteLiveEvent(e.id);
        this.host.liveEvents = this.host.liveEvents.filter((x) => x !== e);
        this.host.eventAnnouncer.forget(e.id);
        log("info", "live_event_cancelled", { id: e.id, name: e.name });
      } else {
        e.endAt = now;
        db.events.setLiveEventEnd(e.id, now);
        log("info", "live_event_ended_early", { id: e.id, name: e.name });
      }
    } else if (req.seriesStart !== undefined || req.seriesEdit !== undefined) {
      // SYS-platform-beta/console-events-recurring (owner picks s735): a weekly series; an edit changes the runs from the next
      // one on (an upcoming planned run is planned again, a running one keeps its rates until it ends: pick 4A).
      const spec = req.seriesStart ?? req.seriesEdit;
      if (typeof spec !== "object" || spec === null) return "bad arg";
      const checked = checkSeriesSpec(spec);
      if ("error" in checked) return checked.error;
      const series = this.host.events.series;
      if (req.seriesEdit !== undefined) {
        const old = series.find((x) => x.id === req.seriesEdit!.id);
        if (!old) return "There is no such repeating event.";
        Object.assign(old, checked);
        db.events.updateEventSeries(old);
        this.dropUpcomingRuns(db, old.id, now);
        log("info", "live_event_series_edited", { ...old });
      } else {
        const id = db.events.addEventSeries(checked);
        series.push({ id, ...checked });
        log("info", "live_event_series_added", { id, ...checked });
      }
    } else if (req.seriesStop !== undefined) {
      const stop = req.seriesStop;
      if (typeof stop !== "object" || stop === null) return "bad arg";
      const s = this.host.events.series.find((x) => x.id === stop.id);
      if (!s) return "There is no such repeating event.";
      this.dropUpcomingRuns(db, s.id, now);
      const running = this.host.liveEvents.find((e) => e.seriesId === s.id && isRunning(e, now));
      if (running && stop.endRunning === true) {
        running.endAt = now;
        db.events.setLiveEventEnd(running.id, now);
        log("info", "live_event_ended_early", { id: running.id, name: running.name });
      }
      db.events.deleteEventSeries(s.id);
      for (const e of this.host.liveEvents) if (e.seriesId === s.id) e.seriesId = null;
      this.host.events.series = this.host.events.series.filter((x) => x !== s);
      log("info", "live_event_series_stopped", { id: s.id, name: s.name, endedRun: !!running && stop.endRunning === true });
    } else if (req.presetSave !== undefined) {
      if (typeof req.presetSave !== "object" || req.presetSave === null) return "bad arg";
      const plain = checkPresetSpec(req.presetSave);
      if ("error" in plain) return plain.error;
      let checked: typeof plain = plain;
      if (req.presetSave.days !== undefined) {
        const rep = checkSeriesSpec(req.presetSave);
        if ("error" in rep) return rep.error;
        checked = { ...plain, repeatDays: rep.days, startMinute: rep.startMinute };
      }
      const kept = db.events.eventPresets();
      if (kept.length >= MAX_PRESETS && !kept.some((p) => p.name.toLowerCase() === checked.name.toLowerCase())) {
        return `There are already ${MAX_PRESETS} presets. Delete one first.`;
      }
      const id = db.events.saveEventPreset(checked);
      log("info", "event_preset_saved", { id, ...checked });
    } else if (req.presetDelete !== undefined) {
      if (typeof req.presetDelete !== "number" || !db.events.deleteEventPreset(req.presetDelete)) return "There is no such preset.";
      log("info", "event_preset_deleted", { id: req.presetDelete });
    } else if (Object.keys(req).length) {
      return "bad arg";
    }
    if (req.start !== undefined || req.end !== undefined || req.seriesStart !== undefined || req.seriesEdit !== undefined || req.seriesStop !== undefined) {
      this.host.events.tickEvents();
    }
    const { expMultiplier, cashMultiplier, bannerLabel } = this.host.world.effectiveOptions();
    // SYS-platform-beta/live-events-cap-hint (owner 2026-11-09): the card shows the combined rates and says when the cap cut them.
    // SYS-platform-beta/everyday-rates: drops, spawns and regen are the everyday rate times the events' boost too (D-036..D-038).
    const base = this.host.world.operatorOptions, boost = this.host.world.eventBoost;
    const capped = {
      expMultiplier: base.expMultiplier * boost.expMultiplier > MAX_MULTIPLIER,
      cashMultiplier: base.cashMultiplier * boost.cashMultiplier > MAX_MULTIPLIER,
    };
    const boosts = Object.fromEntries(BOOST_KEYS.map((k) => [k, everydayRate(this.host.world, k)]));
    for (const k of BOOST_KEYS) (capped as Record<string, boolean>)[k] = boostCapped(this.host.liveEvents, now, k, base[k]);
    return JSON.stringify({
      now, rates: { expMultiplier, cashMultiplier, bannerLabel, ...boosts }, capped, cap: MAX_MULTIPLIER, boostCap: MAX_BOOST,
      events: this.eventRows(now), presets: db.events.eventPresets(), series: this.seriesRows(now),
    });
  }

  /** A series' upcoming planned runs go (an edit plans them again; a stop leaves none). A running one is not touched. */
  private dropUpcomingRuns(db: PlayerDatabase, seriesId: number, now: number): void {
    for (const e of this.host.liveEvents.filter((x) => x.seriesId === seriesId && x.startAt > now)) {
      db.events.deleteLiveEvent(e.id);
      this.host.eventAnnouncer.forget(e.id);
    }
    this.host.liveEvents = this.host.liveEvents.filter((x) => !(x.seriesId === seriesId && x.startAt > now));
  }

  /** The console's series list (pick 3A: one row each), with the run that is on or comes next. */
  private seriesRows(now: number): unknown[] {
    return this.host.events.series.map((s) => {
      const run = this.host.liveEvents.filter((e) => e.seriesId === s.id && now < e.endAt).sort((a, b) => a.startAt - b.startAt)[0];
      const days = [0, 1, 2, 3, 4, 5, 6].filter((d) => s.days & (1 << d));
      return { ...s, days, run: run ? { id: run.id, startAt: run.startAt, endAt: run.endAt, state: isRunning(run, now) ? "running" : "upcoming" } : null };
    });
  }

  /**
   * SYS-platform-beta/admin-set-character: set a character's experience, level, hit points or coins. An online character changes in
   * place (saved at once, with a fresh prompt so the client's status updates); an offline one is loaded, changed and saved.
   */
  private adminSet(db: PlayerDatabase, arg: string): string {
    const spec = decodeSetSpec(arg);
    if (!spec) return "bad arg";
    // A character's name picks that character (ADR-0024: an account holds several, each its own session), checked first so an
    // account named like one of its characters still reaches the one named; an account name picks its first live (else
    // saved) character. SYS-platform-beta/admin-set-character-target.
    const named = this.characterRowNamed(db, spec.account);
    const byName = db.findAccount(spec.account);
    // Never guess between two targets: a given name two characters share, or a name that is one account's and another's character.
    if (named === "ambiguous" || (named && byName && named.account_id !== byName.id)) return "ambiguous name: use the character's full name";
    const account = named?.account_id ? { id: named.account_id } : byName;
    if (!account) return "no such account";
    const live = this.host.sessionsOfAccount(account.id).find((s) => s.player && (!named || s.player.id === named.id));
    if (live?.player) {
      const wasUp = live.player.hp >= 1;
      const result = applySet(live.player, spec, this.host.gameData, this.host.rng);
      // Operator surface only (test setups): `set <who> hp 0` downs an online character the way a blow does: the party breaks up
      // (`check_kill_user`) and the room sees the knock-down line (knock_out_user), so the same drop path runs as in play.
      if (spec.field === "hp" && wasUp && live.player.hp < 1) {
        const hp = { before: live.player.hp, dead: false };
        if (!this.host.cmds.killIfDead(live, hp)) {
          // a blow's text ends its line first; an operator set sent nothing before, so the line would join the last one on the screen
          live.sendText("\r\n");
          this.host.broadcastToRoom(live.player, "\r\n", true);
          this.host.cmds.announceDropsToGround(live, hp);
        }
      }
      db.savePlayer(live.player);
      live.sendPrompt();
      return `${result} (online)`;
    }
    const row = named ?? db.loadByAccountId(account.id);
    if (!row) return "no character";
    const player = rowToPlayer(row);
    // rowToPlayer leaves the maxima at 0 (the login recomputes them): fill them first, or `hp full` sets 0/0 and every offline
    // set saves max_hp 0, which the next load caps HP to (player/loadValidation.ts). SYS-platform-beta/admin-set-hp-offline.
    const race = this.host.gameData.races.get(player.raceId);
    const cls = this.host.gameData.classes.get(player.classId);
    if (race && cls) calculateSecondaryStats(player, race, cls, this.host.gameData);
    const result = applySet(player, spec, this.host.gameData, this.host.rng);
    db.savePlayer(player);
    return result;
  }

  /**
   * Ban one address (optionally for `spec.days` days) and close every session on it, as an account ban hangs up the
   * account's sessions. The reply names the accounts seen on the address in the sign-in history (who it affects).
   */
  private banAddress(db: PlayerDatabase, ip: string, spec: Record<string, unknown>): string {
    let until: string | null;
    try {
      until = banUntil(banDays(spec.days), this.host.clock.now());
    } catch {
      return "bad arg";
    }
    const reason = typeof spec.reason === "string" ? spec.reason : "";
    const showReason = spec.showReason === true; // audit gap 15 (owner s307: the sysop picks per ban)
    db.bans.addIpBan(ip, reason, until, showReason);
    const key = canonicalIp(ip) ?? ip;
    const gone = [...this.host.sessions.values()].filter((s) => (canonicalIp(s.ip) ?? s.ip) === key);
    const text = banText("address", { reason, until, showReason }, this.host.banAppeal(db));
    for (const s of gone) this.host.hangUpSession(s, text, "server:ban-ip", true);
    const seen = db.bans.accountsSeenOnIp(ip);
    log("info", "ip_banned", { ip, reason, until, sessions: gone.length });
    return `banned ${maskIp(ip)} (${gone.length} session(s) closed${seen.length ? `; seen on it: ${seen.join(", ")}` : ""})`;
  }

  /** The saved character whose full name, else given name, is `name` (case-insensitive); "ambiguous" when two share it. */
  private characterRowNamed(db: PlayerDatabase, name: string): PlayerRow | "ambiguous" | undefined {
    const want = name.trim();
    const exact = db.loadByName(want);
    if (exact) return exact;
    const given = givenName({ name: want }).toLowerCase();
    const rows = db.loadAllRows().filter((r) => givenName(r).toLowerCase() === given);
    return rows.length > 1 ? "ambiguous" : rows[0];
  }

  /** The live session whose character's given name is `name` (case-insensitive). */
  private sessionOfCharacter(name: string): Session | undefined {
    const want = givenName({ name: name.trim() }).toLowerCase();
    return [...this.host.sessions.values()].find((s) => s.player && givenName(s.player).toLowerCase() === want);
  }

  /**
   * slice M per-character verbs (admin-console-multichar, admin-accounts-tab, admin-connections-tab; owner 2026-11-05).
   * `kick-char <name>`, `wipe-char <name>`, `rename {"name","given","family"}`, `ban-ip {"name","reason"}` (the address of
   * that character's live session, so the console never handles a full address), `unban-ip <id>`.
   * s306 (audit gap 16): `ban-ip` also takes `{"login": <sign-in history row id>}` (Recent logins; still no full address in
   * the console) or `{"ip": "<address>"}` (typed by hand), and an optional `"days"`.
   */
  private runCharacterVerb(db: PlayerDatabase, verb: string, arg: string): string {
    if (verb === "unban-ip") return db.bans.removeIpBan(Number(arg)) ? "unbanned" : "no such ban";
    let spec: Record<string, unknown> = { name: arg };
    if (verb === "rename" || verb === "ban-ip") {
      try {
        spec = JSON.parse(arg) as Record<string, unknown>;
      } catch {
        return "bad arg";
      }
    }
    if (verb === "ban-ip" && (spec.login !== undefined || spec.ip !== undefined)) {
      let ip: string | null | undefined;
      if (spec.login !== undefined) {
        if (typeof spec.login !== "number" || !Number.isInteger(spec.login)) return "bad arg";
        ip = db.bans.loginIp(spec.login);
        if (ip === undefined) return "no such sign-in";
      } else {
        ip = typeof spec.ip === "string" ? canonicalIp(spec.ip) : null;
        if (!ip) return "not an address";
      }
      if (ip === "unknown" || ip === "local") return "no address";
      return this.banAddress(db, ip, spec);
    }
    if (typeof spec.name !== "string" || !spec.name.trim()) return "bad arg";
    const live = this.sessionOfCharacter(spec.name);
    if (verb === "offline-stop") {
      // SYS-platform-beta/offline-console: the run ends as any offline stop does (walk out, quit, the card); a kick hangs up.
      if (!live) return "not online";
      if (!live.offline) return "not playing offline";
      if (live.offlineWindTicks !== null) return "already stopping";
      this.host.offline.endOffline(live, OFFLINE_SYSOP_STOP);
      return "stopping";
    }
    if (verb === "kick-char") {
      if (!live) return "not online";
      this.host.hangUpSession(live, KICKED_TEXT, "server:kick");
      return "kicked";
    }
    if (verb === "ban-ip") {
      if (!live) return "not online";
      if (live.ip === "unknown") return "no address";
      return this.banAddress(db, live.ip, spec);
    }
    const found = this.characterRowNamed(db, spec.name);
    if (found === "ambiguous") return "ambiguous name: use the character's full name";
    const row = found;
    if (!row) return "no such character";
    if (verb === "wipe-char") {
      const online = live?.player;
      if (live) this.host.hangUpSession(live, KICKED_TEXT, "server:wipe");
      releasePlayerItems(this.host.world, this.host.gameData, online ?? rowToPlayer(row)); // offline: the saved record's items
      this.host.world.retainedExp.deleteEvil(userKey(online ?? rowToPlayer(row))); // as wipeAccount; the kept experience stays
      if (row.gang) dropDeletedMember(this.host.world.gangs, row.gang, givenName(row));
      return db.deleteCharacterRows(row.id) ? "wiped" : "no such character";
    }
    // rename: offline only (the name is cached in live views), checked as the creation wizard checks a new name
    if (live) return "kick the character first";
    const given = typeof spec.given === "string" ? spec.given : "";
    const family = typeof spec.family === "string" ? spec.family : "";
    const check = validateName(given, family, { blankLastNameAllowed: this.host.blankLastNameAllowed ?? sysopOptions.BLANKLAST });
    if (!check.ok) return check.error;
    const oldGiven = givenName(row);
    if (check.given.toLowerCase() !== oldGiven.toLowerCase() && db.givenNameTaken(check.given)) return "name taken";
    if (!db.renamePlayer(row.id, check.fullName)) return "name taken";
    // the gang record names its leader by given name (GangRecord.leader)
    if (row.gang) {
      const g = this.host.world.gangs.get(row.gang);
      if (g && g.leader.toLowerCase() === oldGiven.toLowerCase()) { g.leader = check.given; this.host.world.gangs.touch(g); }
    }
    log("info", "character_renamed", { from: row.name, to: check.fullName });
    return `renamed to ${check.fullName}`;
  }

  /**
   * Kick, release the world item counts of the account's characters, online or saved, delete the records. The account stays.
   * An offline character's items go back too, as `delete_offline_mmud_user` hands every carried item and
   * key back to the item files: a count that outlives its copy would keep a limited item out of the world for good.
   */
  private wipeAccount(db: PlayerDatabase, accountId: number): boolean {
    const released = new Set<number>();
    for (const s of this.host.sessionsOfAccount(accountId)) {
      const p = s.player;
      this.host.hangUpSession(s, KICKED_TEXT, "server:wipe");
      if (!p) continue;
      releasePlayerItems(this.host.world, this.host.gameData, p);
      released.add(p.id);
    }
    db.sessions.deleteAccountSessions(accountId, "sysopWipe");
    // Every slot, one without a character too: `delete_offline_mmud_user` deletes the kept evil points before it looks for the
    // character. It leaves the permanent-info record, so the kept experience and settings stay.
    for (const slot of db.listSlots(accountId)) this.host.world.retainedExp.deleteEvil(slot.user_id);
    // delete_offline_mmud_user's gang step on the saved record (SYS-gangs/delete-char-gang)
    for (const row of db.loadAllRows()) {
      if (row.account_id !== accountId) continue;
      if (!released.has(row.id)) releasePlayerItems(this.host.world, this.host.gameData, rowToPlayer(row));
      if (row.gang) dropDeletedMember(this.host.world.gangs, row.gang, givenName(row));
    }
    return db.deletePlayersOfAccount(accountId) > 0;
  }

  /**
   * `content-publish <draftId>[,<draftId>...]` (a bundle: editor-review-flow S3): the drafts through `LivePublisher.publish` (rebase, its own check against the live use it
   * builds now, the worker, the step-boundary re-check, commit, apply). The row finishes when the publish is applied or
   * refused; its result is the `LivePublishOutcome` as JSON. Publishes queue behind each other inside the publisher.
   */
  private contentPublish(arg: string): string | Promise<string> {
    // `<d> <author>` (editor-ops-layer slice 3: the actor the CLI or a route named); a bare `<d>` was queued by an older CLI
    const row = parsePublishRow(arg);
    if (!row) return JSON.stringify({ ok: false, reason: "bad-draft" });
    const publisher = this.host.publisher;
    if (!publisher) return JSON.stringify({ ok: false, reason: "no-content-db" });
    return publisher.publish(row.draftIds, row.author).then((o) => JSON.stringify(o));
  }

  /** `content-live-use <json [{kind, id}]>`: who holds each record now (`LivePublisher.holders`), for the editor's preview. */
  private contentLiveUse(arg: string): string | Promise<string> {
    const publisher = this.host.publisher;
    if (!publisher) return JSON.stringify({ error: "no-content-db" });
    let keys: unknown;
    try {
      keys = JSON.parse(arg);
    } catch {
      return JSON.stringify({ error: "bad-arg" });
    }
    const ok = Array.isArray(keys) && keys.length <= CONTENT_LIVE_USE_MAX_KEYS && keys.every((k) =>
      k && typeof k === "object" && (CONTENT_KINDS as readonly string[]).includes((k as { kind?: unknown }).kind as string)
      && typeof (k as { id?: unknown }).id === "string");
    if (!ok) return JSON.stringify({ error: "bad-arg" });
    // mapRoomsMax: the editor's publish step warns when a draft takes the world past it (map-build-heap-scales-with-world)
    const mapRoomsMax = mapBuildHeap(this.host.gameData.rooms.size).roomsMax;
    return publisher.holders(keys as { kind: ContentKind; id: string }[]).then((holders) => JSON.stringify({ holders, mapRoomsMax }));
  }

  /** `bug-close` {id, reply}: dealt with on the console; the reporter is told, then the GitHub issue is closed. */
  private async adminCloseBug(db: PlayerDatabase, arg: string): Promise<string> {
    const { id, reply } = JSON.parse(arg) as { id: number; reply?: string };
    const text = String(reply ?? "").trim().slice(0, BUG_REPLY_MAX);
    if (!db.bugs.closeBugReport(id, text, "console")) return "no open bug report with that number";
    const row = db.bugs.getBugReport(id)!;
    const parts = ["closed", ...(await this.host.tellBugReporter(db, row, text))];
    if (!row.forwarded_url) parts.push("github: not forwarded");
    else if ((await this.host.bugForwarder?.setIssueState?.(row.forwarded_url, "closed", bugIssueCloseComment(text))) ?? false) parts.push("github closed");
    else {
      db.bugs.setBugIssueSync(id, "closed");
      parts.push("github: failed, will retry within the hour");
    }
    return parts.join("; ");
  }

  /** `request-close` {id, reply, note}: close in the DB, tell the player (sessions, mail), then close the GitHub issue. */
  private async adminCloseRequest(db: PlayerDatabase, arg: string): Promise<string> {
    const { id, reply, note } = JSON.parse(arg) as { id: number; reply?: string; note?: string };
    const text = String(reply ?? "").trim().slice(0, REQUEST_REPLY_MAX);
    if (!db.requests.closePlayerRequest(id, text, String(note ?? "").trim())) return "no open request with that number";
    const row = db.requests.getPlayerRequest(id)!;
    const parts = ["closed"];
    if (row.account_id !== null) parts.push(...await this.tellRequester(db, row.account_id, id, text ? "answered" : "closed",
      (to) => requestReplyMail(to, { id, reply: text, asked: row.text }, this.host.gameName())));
    parts.push(await this.syncRequestIssue(db, row, "closed", text));
    return parts.join("; ");
  }

  /** `request-reopen` <id>: reopen, tell the player (sessions, mail; audit gap 21), then reopen the GitHub issue. */
  private async adminReopenRequest(db: PlayerDatabase, arg: string): Promise<string> {
    const id = Number(arg);
    if (!db.requests.reopenPlayerRequest(id)) return "no closed request with that number";
    const row = db.requests.getPlayerRequest(id)!;
    const parts = ["reopened"];
    if (row.account_id !== null) parts.push(...await this.tellRequester(db, row.account_id, id, "reopened",
      (to) => requestReopenedMail(to, { id, asked: row.text }, this.host.gameName())));
    parts.push(await this.syncRequestIssue(db, row, "open", ""));
    return parts.join("; ");
  }

  /** The requester's live sessions, then a mail to a confirmed address (kept and retried by the outbox); the result parts. */
  private async tellRequester(db: PlayerDatabase, accountId: number, id: number, outcome: RequestAnsweredMessage["outcome"],
    mail: (to: string) => MailMessage): Promise<string[]> {
    const told = this.host.notifyRequestAnswered(db, accountId, id, outcome);
    const parts = [`told ${told} session${told === 1 ? "" : "s"}`];
    const acct = db.accountName(accountId);
    const account = acct === undefined ? undefined : db.findAccount(acct);
    // s299: the result says what really happened to the mail (the send is awaited, not assumed).
    if (!this.host.emailPackOn()) parts.push("not mailed (email is off)");
    else if (!account?.email || !account.email_verified_at) parts.push("not mailed (no confirmed address)");
    else {
      // s304 (email-outbox): a failed send is kept and tried again; the result says so.
      const r = await this.host.outbox!.send(outcome === "reopened" ? "reopened" : "reply", mail(account.email), { accountId: account.id });
      parts.push(r.ok ? "mailed" : `mail failed (${r.error})${r.willRetry ? ", will try again (see Mail problems)" : ""}`);
    }
    return parts;
  }

  /** Post the close/reopen to the request's GitHub issue; a failure is recorded as owed (retried by `bugs forward`). */
  private async syncRequestIssue(db: PlayerDatabase, row: PlayerRequestRow, state: "open" | "closed", reply: string): Promise<string> {
    if (!row.forwarded_url) return "github: not forwarded";
    const ok = (await this.host.bugForwarder?.setIssueState?.(row.forwarded_url, state, issueSyncComment(state, reply))) ?? false;
    if (ok) {
      db.requests.setRequestIssueSync(row.id, "");
      return `github ${state}`;
    }
    db.requests.setRequestIssueSync(row.id, state);
    log("warn", "request_issue_sync_owed", { id: row.id, state });
    return "github: failed, will retry on Forward now";
  }

  /**
   * s302 (audit gap 5): every sign-in lock in force, for the console. The full address never leaves the server: each row
   * carries the masked address and an opaque id that `clear-lockout` takes.
   */
  private lockoutList(): { id: string; kind: string; ip: string | null; account: string | null; until: string }[] {
    return this.lockoutRows().map(({ counter: _c, key: _k, ...rest }) => rest);
  }

  private lockoutRows() {
    const rows: { id: string; kind: string; ip: string | null; account: string | null; until: string; counter: WindowCounter; key: string }[] = [];
    const add = (counter: WindowCounter, label: string, parse: (key: string) => { ip: string | null; account: string | null; kind: string }) => {
      for (const { key, until } of counter.blockedKeys()) {
        const p = parse(key);
        rows.push({ id: sha256(`${label}|${key}`).slice(0, 16), ...p, ip: p.ip === null ? null : maskIp(p.ip), until: new Date(until).toISOString(), counter, key });
      }
    };
    add(this.host.authFailures, "auth", (key) => {
      const m = /^ip:(.*?)(?:\|acct:(.*))?$/.exec(key);
      return m?.[2] !== undefined
        ? { ip: m[1], account: m[2], kind: "Wrong passwords for this account from this IP address" }
        : { ip: m?.[1] ?? key, account: null, kind: "Wrong passwords from this IP address" };
    });
    add(this.host.accountFailures, "account", (key) => ({ ip: null, account: key, kind: "Wrong passwords for this account from many IP addresses" }));
    add(this.host.tokenFailures, "token", (key) => ({ ip: key.replace(/^ip:/, ""), account: null, kind: "Expired or bad sign-in links from this IP address" }));
    rows.sort((a, b) => a.until.localeCompare(b.until));
    return rows;
  }
}
