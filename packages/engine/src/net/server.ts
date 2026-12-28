import { type DiscordPostResult } from "../commands/gossipRelay.js";
import type { LivePublisher } from "../content/livePublish.js";
import { ClientGameData } from "../platform/clientGameData.js";
import type { OfflineRunner } from "../offline/offlineRunner.js";
import { setSysopOption, sysopOptions } from "../data/sysopOptions.js";
import { runNightlyPlayerPass } from "../world/nightlyCleanup.js";
import { type SessionTransport } from "@lazarus/protocol/transports/sessionTransport";
import { WsListener } from "@lazarus/protocol/transports/wsTransport";
import { LinkListener, listenUnix } from "@lazarus/protocol/transports/linkTransport";
import { edgeLimitsOf } from "@lazarus/protocol/transports/link";
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from "node:http";
import { scryptHasher, type PasswordHasher } from "../platform/passwords.js";
import { DEFAULT_RATE_LIMITS, TokenBucket, WindowCounter, type RateLimitConfig } from "@lazarus/protocol/rateLimit";
import { log, logError } from "@lazarus/protocol/log";
import { BotRoster } from "../platform/bots/roster.js";
import { BOT_RUN_SETTINGS } from "../platform/bots/governor.js";
import { type BugForwarder } from "../platform/bugReports.js";
import type { MailMessage, Mailer } from "../platform/mailer.js";
import { MailOutbox, type OutboxKind } from "../platform/outbox.js";
import { ONE_CLICK_PATH, type EmailMode } from "../platform/emailPack.js";
import { TURNSTILE_FAILED_OPEN_KEY, type TurnstileConfig, type TurnstileWhen } from "../platform/turnstile.js";
import { CastingType } from "../types/common.js";
import { performPlayerDeath } from "../world/playerDeath.js";
import { dismissUsersAngels } from "../world/dismissAngels.js";
import { releasePlayerItems } from "../world/itemLimits.js";
import type { Player } from "../types/player.js";
import type { GameData } from "../types/templates.js";
import { roomKey } from "../types/templates.js";
import type { WorldState } from "../world/state.js";
import type { CommandContext, CommandDispatcher } from "../commands/dispatch.js";
import type { RoomCoords } from "../types/common.js";
import { runTextBlockScript } from "../quests/host.js";
import { displayRoom } from "../commands/look.js";
import { dropParty, leaveParty, stopFollowing, type PartyIo } from "../commands/party.js";

import type { CombatEvent } from "../combat/autocombat.js";
import type { Subsystem } from "../loop.js";
import { PlayerDatabase, type AccountRow, type BugReportRow, type PlayerRow, type SessionTokenRow } from "../data/database.js";
import { defaultClock, defaultRng, mulberry32, type Clock, type Rng } from "../util/rng.js";
import { VersionedMap } from "../util/versionedMap.js";
import { Session } from "./session.js";
import { PASSWORD_MIN } from "./accountSettings.js";
import type { ChatTag, PrivacyInfo, ServerFactsMessage, RequestAnsweredMessage, StatEditorSubmission, CreationSubmitMessage } from "@lazarus/protocol/messages";
import { CreationFlow } from "./creation.js";
import { PlayerLifecycle } from "./lifecycle.js";
import { CombatEventRouter } from "../combat/combatEvents.js";
import { KeptParties, RESTART_PARTIES_KEY, parseSnapshot } from "./restartParties.js";
import { KeptSessionStarts, RESTART_SESSIONS_KEY, parseSessionStarts } from "./restartSessions.js";
import { REVOKE_TEXT } from "../platform/bans.js";
import { bannerRequestSha } from "../platform/banner.js";
import { type BackupSchedule } from "../platform/backups.js";

import { type CommandResidue, type PrfCarry } from "../commands/colors.js";
import type { FetchLike } from "../platform/webPush.js";
import { EventAnnouncer, type LiveEvent } from "../world/liveEvents.js";
import { metrics } from "@lazarus/protocol/metrics";
import { loadTelemetry, type TelemetrySample } from "../platform/loadTelemetry.js";
import { playCounts } from "../platform/playCounts.js";
import type { ResetWorldRequest } from "../admin/resetWorld.js";
import { LAG_PING_MS, LagMeter, type LagSummary } from "@lazarus/protocol/lagMeter";
import { DEVICE_LOGIN_PATH, KeepGrants } from "../platform/deviceLogin.js";
import { EmailFlow } from "./server/email.js";
import { BugReports } from "./server/bugReports.js";
import { BotSessions } from "./server/bots.js";
import { Handover } from "./server/handover.js";
import { AdminCommands } from "./server/admin.js";
import { AuthFlow } from "./server/auth.js";
// SYS-platform-beta/server-ts-split-import-cycle: the texts and helpers net/server/*.ts share live in a leaf module.
import { ACCOUNT_CHALLENGE_TEXT, type BotListRow, CODE_DEAD_TEXT, CODE_NO_ADDRESS, CODE_SIGN_IN_AGAIN, EMAIL_ACTIONS, INVITE_INVALID, KICKED_TEXT, LOGIN_FAILED, MAIL_LIMITED, mailPairKey, MUST_CHANGE_PASSWORD, NAME_TAKEN, NO_FREE_SLOT_TEXT, PRIVACY_REQUIRED_TEXT, RESTART_CANCELLED_TEXT, RESTART_VERB_MAX_AGE_MS, restartNotice, RESUME_RETRY_GRACE_MS, s16, sha256, STALE_PONG_MS, STOP_CANCELLED_TEXT, stripControlChars, suicideWord, TEMP_PASSWORD_EXPIRED, VERIFY_LINK_GONE, type WebhookFetch } from "./server/shared.js";
export { ACCOUNT_CHALLENGE_TEXT, type BotListRow, CODE_DEAD_TEXT, CODE_NO_ADDRESS, CODE_SIGN_IN_AGAIN, EMAIL_ACTIONS, INVITE_INVALID, KICKED_TEXT, LOGIN_FAILED, MAIL_LIMITED, mailPairKey, MUST_CHANGE_PASSWORD, NAME_TAKEN, NO_FREE_SLOT_TEXT, PRIVACY_REQUIRED_TEXT, RESTART_CANCELLED_TEXT, RESTART_VERB_MAX_AGE_MS, restartNotice, RESUME_RETRY_GRACE_MS, s16, sha256, STALE_PONG_MS, STOP_CANCELLED_TEXT, stripControlChars, suicideWord, TEMP_PASSWORD_EXPIRED, VERIFY_LINK_GONE, type WebhookFetch };
import { AccountFlow } from "./server/account.js";
import { MessageRouter } from "./server/messages.js";
import { CommandRunner } from "./server/commands.js";
import { OfflineRuns } from "./server/offline.js";
import { PreAuth } from "./server/preAuth.js";
import { SessionTokens } from "./server/tokens.js";
import { LiveEvents } from "./server/events.js";
import { Maintenance } from "./server/maintenance.js";
import type { PlatformOptions } from "./server/options.js";
import { AuthLimits } from "./server/authLimits.js";
import { AccountHelpers } from "./server/accountHelpers.js";
import { ServerFacts } from "./server/serverFacts.js";
import { AdminPoll, BUG_PASS_MS } from "./server/adminPoll.js";
import { OccupantsSync } from "./server/occupants.js";
import { TickSubsystems } from "./server/tickSubsystems.js";
import { RoomText } from "./server/roomText.js";
import { Connections, type QuietLogoff } from "./server/connections.js";
import { Shutdown } from "./server/shutdown.js";


// SYS-platform-beta/load-socket-bot-mode: moved to platform/bots/governor.ts (the soak rig's socket bots share it).
export { BOT_RUN_SETTINGS };
export { BOT_REST_MS } from "./server/shared.js";

export { type PlatformOptions } from "./server/options.js";
export { closeSideOf } from "./server/connections.js";

export class GameServer {
  /** @internal net/server modules */
  /** The WebSocket listener on `http` (net/transports/wsTransport.ts); none in the harness. */
  wsListener?: WsListener;
  /** @internal net/server modules */
  linkListener?: LinkListener;
  /** @internal net/server modules */
  /** SYS-platform-beta/map-data-ready-gate: starts the link / WebSocket listener; null once open (or never deferred). */
  pendingOpen: (() => void) | null = null;
  /** @internal net/server modules */
  /** The listening HTTP server the WebSocket upgrades ride on (it also answers /healthz); none in the harness. */
  http: HttpServer | null = null;
  /** @internal net/server modules */
  sessions = new Map<SessionTransport, Session>();
  /** @internal net/server modules */
  /** SYS-platform-beta/timed-restart: seconds left on the operator's restart countdown (undefined = none pending). */
  restartIn: number | undefined;
  /** @internal net/server modules */
  /** The pending countdown ends in a stop, not a restart: the console's timed Stop engine does the `docker stop`. */
  restartStop = false;
  /** @internal net/server modules */
  /**
   * SYS-platform-beta/apply-restart-warning-wording: a stop the console follows at once with a fresh start (Settings
   * Apply) is a restart to the players, so its notices say restart; it still ends in stopDue.
   */
  restartSaysRestart = false;
  /** @internal net/server modules */
  /** Whether this countdown's notices are worded as a shutdown. */
  /**
   * SYS-platform-beta/edge-stop-leftover-cancel-notice (R6, owner s504 "say nothing"): this boot announced the pending restart
   * or stop (any of seconds > 0 is broadcast when scheduled; a player entering later hears it at entry). A cancel speaks only
   * then: a hung engine's Stop now leaves a 0 s stop and its cancel, run on the next boot in id order, and a 0 s stop is
   * announced to nobody.
   */
  restartAnnounced = false;
  /** @internal net/server modules */
  /**
   * SYS-platform-beta/reset-world: the pending restart resets the world. Kept in memory only, so anything that ends the
   * countdown early (a cancel, another countdown, a stop, a crash) calls the reset off; only reaching 0 writes the marker.
   */
  restartReset = false;
  /** What a world reset needs from the host (index.ts, admin/resetWorld.ts resetWorldRequest); undefined = it cannot be asked for. */
  resetWorld?: ResetWorldRequest;
  /** @internal net/server modules */
  get restartWordedStop(): boolean {
    return this.restartStop && !this.restartSaysRestart;
  }
  /** @internal net/server modules */
  /** A stop countdown reached 0: the console stops the container now (it polls `status` for this). */
  stopDue = false;
  /** @internal net/server modules */
  /** The due stop is a real one (not Settings Apply's stop-then-start): `stop()` closes 1000, not 1012. */
  stopDueIsStop = false;
  /** @internal net/server modules */
  /** `stop()` ran: every close ends its session at once (no reconnect grace). */
  stopping = false;
  /** @internal net/server modules */
  /** See `GameServerOptions.probeMs`. */
  readonly probeMs: number;
  /** Called when the countdown reaches zero; index.ts saves, closes and exits so the supervisor starts a fresh process. */
  onPlannedRestart?: () => void;
  /** @internal net/server modules */
  /**
   * SYS-platform-beta/live-knobs: the rates the environment gave at boot, what `rates` falls back to when a saved override
   * is cleared. index.ts sets it; the default is the world's options at construction (vanilla in the harness).
   */
  /**
   * s334 (SYS-platform-beta/console-host-stats): the process's uptime, memory and CPU for the console's Overview tiles.
   * Set by index.ts, which owns the process (the nightly cleanup re-boots the server in the same process). Host facts
   * only, no game effect (ADR-0021).
   */
  hostStats?: () => { uptimeSec: number; rssMb: number; cpuPct: number | null };
  /** @internal net/server modules */
  /** The DLL's global PRF buffer between tells (commands/colors.ts `PrfCarry`): every session's next game text carries it first. */
  readonly prfCarry: PrfCarry = { text: "" };
  /** @internal net/server modules */
  playerSessions = new VersionedMap<number, Session>();
  /** @internal net/server modules */
  playerDb: PlayerDatabase | null;
  /** @internal net/server modules */
  /**
   * Injectable RNG (Faithfulness D7). Production uses defaultRng (→ Math.random);
   * the oracle harness passes a seeded RNG so command + combat-display output is
   * deterministic. Flows into every CommandContext this server builds and into
   * the weapon-message variant picker.
   */
  rng: Rng;
  /**
   * F-114 slice-class gate (ADR-0004 playable-first omission). Production leaves this
   * ON: only the shipped slices' classes (SLICE_CREATABLE_CLASS_IDS) are creatable
   * and `creationStart` tags the rest `available:false`. The oracle harness turns it
   * OFF (ADR-0002 seam, like `listen`) because faithfulness fixtures diff engine vs
   * VANILLA, which offers every class — the gate is a deployment restriction, not a
   * mechanic under test.
   */
  private sliceClassGate: boolean;
  /** @internal net/server modules */
  /** A harness override; production reads the BLANKLAST console option at each use. */
  blankLastNameAllowed: boolean | undefined;
  /** @internal net/server modules */
  /** Character creation + stat-training flow (extracted, P5.2). */
  creation: CreationFlow;
  /** SYS-platform-beta/bots-accounts (ADR-0031): the bot roster; null without a database. */
  readonly botRoster: BotRoster | null;
  /** @internal net/server modules */
  /** Leaving-the-Realm lifecycle: quit / reroll / suicide (extracted, P5.2). */
  lifecycle: PlayerLifecycle;
  /** Combat/aggro/pursuit event → session output routing (extracted, P5.2). */
  private combatEvents: CombatEventRouter;
  /** @internal net/server modules */
  passwords: PasswordHasher;
  /** @internal net/server modules */
  passwordMin: number;
  /** @internal net/server modules */
  /** SYS-platform-beta/invite-gate-live: the console's INVITEGATE option, read at each sign-up. */
  get inviteGate(): boolean {
    return sysopOptions.INVITEGATE;
  }
  /** @internal net/server modules */
  /** Ticks per real second (`TEST_GAME_SPEED`, SYS-platform-beta/test-rig-speed); 1 on every real host. */
  readonly gameSpeed: number;
  private maxPlayers: number | undefined;
  /** @internal net/server modules */
  limits: RateLimitConfig;
  /** @internal net/server modules */
  clock: Clock;
  private trustProxy: boolean;
  /** @internal net/server modules */
  keepalive: ReturnType<typeof setInterval> | undefined;
  /** @internal net/server modules */
  tokenRenewal: ReturnType<typeof setInterval> | undefined;
  /** @internal net/server modules */
  httpTrustsXff = false;
  /** @internal net/server modules */
  /** account-stay-signed-in: one-time grants a kept sign-in hands its page (platform/deviceLogin.ts). */
  readonly keepGrants = new KeepGrants();
  /** @internal net/server modules */
  lagPing: ReturnType<typeof setInterval> | undefined;
  /** @internal net/server modules */
  /** SYS-platform-beta/lag-meter: round trips per socket (memory only) and each socket's last timing ping. */
  readonly lag = new LagMeter<SessionTransport>();
  /** @internal net/server modules */
  build: string;
  /** @internal net/server modules */
  tick: () => number;
  /** @internal net/server modules */
  bugForwarder: BugForwarder | null;
  /** @internal net/server modules */
  backups: { dir: string; schedule: () => BackupSchedule } | null;
  /** @internal net/server modules */
  mailer: Mailer | null;
  /** @internal net/server modules */
  turnstile: TurnstileConfig | null;
  /** @internal net/server modules */
  /** Covered messages whose token check is out to Cloudflare; a second one from the same socket meanwhile is refused. */
  turnstileBusy = new WeakSet<Session>();
  /** @internal net/server modules */
  /** edge-restart-turnstile-resume: held link sockets whose one Turnstile-free resume is spent. */
  heldPassUsed = new WeakSet<Session>();
  /** @internal net/server modules */
  /** edge-restart-party-kept: the last engine's parties, re-linked as their members enter within the window; null after it. */
  keptParties: KeptParties | null = null;
  /** @internal net/server modules */
  /** The restart snapshots this boot read (raw), handed on by a stop before `openToPlayers()`. */
  unopenedSnapshots: { parties: string | null; starts: string | null } | null = null;
  /** @internal net/server modules */
  /** load-telemetry-session-split: the last engine's session starts, handed to characters entering within the window. */
  keptStarts: KeptSessionStarts | null = null;
  /** @internal net/server modules */
  /** load-telemetry-session-split: at a 1012 restart, the players whose session start went to the next engine (not ended here). */
  startsHandedOn = new Set<number>();
  /** @internal net/server modules */
  /** Checks that were let through because Cloudflare could not be reached (sign-in, recover, resume), since this start. */
  turnstileFailedOpen = 0;
  /** @internal net/server modules */
  /** Address -> when its passed check stops covering `resume` (every-visit level): reconnects and the picker need no new token. */
  turnstilePass = new Map<string, number>();
  /** @internal net/server modules */
  forgotByIp: WindowCounter;
  /** @internal net/server modules */
  forgotByAddress: WindowCounter;
  /** @internal net/server modules */
  verifyMails: WindowCounter;
  /** @internal net/server modules */
  /** email-code-signup: code mails before sign-in, per IP (a chain of `replaces` must not mail any number of addresses). */
  codeMailsByIp: WindowCounter;
  /** @internal net/server modules */
  /** A6: reset and code mails per address and requester (`mailPairKey`). */
  mailsByAddressIp: WindowCounter;
  /** @internal net/server modules */
  webhookFetch: WebhookFetch | null;
  /** @internal net/server modules */
  /** Failed sign-ins keyed by `ip:<addr>` and `acct:<name>`; account creations by IP; bug reports by account. */
  authFailures: WindowCounter;
  /** @internal net/server modules */
  tokenFailures: WindowCounter;
  /** @internal net/server modules */
  /** Failed password sign-ins per account from every address (the distributed-guessing ceiling). */
  accountFailures: WindowCounter;
  /** @internal net/server modules */
  creates: WindowCounter;
  /** @internal net/server modules */
  bugReports: WindowCounter;

  /** @internal net/server modules */
  readonly email: EmailFlow;
  /** @internal net/server modules */
  readonly bugs: BugReports;
  /** @internal net/server modules */
  readonly bots: BotSessions;
  /** @internal net/server modules */
  readonly handover: Handover;
  /** @internal net/server modules */
  readonly admin: AdminCommands;
  /** @internal net/server modules */
  readonly auth: AuthFlow;
  /** @internal net/server modules */
  readonly account: AccountFlow;
  /** @internal net/server modules */
  readonly msgs: MessageRouter;
  /** @internal net/server modules */
  readonly cmds: CommandRunner;
  /** @internal net/server modules */
  readonly offline: OfflineRuns;
  /** @internal net/server modules */
  readonly preAuth: PreAuth;
  /** @internal net/server modules */
  readonly tokens: SessionTokens;
  /** @internal net/server modules */
  readonly events: LiveEvents;
  /** @internal net/server modules */
  readonly maint: Maintenance;

  /** @internal net/server modules */
  readonly authLimits: AuthLimits;
  /** @internal net/server modules */
  readonly accounts: AccountHelpers;
  /** @internal net/server modules */
  readonly facts: ServerFacts;
  /** @internal net/server modules */
  readonly adminPoll: AdminPoll;
  /** @internal net/server modules */
  readonly occupantsSync: OccupantsSync;
  /** @internal net/server modules */
  readonly ticks: TickSubsystems;
  /** @internal net/server modules */
  readonly roomText: RoomText;
  /** @internal net/server modules */
  readonly connections: Connections;
  /** @internal net/server modules */
  readonly shutdown: Shutdown;

  constructor(
    port: number,
    /** @internal net/server modules */
    public world: WorldState,
    /** @internal net/server modules */
    public gameData: GameData,
    /** @internal net/server modules */
    public dispatcher: CommandDispatcher,
    playerDb?: PlayerDatabase,
    options?: { listen?: boolean; rng?: Rng; botRng?: Rng; allowedOrigin?: string; sliceClassGate?: boolean; blankLastNameAllowed?: boolean } & PlatformOptions,
  ) {
    this.email = new EmailFlow(this);
    this.authLimits = new AuthLimits(this);
    this.accounts = new AccountHelpers(this);
    this.facts = new ServerFacts(this);
    this.adminPoll = new AdminPoll(this);
    this.occupantsSync = new OccupantsSync(this);
    this.ticks = new TickSubsystems(this);
    this.roomText = new RoomText(this);
    this.connections = new Connections(this);
    this.shutdown = new Shutdown(this);
    this.bugs = new BugReports(this);
    this.bots = new BotSessions(this);
    this.handover = new Handover(this);
    this.admin = new AdminCommands(this);
    this.auth = new AuthFlow(this);
    this.account = new AccountFlow(this);
    this.msgs = new MessageRouter(this);
    this.cmds = new CommandRunner(this);
    this.offline = new OfflineRuns(this);
    this.preAuth = new PreAuth(this);
    this.tokens = new SessionTokens(this);
    this.events = new LiveEvents(this);
    this.maint = new Maintenance(this);
    this.playerDb = playerDb ?? null;
    this.clientData = options?.clientData ?? null;
    if (this.playerDb) { // SYS-preferences/keep-exp-persist: the kept-exp record lives on the account row
      const db = this.playerDb;
      this.world.retainedExp.attach({
        get: (id) => db.keptExp(id),
        set: (id, pair) => db.setKeptExp(id, pair),
        getSettings: (id) => db.permanentSettings(id),
        setSettings: (id, settings) => db.setPermanentSettings(id, settings),
        getEvil: (id) => db.keptEvil(id),
        setEvil: (id, evil) => db.setKeptEvil(id, evil),
      });
    }
    this.rng = options?.rng ?? defaultRng;
    this.sliceClassGate = options?.sliceClassGate ?? true;
    this.blankLastNameAllowed = options?.blankLastNameAllowed; // else BLANKLAST (BLANK_LASTNAME_ALLOWED, shipped 0)
    this.passwords = options?.passwords ?? scryptHasher();
    this.passwordMin = options?.passwordMin ?? PASSWORD_MIN;
    if (options?.inviteGate !== undefined) setSysopOption("INVITEGATE", options.inviteGate);
    this.gameSpeed = options?.gameSpeed ?? 1;
    this.maxPlayers = options?.maxPlayers;
    this.limits = { ...DEFAULT_RATE_LIMITS, ...options?.rateLimits };
    this.clock = options?.clock ?? defaultClock;
    if (this.playerDb) { // edge-restart-party-kept: read once; a second boot (or a crash after this one) finds nothing
      const rawParties = this.playerDb.settings.serverSettings()[RESTART_PARTIES_KEY];
      const snap = parseSnapshot(rawParties, this.clock.now());
      this.playerDb.settings.setServerSetting(RESTART_PARTIES_KEY, null);
      if (snap) this.keptParties = new KeptParties(snap);
      const rawStarts = this.playerDb.settings.serverSettings()[RESTART_SESSIONS_KEY];
      const starts = parseSessionStarts(rawStarts, this.clock.now());
      this.playerDb.settings.setServerSetting(RESTART_SESSIONS_KEY, null);
      // restart-party-window-gated-boot: a stop before the open hands these on unread (nobody could have come back yet)
      this.unopenedSnapshots = { parties: snap ? rawParties! : null, starts: starts ? rawStarts! : null };
      if (starts) this.keptStarts = new KeptSessionStarts(starts, (ms) => loadTelemetry.sessionEnded(ms));
    }
    this.pushFetch = options?.pushFetch;
    this.allowedOrigin = options?.allowedOrigin;
    this.trustProxy = options?.trustProxy ?? false;
    this.build = options?.build ?? "dev";
    this.tick = options?.tick ?? (() => 0);
    this.bugForwarder = options?.bugForwarder ?? null;
    this.backups = options?.backups ?? null;
    this.mailer = options?.mailer ?? null;
    this.turnstile = options?.turnstile ?? null;
    this.playerDb?.settings.setServerSetting(TURNSTILE_FAILED_OPEN_KEY, null); // the console's count is "since start": gone until the first failed-open
    this.events.loadLiveEvents();
    this.webhookFetch = options?.webhookFetch === undefined ? ((globalThis.fetch as unknown as WebhookFetch | undefined) ?? null) : options.webhookFetch;
    this.authFailures = new WindowCounter(this.limits.maxAuthFailures, this.limits.authFailureWindowMs, this.clock);
    this.tokenFailures = new WindowCounter(this.limits.maxTokenFailures, this.limits.tokenFailureWindowMs, this.clock);
    this.accountFailures = new WindowCounter(this.limits.maxAccountFailures, this.limits.accountFailureWindowMs, this.clock);
    this.creates = new WindowCounter(this.limits.maxCreatesPerIp, this.limits.createWindowMs, this.clock);
    this.bugReports = new WindowCounter(this.limits.maxBugReports, this.limits.bugReportWindowMs, this.clock);
    this.adminPoll.bugPassAt = this.clock.now() - BUG_PASS_MS + 2 * 60_000;
    this.forgotByIp = new WindowCounter(this.limits.maxForgotPerIp, this.limits.mailWindowMs, this.clock);
    this.forgotByAddress = new WindowCounter(this.limits.maxForgotPerAddress, this.limits.mailWindowMs, this.clock);
    this.verifyMails = new WindowCounter(this.limits.maxVerifyMails, this.limits.mailWindowMs, this.clock);
    this.codeMailsByIp = new WindowCounter(this.limits.maxCodeMailsPerIp, this.limits.mailWindowMs, this.clock);
    this.mailsByAddressIp = new WindowCounter(this.limits.maxMailsPerAddressPerIp, this.limits.mailWindowMs, this.clock);
    // ADR-0002 harness seam: `listen: false` constructs a non-listening server
    // (no bound port) so the oracle harness can drive the engine in-process.
    // On the listening (production) path, reject cross-origin browser handshakes
    // (CSWSH defense-in-depth); a missing Origin is a non-browser client (allowed).
    const allowedOrigin = options?.allowedOrigin;
    if (options?.listen ?? true) {
      // Plain HTTP answers /healthz and, like `ws`'s own server, 426 for anything else; upgrades go to the WebSocket.
      const health = options?.health;
      this.http = createServer((req, res) => {
        if ((req.url ?? "").split("?")[0] === ONE_CLICK_PATH) return this.facts.oneClickUnsubscribe(req, res);
        if ((req.url ?? "").split("?")[0] === DEVICE_LOGIN_PATH) return this.auth.deviceLoginHttp(req, res);
        const clientData = options?.clientData;
        if (clientData && ClientGameData.handles(req.url ?? "")) {
          clientData.serve(req, res).catch((err: Error) => {
            log("warn", "client_data_serve_failed", { error: err.message });
            if (!res.headersSent) res.writeHead(500, { "Content-Type": "text/plain" });
            res.end();
          });
          return;
        }
        const bannerSha = req.method === "GET" || req.method === "HEAD" ? bannerRequestSha((req.url ?? "").split("?")[0]) : null;
        if (bannerSha) return this.serveBanner(bannerSha, req.method === "HEAD", res);
        if (health && req.method === "GET" && (req.url ?? "").split("?")[0] === "/healthz") {
          const r = health();
          res.writeHead(r.status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          res.end(JSON.stringify(r.body));
          return;
        }
        const body = health || (req.url ?? "").split("?")[0] !== "/healthz" ? "Upgrade Required" : "Not Found";
        res.writeHead(body === "Not Found" ? 404 : 426, { "Content-Type": "text/plain" });
        res.end(body);
      });
      if (options?.httpPath) listenUnix(this.http, options.httpPath);
      else this.http.listen(port, options?.host);
    }
    // account-stay-signed-in: a connected socket's token is renewed before it runs out (behind the edge, the edge's XFF is the
    // one address it trusted, so it counts as a trusted proxy for the device route's limits)
    this.httpTrustsXff = this.trustProxy || !!options?.link;
    if (options?.listen ?? true) {
      this.tokenRenewal = setInterval(() => this.tokens.renewTabTokens(), 60_000);
      this.tokenRenewal.unref();
    }
    // by default on the listening path only, like the keepalive (a test passes probeMs to probe its mock sockets)
    this.probeMs = options?.probeMs ?? ((options?.listen ?? true) ? 3_000 : 0);
    const keepaliveMs = options?.keepaliveMs ?? 30_000;
    // SYS-platform-beta/map-data-ready-gate: the WebSocket sign-in starts in `openToPlayers()` when the process gates the
    // opening (`deferOpen`); until then an upgrade is answered 503. The edge's link listens at once but gated
    // (SYS-platform-beta/edge-hold-build-progress): an edge hears `starting` (and the build's beats) and holds its players
    // until `openToPlayers()` sends its config.
    const gated = !!(this.http && options?.deferOpen);
    const openNet = (): void => {
      if (this.http && options?.link) {
        if (this.linkListener) this.linkListener.open(); // the gated listener, at the open
        else {
          // C4: the edge enforces the engine's own Origin, proxy trust and socket limits, sent at each link (no settings file there)
          const origin = allowedOrigin ?? null;
          this.linkListener = new LinkListener({
            ...options.link,
            gated,
            edgeConfig: () => ({ origin, trustProxy: this.trustProxy, limits: edgeLimitsOf(this.limits) }),
            onTransport: (t) => this.onConnection(t),
          });
          if (gated) return; // the beat interval starts at the open (this function again)
        }
        // SYS-platform-beta/ws-app-heartbeat: the beat frames are game-side; the edge sends the keepalive and lag pings
        if (keepaliveMs > 0) {
          this.lagPing = setInterval(() => this.sendBeats(), LAG_PING_MS);
          this.lagPing.unref();
        }
      } else if (this.http) {
        // the transport owns the Origin check, the frame-size cap, the frame-rate kick and the keepalive + lag pings (plan §3)
        this.wsListener = new WsListener({
          http: this.http,
          maxPayloadBytes: this.limits.maxPayloadBytes,
          allowedOrigin,
          trustProxy: this.trustProxy,
          keepaliveMs,
          frameBucket: () => this.frameBucket(),
          onTransport: (t) => this.onConnection(t),
        });
        // SYS-platform-beta/ws-app-heartbeat: the beat frames go out on the lag ping's interval
        if (keepaliveMs > 0) {
          this.lagPing = setInterval(() => this.sendBeats(), LAG_PING_MS);
          this.lagPing.unref();
        }
      }
    };
    if (gated) {
      this.pendingOpen = openNet;
      this.http!.on("upgrade", refuseUpgrade);
      if (options?.link) openNet(); // the link listens gated now
    } else openNet();

    this.creation = new CreationFlow({
      world: this.world,
      gameData: this.gameData,
      playerDb: this.playerDb,
      dispatcher: this.dispatcher,
      rng: this.rng,
      sliceClassGate: this.sliceClassGate,
      blankLastNameAllowed: this.blankLastNameAllowed,
      gameFull: (except) => this.gameFull(except),
      logOffGameFull: (session) => this.connections.logOffGameFull(session),
      playerSessions: this.playerSessions,
      broadcastToRoom: (player, text, excludeSelf) => this.broadcastToRoom(player, text, excludeSelf),
      sendToPlayer: (playerId, text) => this.sendToPlayer(playerId, text),
      updateSessionSpLabel: (session) => this.updateSessionSpLabel(session),
      now: () => this.clock.now(),
      execLook: (session) => this.execLook(session),
      emptyLine: (session) => this.roomText.runEmptyLine(session),
      afterEntry: (session) => {
        this.maint.sendMaintenanceStay(session);
        this.maint.sendPendingRestart(session);
        this.events.sendRunningEvents(session);
      },
    });

    this.botRoster = this.playerDb
      ? new BotRoster({
        // ADR-0031: bots draw from their own stream, never the game's, so making a bot never shifts a game roll. A test
        // that injects the game rng gets a fixed bot stream too; a real host uses the ambient one, as the game does.
        db: this.playerDb, gameData: this.gameData, rng: options?.botRng ?? (options?.rng ? mulberry32(0xb07) : defaultRng),
        now: () => this.clock.now(), creation: this.creation,
      })
      : null;

    this.lifecycle = new PlayerLifecycle({
      world: this.world,
      playerDb: this.playerDb,
      playerSessions: this.playerSessions,
      broadcastToRoom: (player, text, excludeSelf, acted) => this.broadcastToRoom(player, text, excludeSelf, 0, false, undefined, undefined, acted),
      sendCreationStart: (session) => this.sendCreationStart(session),
      executePlayerDeath: (session, mode) => this.executePlayerDeath(session, mode, mode === "suicide" ? "Suicide" : undefined),
      cleanupParty: (player) => leaveParty(this.partyIo(), player),
      dismissAngels: (player) => dismissUsersAngels(this.world, this.gameData, player),
      sessionEnded: (session, player) => this.connections.noteSessionEnded(session, player),
      releaseItems: (player) => releasePlayerItems(this.world, this.gameData, player),
    });

    this.combatEvents = new CombatEventRouter({
      gameData: this.gameData,
      rng: this.rng,
      playerSessions: this.playerSessions,
      broadcastToRoom: (player, text, excludeSelf, level, acted) => this.broadcastToRoom(player, text, excludeSelf, level, false, undefined, undefined, acted),
      sendToRoom: (room, text) => this.sendToRoom(room, text),
      executePlayerDeath: (session, cause, striker) => this.executePlayerDeath(session, "combat", cause, striker),
      disbandParty: (player) => dropParty(this.partyIo(), player),
      deletedSession: (id) => [...this.sessions.values()].find((s) => s.deletedCharacter?.id === id),
      promptRoom: (room, except) => this.promptRoom(room, except),
    });
  }

  /** @internal net/server modules */
  /**
   * Test/harness seam (ADR-0002): wire an in-process connection through the
   * real `onConnection` pipeline using a fake socket, so the oracle harness
   * drives the engine exactly as a WebSocket client would. Not used in production.
   */
  connectLocal(t: SessionTransport): Session {
    this.onConnection(t);
    const session = this.sessions.get(t);
    if (!session) throw new Error("connectLocal: session was not registered");
    return session;
  }

  /** SYS-platform-beta/rate-limits: a fresh frame-rate bucket for one connection (the transport applies it, plan §3 rule 3). */
  frameBucket(): TokenBucket {
    return new TokenBucket(this.limits.messagesPerSecond, this.limits.messageBurst, this.clock);
  }

  /** `onClosed` fires once the listening port is released (the nightly restart re-binds it). */
  /**
   * SYS-platform-beta/map-data-ready-gate: opens a server built with `deferOpen` to players (the edge's link listener, or
   * the WebSocket sign-in). Does nothing when it is open already or stopped.
   */
  openToPlayers(): void {
    const open = this.pendingOpen;
    if (!open) return;
    this.pendingOpen = null;
    this.http?.off("upgrade", refuseUpgrade);
    open();
  }

  /**
   * SYS-platform-beta/edge-hold-build-progress: the map-data build moved (ReadyGate progress) while the server waits to open;
   * a linked edge hears a `starting` beat (throttled) and keeps holding its players.
   */
  startingBeat(): void {
    if (this.pendingOpen) this.linkListener?.starting(this.clock.now());
  }

  /** False while a `deferOpen` server waits for `openToPlayers()`. */
  get openForPlayers(): boolean {
    return this.pendingOpen === null;
  }

  /**
   * A publish moved an online player (their room was deleted, or their save was reconciled to another room;
   * content/liveApply.ts, ADR-0034 rule 4). The move is silent (no leave/arrive lines, no game message: rule 7) and the
   * player is shown the room they now stand in, as a teleport would. A follow is dropped, as the nightly eviction does.
   */
  moveForContentChange(p: Player, to: RoomCoords): void {
    const session = this.getSession(p.id);
    stopFollowing(this.partyIo(), p, null);
    this.world.enterRoom(p, to, true, true);
    if (session?.player) displayRoom(this.commandContext(session, ""), p.room, undefined, false);
    p.dirty = true;
  }

  /** SYS-platform-beta/lag-meter: everyone's newest round trip, as a median and p95 (metrics.db gauges), or null. */
  lagSummary(): LagSummary | null {
    return this.lag.summary(performance.now());
  }

  playerCount(): number {
    return this.world.allPlayers().length;
  }

  /** Open sockets, signed in or not (SYS-platform-beta/metrics-collect). */
  sessionCount(): number {
    return this.sessions.size;
  }

  saveAllPlayers(): void {
    if (!this.playerDb) return;
    for (const player of this.world.allPlayers()) {
      this.playerDb.savePlayer(player);
    }
  }

  /** The live publisher this boot built (index.ts `boot`; ADR-0034); the editor's `content-publish` row runs through it.
   *  Null until boot sets it, and on a JSON-sourced world. SYS-platform-beta/editor-publish-backend. */
  publisher: LivePublisher | null = null;

  /** @internal net/server modules */
  /** Admin rows whose verb is still awaiting the network (GitHub); skipped by later polls. */
  adminInFlight = new Set<number>();

  /** @internal net/server modules */
  /** Called with each admin row's result as it is stored (console-instant-reads: the channel's `done` push). */
  readonly adminDoneListeners = new Set<(id: number, verb: string, result: string, lookup?: boolean) => void>();

  /** @internal net/server modules */
  /** One line to every in-game session (not those still at sign-in); returns how many got it. */
  /** The last operator broadcast's id (this boot); the web client dedupes notices across a tab's characters by it. */
  announcementId = 0;

  /** @internal net/server modules */
  /** Whether "Close the game" was on at the last `applyMaintenance` (null = not applied this boot). */
  maintenanceWasOn: boolean | null = null;

  /** @internal net/server modules */
  /**
   * SYS-platform-beta/maintenance-countdown: when a timed close is due (epoch ms); null = none, undefined = not read this boot.
   * The time is kept in `server_settings`, so a restart during the countdown still closes on time (`tickClose` reads it).
   */
  closeAtMs: number | null | undefined = undefined;
  /** @internal net/server modules */
  /** The last warning threshold sent (seconds left), so each of 10/5/1 minutes goes out once. */
  closeWarnedAt = Infinity;

  /** @internal net/server modules */
  /** SYS-platform-beta/live-events (ADR-0025): the operator's timed events, kept in the player DB. */
  liveEvents: LiveEvent[] = [];
  /** @internal net/server modules */
  eventAnnouncer = new EventAnnouncer();
  /** @internal net/server modules */
  /** One loop second: due notices go out, and a change in the running set reaches every session's rates at once. */
  /** The web page's map files (`options.clientData`); null in tests and the harness. */
  readonly clientData: ClientGameData | null;

  /** @internal net/server modules */
  getSession(playerId: number): Session | undefined {
    return this.playerSessions.get(playerId);
  }

  // Combat/aggro/pursuit event routing lives in combat/combatEvents.ts (P5.2).
  // These public wrappers keep index.ts callback wiring unchanged.
  handleCombatEvent(event: CombatEvent): void { this.combatEvents.handleCombatEvent(event); }


  /** @internal net/server modules */
  updateSessionSpLabel(session: Session): void {
    if (!session.player) return;
    const cls = this.gameData.classes.get(session.player.classId);
    session.spLabel = cls?.castingType === CastingType.Kai ? "KAI" : "MA";
    const race = this.gameData.races.get(session.player.raceId);
    session.expSum = race && cls ? race.expModifier + cls.expModifier : undefined; // the custom statline's %X
  }

  /** @internal net/server modules */
  /** Run `fn`; an exception is logged with its stack and the session is told, instead of killing the socket or process. */
  guarded(session: Session, event: string, fn: () => void): void {
    try {
      fn();
    } catch (err) {
      logError("handler_failed", err, { context: event, ip: session.ip, account: session.accountName, player: session.player?.name });
      session.sendError("Something went wrong. The server logged it. Try again in a moment.");
    }
  }

  /** @internal net/server modules */
  /** Check a suicide-password word; a hash stored before `suicideWord` (the whole line, as typed) still matches. */
  verifySuicidePassword(word: string, line: string, stored: string, done: (ok: boolean) => void): void {
    this.passwords.verify(word, stored, (ok) => {
      if (ok || line === word) done(ok);
      else this.passwords.verify(line, stored, (legacy) => done(legacy));
    });
  }

  /** @internal net/server modules */
  /** Lines typed while a password check was running, in order; a line may start another hold. */
  releaseInput(session: Session): void {
    const held = session.inputHold ?? [];
    session.inputHold = null;
    for (const line of held) {
      if (!this.sessions.has(session.transport)) return;
      // A replayed line may itself start a hold (TS can't see that through the call).
      const hold = session.inputHold as string[] | null;
      if (hold) hold.push(line);
      else this.guarded(session, "message:command", () => this.msgs.runTypedLine(session, line));
    }
  }

  /** @internal net/server modules */
  /**
   * Duplicate login is refused at the host (MBBSEmu `MenuRoutines.cs:202-208`, the oracle's host layer): any live
   * channel already holding this user, in the world or mid-creation, blocks the new one, and the online session is
   * untouched. Owner ruling 2026-10-11: reproduce vanilla, no take-over.
   */
  /**
   * `maxingame <= count` of the players in the game. The DLL's refusal goes on to
   * which has no licence to point at here (D-015).
   */
  gameFull(except?: Session): boolean {
    // `user_is_in_game` counts only channels past the menus in the DLL's own state: a player in the train
    // editor (an FSD state) is not one, nor is `except` (the trainer the editor's exit is deciding for).
    let inRealm = 0;
    for (const s of this.playerSessions.values()) if (s !== except && !s.statEditorOpen) inRealm++;
    return inRealm >= (this.maxPlayers ?? sysopOptions.MAXUSERS);
  }

  /** @internal net/server modules */
  /** The sign-in to re-run after a probe; the latest `auth` / `resume` of each session. */
  readonly duplicateRetry = new WeakMap<Session, () => void>();

  // --- SYS-platform-beta/email-code-signup (owner s408; mmud/docs/ideas/platform-audit.md "Protocol (s409, as built)") ---

  /** @internal net/server modules */
  /** Spent resume tokens still in their retry window (`RESUME_RETRY_GRACE_MS`), oldest first: hash -> its row and successor. */
  readonly spentTokens = new Map<string, { row: SessionTokenRow; successor: string; at: number; issuedTo: Session; net: string }>();

  /** @internal net/server modules */
  // Leaving-the-Realm lifecycle lives in net/lifecycle.ts (P5.2). These thin
  // wrappers keep the dispatch/actionDelay call sites unchanged.
  handleQuit(session: Session): void { this.lifecycle.handleQuit(session); }

  private completeQuit(session: Session): void { this.lifecycle.completeQuit(session); }


  private handleSuicideCommand(session: Session): void { this.lifecycle.handleSuicideCommand(session); }

  /** @internal net/server modules */
  executeSuicide(session: Session): void { this.lifecycle.executeSuicide(session); }

  /** @internal net/server modules */
  // Character creation + stat-training live in net/creation.ts (P5.2). These thin
  // wrappers keep onMessage/dispatch call sites unchanged.
  sendCreationStart(session: Session): void {
    this.creation.sendCreationStart(session);
  }

  /** @internal net/server modules */
  handleCreationSubmit(session: Session, msg: CreationSubmitMessage): void {
    this.creation.handleCreationSubmit(session, msg);
  }

  /** @internal net/server modules */
  sendStatEditor(session: Session): void {
    this.creation.sendStatEditor(session);
  }

  /** @internal net/server modules */
  handleStatEditorSubmit(session: Session, msg: StatEditorSubmission): void {
    this.creation.handleStatEditorSubmit(session, msg);
  }

  // --- SYS-platform-beta/offline-handover (ADR-0027 decision 3): the opt-in, the handover, the spend ---

  /** @internal net/server modules */
  offlineRunner: OfflineRunner | null = null;
  readonly pushFetch: FetchLike | undefined;
  /** @internal net/server modules */
  /** The site's origin (the WS origin check's), also the player pushes' VAPID subject. */
  readonly allowedOrigin: string | undefined;
  /** @internal net/server modules */
  /** Held sessions whose runner is being opened: the grace no longer counts them down. */
  readonly handingOver = new WeakSet<Session>();
  /** @internal net/server modules */
  /** A `go` waiting for the runner's worker to be ready (the character still plays in its tab meanwhile). */
  readonly goPending = new WeakSet<Session>();

  /** @internal net/server modules */
  /** Bot sessions whose run is starting (`startBotRun`): a stop status then is not the new run's (bots-replan-live-check). */
  readonly botsStarting = new Set<Session>();
  /** @internal net/server modules */
  /** The newest `startBotRun` of each bot session: an older one whose start was replaced by it stops (SYS-platform-beta/offline-replan-test-load-flake). */
  readonly botStartGen = new WeakMap<Session, number>();
  /** @internal net/server modules */
  /** Bot accounts whose session is opening (`startBotSession`), so a second call doesn't open another. */
  readonly botsEntering = new Set<number>();

  /** Pushes still on their way (tests wait on them). */
  readonly pushesOut = new Set<Promise<unknown>>();

  /** @internal net/server modules */
  /**
   * A dispatched command: the 10 s metrics family, and the hourly load telemetry (SYS-platform-beta/load-telemetry-counters)
   * for a person's session only (no bot, no offline run). The handler's name, never the typed text.
   */
  countCommand(session: Session, handlerName: string | null, speech = false): void {
    metrics.command(handlerName, speech);
    if (!session.bot && !session.offline) loadTelemetry.command(handlerName, speech);
  }

  /**
   * SYS-platform-beta/load-telemetry-counters: the characters people play right now, for the minute sample (no bot, no offline
   * run, no one held by the reconnect grace). Class, level, whether it is fighting and its room (counted by room only where two
   * or more people share it, SYS-platform-beta/beta-telemetry-deaths-crowding); nothing that names it.
   */
  telemetrySample(): TelemetrySample[] {
    const out: TelemetrySample[] = [];
    for (const s of this.sessions.values()) {
      const p = s.player;
      if (!p || s.bot || p.bot || s.offline || s.heldTicks !== null) continue;
      out.push({ className: this.gameData.classes.get(p.classId)?.name ?? "unknown", level: p.level, inCombat: p.combatTarget !== null, room: roomKey(p.room) });
    }
    return out;
  }

  /** @internal net/server modules */
  // Death pipeline lives in world/playerDeath.ts (P5.2). This thin wrapper supplies
  // the server collaborators; every call site stays `this.executePlayerDeath(...)`.
  /** Party lines to any in-game player: a line, then the prompt when asked (`_PRF_PROMPT`). */
  partyIo(): PartyIo {
    return {
      world: this.world,
      tell: (id, text, prompt) => {
        const s = this.playerSessions.get(id);
        if (!s) return;
        s.sendText(text);
        if (prompt) s.sendPrompt();
      },
    };
  }

  /** @internal net/server modules */
  /** `cause`: what the terminal named as the killer, or a plain cause (SYS-platform-beta/death-history); absent = "Unknown". */
  /** `striker`: the monster record that struck the last blow, when a monster did (play counts only). */
  executePlayerDeath(session: Session, mode: "combat" | "suicide" = "combat", cause?: string, striker?: number): void {
    if (mode === "combat") {
      metrics.count("deaths"); // SYS-platform-beta/metrics-collect
      // SYS-platform-beta/editor-telemetry-map: where a person's character died, and the monster record (never the cause text).
      if (session.player && !session.bot && !session.player.bot) playCounts.death(session.player.room, striker);
      // SYS-platform-beta/beta-telemetry-deaths-crowding: a person's death, by level (no bot, no offline run, as the sample).
      const p = session.player;
      if (p && !session.bot && !p.bot && !session.offline) loadTelemetry.died(p.level);
      // ...and a death with automation on: an away run (the offline autopilot) or a tab run the client said began and has not stopped.
      if (p && !session.bot && !p.bot && (session.tabRunActive || session.offline)) loadTelemetry.diedAutomated(p.level);
    }
    // `_CHECK_KILL_USER` / `_COMMIT_SUICIDE` call `_STOP_FOLLOWING(me, 0xffff)`: the party disbands.
    if (session.player) leaveParty(this.partyIo(), session.player);
    const dying = session.player;
    const shown = cause ?? dying?.pendingDeathCause;
    if (dying) dying.pendingDeathCause = undefined;
    // The client's room is unknown until the player looks (client-death-save-room). Before the death's own prompt: a room shown and not
    // sent yet (a death in the command that walked in) went out with it, after the respawn line had cleared it (client-stale-room-after-death).
    session.forgetRoom();
    performPlayerDeath(session, mode, {
      cause: shown,
      world: this.world,
      gameData: this.gameData,
      playerDb: this.playerDb,
      playerSessions: this.playerSessions,
      sendCharacterLost: (s) => s.send({ type: "characterLost" }),
      runTextBlockScript: (s, block) => void runTextBlockScript(this.commandContext(s, ""), block),
      tellRoom: (p, text) => this.broadcastToRoom(p, text, true),
      clock: this.clock,
    });
    if (dying && session.player === null) this.connections.noteSessionEnded(session, dying); // the deleting death: the character is gone
    // A death ends an offline run: the character, back at its recall room, quits (ADR-0027 amended s353: no gear run).
    if (session.offline) this.offline.endOffline(session, mode === "suicide" ? "The character died." : "The character was killed.");
  }

  // --- Entry points whose code lives in net/server/*.ts; callers outside keep `server.x()` ---

  // net/server/shutdown.ts
  drainLink(then: () => void): void { this.shutdown.drainLink(then); }
  stop(onClosed?: () => void): void { this.shutdown.stop(onClosed); }
  sendCleanupWarning(minutesLeft: number): void { this.shutdown.sendCleanupWarning(minutesLeft); }
  runNightlyCleanup(): ReturnType<typeof runNightlyPlayerPass> | null { return this.shutdown.runNightlyCleanup(); }
  runNightlyCleanupLive(quiet = false): ReturnType<typeof runNightlyPlayerPass> | null { return this.shutdown.runNightlyCleanupLive(quiet); }

  // net/server/tickSubsystems.ts
  createInactivitySubsystem(intervalSeconds = 900): Subsystem { return this.ticks.createInactivitySubsystem(intervalSeconds); }
  sweepInactivity(): void { this.ticks.sweepInactivity(); }
  createSaveSubsystem(): Subsystem { return this.ticks.createSaveSubsystem(); }
  createActionDelaySubsystem(): Subsystem { return this.ticks.createActionDelaySubsystem(); }
  createRegenSubsystem(deathThreshold?: number): Subsystem { return this.ticks.createRegenSubsystem(deathThreshold); }
  createEnergyRegenSubsystem(): Subsystem { return this.ticks.createEnergyRegenSubsystem(); }
  createMediumTickSubsystem(spellRounds?: (player: Player) => void): Subsystem { return this.ticks.createMediumTickSubsystem(spellRounds); }
  createBotRosterSubsystem(intervalSeconds = 60): Subsystem { return this.ticks.createBotRosterSubsystem(intervalSeconds); }

  // net/server/adminPoll.ts
  createAdminSubsystem(intervalSeconds = 1): Subsystem { return this.adminPoll.createAdminSubsystem(intervalSeconds); }
  get outbox(): MailOutbox | null { return this.adminPoll.outbox; }
  pollAdminCommands(): void { this.adminPoll.pollAdminCommands(); }
  adminLookup(verb: string, arg: string): string | null | Promise<string | null> { return this.admin.adminLookup(verb, arg); }
  bugForwardPass(): Promise<string> { return this.adminPoll.bugForwardPass(); }

  // net/server/connections.ts
  sessionsOfAccount(accountId: number): Session[] { return this.connections.sessionsOfAccount(accountId); }
  hangUpRevoked(accountId: number, reason: keyof typeof REVOKE_TEXT, except: Session, revoked: (s: Session) => boolean = () => true): void { this.connections.hangUpRevoked(accountId, reason, except, revoked); }
  hangUpSession(s: Session, text: string, side: string, expired = false): void { this.connections.hangUpSession(s, text, side, expired); }
  onConnection(t: SessionTransport): void { this.connections.onConnection(t); }
  logOffToList(s: Session, line: string, side: QuietLogoff): void { this.connections.logOffToList(s, line, side); }
  sendBeats(): void { this.connections.sendBeats(); }
  noteDropStats(session: Session): void { this.connections.noteDropStats(session); }
  onDisconnect(session: Session): void { this.connections.onDisconnect(session); }

  // net/server/roomText.ts
  broadcastLine(text: string, kind?: "event"): number { return this.roomText.broadcastLine(text, kind); }
  postDiscordGossip(who: string, text: string, from?: string): DiscordPostResult { return this.roomText.postDiscordGossip(who, text, from); }
  sendToRoom(coords: { map: number; x: number; y: number; z: number }, text: string): void { this.roomText.sendToRoom(coords, text); }
  promptRoom(coords: { map: number; x: number; y: number; z: number }, except?: Player): void { this.roomText.promptRoom(coords, except); }
  commandContext(session: Session, args: string, residue?: CommandResidue): CommandContext { return this.roomText.commandContext(session, args, residue); }
  execLook(session: Session): void { this.roomText.execLook(session); }
  heardActing(pid: number, acted: readonly number[]): void { this.roomText.heardActing(pid, acted); }
  broadcastToRoom(player: Player, text: string, excludeSelf?: boolean, level = 0, sightOnly = false, alsoExclude?: number, chat?: ChatTag, acted?: readonly number[]): void { this.roomText.broadcastToRoom(player, text, excludeSelf, level, sightOnly, alsoExclude, chat, acted); }
  sendToPlayer(playerId: number, text: string, chat?: ChatTag, attack?: boolean): void { this.roomText.sendToPlayer(playerId, text, chat, attack); }

  // net/server/accountHelpers.ts
  banTextFor(db: PlayerDatabase, session: Session, accountId: number | null): string | undefined { return this.accounts.banTextFor(db, session, accountId); }
  banAppeal(db: PlayerDatabase): string { return this.accounts.banAppeal(db); }
  expiredText(db: PlayerDatabase, tokenHash: string): string { return this.accounts.expiredText(db, tokenHash); }
  deleteSavedCharacter(row: PlayerRow, accountId: number, accountName: string): void { this.accounts.deleteSavedCharacter(row, accountId, accountName); }
  issueRecoveryCode(session: Session, accountId: number, then?: () => void): void { this.accounts.issueRecoveryCode(session, accountId, then); }
  notifyRequestAnswered(db: PlayerDatabase, accountId: number, id: number, outcome: RequestAnsweredMessage["outcome"], kind?: "bug"): number { return this.accounts.notifyRequestAnswered(db, accountId, id, outcome, kind); }
  sendUnseenAnswers(db: PlayerDatabase, session: Session, accountId: number): void { this.accounts.sendUnseenAnswers(db, session, accountId); }
  answersSeen(db: PlayerDatabase, accountId: number, sent: readonly string[] | null): void { this.accounts.answersSeen(db, accountId, sent); }
  tellBugReporter(db: PlayerDatabase, row: BugReportRow, reply: string): Promise<string[]> { return this.accounts.tellBugReporter(db, row, reply); }
  emailPackOn(): boolean { return this.accounts.emailPackOn(); }
  addressTaken(email: string, accountId: number | null): boolean { return this.accounts.addressTaken(email, accountId); }
  emailModeNow(): EmailMode { return this.accounts.emailModeNow(); }
  needsEmailCode(accountId: number): boolean { return this.accounts.needsEmailCode(accountId); }
  gameName(): string { return this.accounts.gameName(); }
  sendEmailStatus(session: Session, accountId: number): void { this.accounts.sendEmailStatus(session, accountId); }
  mailAccount(account: AccountRow | undefined, make: (to: string, name: string, game: string) => MailMessage, kind: OutboxKind): void { this.accounts.mailAccount(account, make, kind); }
  pendingChange(accountId: number): { address: string; expiresAt: number } | null { return this.accounts.pendingChange(accountId); }
  eraseAccount(db: PlayerDatabase, accountId: number, idle = false): boolean { return this.accounts.eraseAccount(db, accountId, idle); }
  createAccountErasureSubsystem(intervalSeconds = 300): Subsystem { return this.accounts.createAccountErasureSubsystem(intervalSeconds); }

  // net/server/occupants.ts
  syncOccupants(after?: { actor: Session; line: string }): void { this.occupantsSync.syncOccupants(after); }
  createOccupantsSubsystem(): Subsystem { return this.occupantsSync.createOccupantsSubsystem(); }

  // net/server/authLimits.ts
  authBlocked(session: Session, accountName: string, accountWide = true): boolean { return this.authLimits.authBlocked(session, accountName, accountWide); }
  accountLocked(session: Session, accountName: string): boolean { return this.authLimits.accountLocked(session, accountName); }
  beginAuthWork(session: Session): boolean { return this.authLimits.beginAuthWork(session); }
  endAuthWork(session: Session): void { this.authLimits.endAuthWork(session); }
  pairKey(session: Session, accountName: string): string { return this.authLimits.pairKey(session, accountName); }
  recordTokenFailure(session: Session, reason: string): void { this.authLimits.recordTokenFailure(session, reason); }
  tokenBlocked(session: Session): boolean { return this.authLimits.tokenBlocked(session); }
  lockedOut(session: Session, which: { name?: string; token?: boolean; accountWide?: boolean }): string { return this.authLimits.lockedOut(session, which); }
  recordAuthFailure(session: Session, accountName: string | null, reason: string): void { this.authLimits.recordAuthFailure(session, accountName, reason); }

  // net/server/serverFacts.ts
  serveBanner(sha: string, head: boolean, res: ServerResponse): void { this.facts.serveBanner(sha, head, res); }
  serverFacts(): ServerFactsMessage { return this.facts.serverFacts(); }
  privacyInfo(): PrivacyInfo { return this.facts.privacyInfo(); }
  noticeVersion(): number { return this.facts.noticeVersion(); }
  privacyRequired(accountId: number): number | undefined { return this.facts.privacyRequired(accountId); }
  turnstileLive(): { cfg: TurnstileConfig; when: TurnstileWhen } | null { return this.facts.turnstileLive(); }
}


/**
 * SYS-platform-beta/map-data-ready-gate: a WebSocket upgrade before the server opens to players. 503 with Retry-After: the
 * page's connection retries as it does for any failed connect (the edge, in front, never sends one: it holds its clients).
 */
function refuseUpgrade(_req: IncomingMessage, socket: import("node:stream").Duplex): void {
  socket.end("HTTP/1.1 503 Service Unavailable\r\nRetry-After: 5\r\nContent-Type: text/plain\r\nConnection: close\r\nContent-Length: 29\r\n\r\nThe game is starting. Retry.\n");
}
