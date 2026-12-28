/** GameServer's platform options. Moved verbatim from net/server.ts (SYS-platform-beta/engine-server-ts-split). */
import type { RateLimitConfig } from "@lazarus/protocol/rateLimit";
import type { BackupSchedule } from "../../platform/backups.js";
import type { BugForwarder } from "../../platform/bugReports.js";
import type { ClientGameData } from "../../platform/clientGameData.js";
import type { HealthReport } from "../../platform/health.js";
import type { Mailer } from "../../platform/mailer.js";
import type { PasswordHasher } from "../../platform/passwords.js";
import type { TurnstileConfig } from "../../platform/turnstile.js";
import type { FetchLike } from "../../platform/webPush.js";
import type { Clock } from "../../util/rng.js";
import type { WebhookFetch } from "./shared.js";

/** Platform options (SYS-platform-beta); every default is the secure production choice. */
export interface PlatformOptions {
  /** @internal net/server modules */
  /** SYS-platform-beta/offline-push: the player pushes' HTTP client (tests inject one); default the global fetch. */
  pushFetch?: FetchLike;
  /** Defaults to async scrypt at the OWASP cost. The harness passes a synchronous, cheap one. */
  passwords?: PasswordHasher;
  /** The shortest new password (audit gap 4). Defaults to PASSWORD_MIN; test harnesses with short fixture passwords pass 1. */
  passwordMin?: number;
  /**
   * Closed-beta invite codes required to create an account (SYS-platform-beta/invite-gate). Sets the INVITEGATE sysop option
   * (SYS-platform-beta/invite-gate-live), which the console changes live; absent = leave it as it is (default on).
   */
  inviteGate?: boolean;
  rateLimits?: Partial<RateLimitConfig>;
  /** Ticks per real second on a test engine (`TEST_GAME_SPEED`, platform/testSpeed.ts); 1 (the default) on every real host. */
  gameSpeed?: number;
  /** Wall clock for token expiry and the rate-limit windows. */
  clock?: Clock;
  /** Bind address. Production binds loopback only: the TLS proxy is the sole way in (SYS-platform-beta/tls-config). */
  host?: string;
  /**
   * C4 (edge-deploy): listen on this Unix socket instead of `port`/`host` (mode 0660, a stale file cleared first). Only behind
   * the edge, which proxies the game HTTP to it.
   */
  httpPath?: string;
  /** Take the client IP from the last X-Forwarded-For entry (only behind our own proxy). */
  trustProxy?: boolean;
  /**
   * WebSocket ping interval (ms) on the listening path; a socket that missed the previous ping is terminated (the
   * hang-up path). Keeps idle players connected through proxies that drop quiet sockets (Cloudflare: ~100 s).
   * SYS-platform-beta/deploy-runbook. Default 30000; 0 = off.
   */
  keepaliveMs?: number;
  /**
   * SYS-platform-beta/ws-probe-duplicate (owner s286): how long a login refused as a duplicate waits for the live session's
   * pong before that socket is dropped (the reconnect grace then holds its character for the new login). Host plumbing,
   * no game effect. Default 3000 on the listening path (0 without one); 0 = no probe (the refusal is immediate).
   */
  probeMs?: number;
  /** Build id stamped into bug reports. */
  build?: string;
  /** The game loop's tick, stamped into bug reports. */
  tick?: () => number;
  /** Where stored bug reports are also sent (GitHub Issues); null = store only. */
  bugForwarder?: BugForwarder | null;
  /** SYS-platform-beta/privacy-story: the automatic backups, for the privacy notice (null = none). */
  backups?: { dir: string; schedule: () => BackupSchedule } | null; // s334: the schedule is read live (backup-schedule-console)
  /** SYS-platform-beta/email-pack: outgoing mail; absent = the pack cannot run. Fire-and-forget sends, never on the tick. */
  mailer?: Mailer | null;
  /** SYS-platform-beta/turnstile-option: the Cloudflare keys (from the environment); absent = the option cannot be switched on. */
  turnstile?: TurnstileConfig | null;
  /**
   * SYS-platform-beta/edge-gateway-process (plan §4): players come in over the edge link (a Unix socket `path`, or a TCP
   * `port` on `host`, default 127.0.0.1) instead of a WebSocket on the HTTP port. The edge then owns the sockets, Origin,
   * frame limits, keepalive and lag pings; the engine's HTTP keeps the plain game HTTP the edge proxies to it.
   */
  link?: {
    path?: string; port?: number; host?: string;
    /** edge-link-auth (C4): the secret the edge's hello must carry (unset: a random one, `linkListener.secret`). */
    secret?: string;
    /** Tests: the drain wait (LINK_DRAIN_MS). */ drainMs?: number;
  } | null;
  /** POSTs the player-request notice to the sysop's webhook (SYS-platform-beta/player-requests); absent = global fetch. */
  webhookFetch?: WebhookFetch | null;
  /** `GET /healthz` on the listening port (SYS-platform-beta/observability); absent = 404. */
  health?: () => HealthReport;
  /** `GET /data/{rooms-layout,nav}.json`, the web page's map + travel files (SYS-platform-beta/client-runtime-data); absent = 426. */
  clientData?: ClientGameData | null;
  /**
   * SYS-platform-beta/map-data-ready-gate: HTTP answers at once (health, the data files), but players can't come in (no edge
   * link listener, WebSocket upgrades 503) until `openToPlayers()`. Absent: open at once (tests, the harness).
   */
  deferOpen?: boolean;
  /**
   * The game-full cap (D-015, the sysop `maxusers` the DLL keeps in `maxingame`): a character that would make this many
   * players in the realm is refused. Absent = the console's MAXUSERS option (data/sysopOptions.ts), read at each login so
   * a change applies at once; tests pass a fixed cap.
   */
  maxPlayers?: number;
}
