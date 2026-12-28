import { setAvatarsFolder } from "./platform/avatarsFolder.js";
import { serverZone, setServerZone } from "./platform/serverZone.js";
import { consoleZone } from "./platform/consoleZone.js";
import { applySavedSysopOptions, deathHpInForce, firstBootOptions, optionKey, parseSysopOption, setSysopOption, sysopOptions } from "./data/sysopOptions.js";
import type { AddressInfo } from "node:net";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { renameSync, rmSync, writeFileSync } from "node:fs";
import { builtMapText, ClientGameData, patchChangesNavData } from "./platform/clientGameData.js";
import { MAP_DATA_CACHE_FILE } from "./platform/mapDataCache.js";
import { mapBuildHeap } from "./platform/mapBuildHeap.js";
import { STORE_LOCK_WAIT_S, storeHeldText, takeStoreLock } from "./platform/storeLock.js";
import { ReadyGate, type ReadyGateView } from "./platform/readyGate.js";
import { dataDir as GAME_DATA_DIR, loadGearOverrides } from "./data/loader.js";
import { backupStamp, contentDbPath, installContentDbRefusal, loadServerContent, savedUseFor } from "./content/serverLoad.js";
import { bootOriginals, missingFileLines, OriginalsRefused, type BootOriginals } from "./originals/bootOriginals.js";
import { setOriginals } from "./originals/text.js";
import { worldClientSet } from "./originals/worldClientSet.js";
import { setFactTables } from "./originals/factTables.js";
import { ImportRefused } from "./content/importWorld.js";
import { LivePublisher } from "./content/livePublish.js";
import { liveUseFrom, serverLiveUseAsk } from "./world/liveUse.js";
import { runBootPublishes } from "./content/scheduleBoot.js";
import { OfflineRunner } from "./offline/offlineRunner.js";
import { setGearOverrides } from "./player/avatarGear.js";
import { PlayerDatabase } from "./data/database.js";
import { saveWriterKind } from "./data/saveWriter.js";
import { createItemCountsSubsystem, flushItemCounts } from "./world/itemLimits.js";
import { WorldState } from "./world/state.js";
import { restoreWorldFromStore } from "./world/bootRestore.js";
import { createDefaultDispatcher } from "./commands/index.js";
import { GameLoop } from "./loop.js";
import { registerGameSubsystems, setUpGameWorld } from "./gameStack.js";
import { defaultClock, defaultRng } from "./util/rng.js";
import { setSpawnSpeed } from "./util/spawnClock.js";
import { cleanupCountedFrom, createNightlyCleanupSubsystem } from "./world/nightlyCleanup.js";
import { GameServer } from "./net/server.js";
import { createToptenHandler } from "./commands/topten.js";
import { createBankCommands } from "./commands/bank.js";
import { nightlyWorldReset } from "./world/nightlyWorldReset.js";
import { githubForwarder } from "./platform/bugReports.js";
import { mailerFromEnv } from "./platform/mailer.js";
import { turnstileFromEnv } from "./platform/turnstile.js";
import { createDailyRestartSubsystem, TickWatch } from "./platform/dailyRestart.js";
import { enableFileLog, log, logError } from "@lazarus/protocol/log";
import type { LogEvent } from "@lazarus/protocol/logEvents";
import { DEFAULT_RATE_LIMITS, type RateLimitConfig } from "@lazarus/protocol/rateLimit";
import { testGameSpeed, testScaledMs } from "./platform/testSpeed.js";
import { afterBackup, backupNow, backupSchedule, DEFAULT_BACKUP_SCHEDULE, localEncryptOn, migrateBackupRecipient, recordBackupResult, type BackupSchedule } from "./platform/backups.js";
import { DEFAULT_HEALTH_STALE_MS, healthReport } from "./platform/health.js";
import { isVanillaOperatorOptions, VANILLA_OPERATOR_OPTIONS, withSavedRates } from "./world/operatorOptions.js";
import { envSeedWrites } from "./platform/envSeed.js";
import { metrics, subsystemSeries } from "@lazarus/protocol/metrics";
import { DOWNSAMPLE_MS, startMetricsCollection } from "./platform/metricsCollector.js";
import { setProfileDir } from "./platform/cpuProfile.js";
import { listenPort } from "./platform/listenPort.js";
import { startLoadTelemetry } from "./platform/loadTelemetry.js";
import { playCountsOn, playCountsPathFor, startPlayCounts } from "./platform/playCounts.js";
import { resetWorldRequest, runPendingReset } from "./admin/resetWorld.js";
import { finishSwitch, folderHeld, FOLDER_NOTE } from "./admin/switchJournal.js";
import { ConsoleChannel } from "./admin/consoleChannel.js";

// Deployment config, all from env (SYS-platform-beta/tls-config, prod-build). Defaults suit local dev; production
// (NODE_ENV=production) must name its browser origin, and the engine binds loopback so only the TLS proxy reaches it.
const PRODUCTION = process.env.NODE_ENV === "production";
const PORT = listenPort(process.env.PORT);
const HOST = process.env.HOST ?? "127.0.0.1";
// Allowed browser Origin for the WS handshake (CSWSH defense); non-browser clients (no Origin) are unaffected.
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN ?? (PRODUCTION ? undefined : "http://localhost:3500");
if (!CLIENT_ORIGIN) {
  console.error("CLIENT_ORIGIN must be set in production (e.g. https://mud.example.com); the installer or the console (Server › Settings › Domain & Tunnel) sets it.");
  process.exit(1);
}
const TRUST_PROXY = process.env.TRUST_PROXY === "1";
// Edge-and-load C2 (plan §4): LINK_PATH (a Unix socket) or LINK_PORT (+ LINK_HOST, loopback only) puts the engine behind
// packages/edge: client sockets arrive over that link and the game HTTP stays on HOST for the edge's proxy, so HOST must
// stay loopback. Unset = the engine takes WebSockets itself, as before.
// C4 (edge-link-auth): the edge's hello must carry the link secret. LINK_SECRET (compose: the installer makes it, in
// deploy/.env), or LINK_SECRET_FILE: a dev stack, where this engine makes a new one at each start and writes it there (owner
// only) for the edge to read. Never logged, shown or typed.
const LINK_ADDR = process.env.LINK_PATH
  ? { path: process.env.LINK_PATH }
  : Number(process.env.LINK_PORT) > 0
    ? { port: Number(process.env.LINK_PORT), host: process.env.LINK_HOST ?? "127.0.0.1" }
    : null;
// C4 (edge-deploy): HTTP_PATH puts the game HTTP on a Unix socket (compose: beside the link, in the volume both containers
// share), so the engine opens no TCP port at all and needs no network of the edge's. Only behind the edge.
const HTTP_PATH = process.env.HTTP_PATH || undefined;
if (HTTP_PATH && !LINK_ADDR) {
  console.error("HTTP_PATH needs LINK_PATH or LINK_PORT: only the edge talks to a game HTTP on a Unix socket.");
  process.exit(1);
}
if (LINK_ADDR && !HTTP_PATH && !["127.0.0.1", "::1", "localhost"].includes(HOST)) {
  console.error(`HOST must be loopback when LINK_PATH or LINK_PORT is set (the edge owns the public port); got ${HOST}.`);
  process.exit(1);
}
function linkSecret(): string {
  const given = process.env.LINK_SECRET;
  if (given) {
    if (given.length < 16) {
      console.error("LINK_SECRET must be at least 16 characters (the installer makes one).");
      process.exit(1);
    }
    return given;
  }
  const file = process.env.LINK_SECRET_FILE;
  if (!file) {
    console.error("Set LINK_SECRET, or LINK_SECRET_FILE for a dev stack: the secret the edge must send on the link.");
    process.exit(1);
  }
  const made = randomBytes(32).toString("base64url");
  const tmp = `${file}.${process.pid}.tmp`;
  // C4.1 nit 6: 'wx' never writes through a file or link already at the temp path (a stale one from a killed process goes first)
  rmSync(tmp, { force: true });
  writeFileSync(tmp, made, { mode: 0o600, flag: "wx" });
  renameSync(tmp, file);
  return made;
}
const BUILD_ID = process.env.BUILD_ID ?? "dev";
const DB_PATH = process.env.DB_PATH
  ? resolve(process.env.DB_PATH)
  : resolve(dirname(fileURLToPath(import.meta.url)), "../data/players.db");
// SYS-platform-beta/install-content-db-path-unsupported: an install keeps content.db beside players.db (update/restore).
const contentDbRefusal = installContentDbRefusal(process.env, DB_PATH);
if (contentDbRefusal) {
  console.error(contentDbRefusal);
  process.exit(1);
}
// Host overrides for the soak rig (SYS-platform-beta/soak-test, harness/soak/soak.ts); all off by default.
// RATE_LIMITS: a partial RateLimitConfig as JSON (many bots share one address). CLEANUP_TIME: the nightly cleanup time,
// HH:MM, for this run only (the console's CLEANUP option holds the kept one, default 03:00). METRICS_INTERVAL_MS: log a `metrics` line (memory, ticks, floor items) this often.
const RATE_LIMITS = process.env.RATE_LIMITS ? (JSON.parse(process.env.RATE_LIMITS) as Partial<RateLimitConfig>) : undefined;
const CLEANUP_TIME = process.env.CLEANUP_TIME;
const METRICS_INTERVAL_MS = Number(process.env.METRICS_INTERVAL_MS) || 0;
// SYS-platform-beta/observability: /healthz turns 503 once the loop has not stepped for this long.
const HEALTH_STALE_MS = Number(process.env.HEALTH_STALE_MS) || DEFAULT_HEALTH_STALE_MS;
// SYS-platform-beta/test-rig-speed: TEST_GAME_SPEED=N ticks N times a second on a test engine; a production host refuses it.
let GAME_SPEED = 1;
try {
  GAME_SPEED = testGameSpeed(process.env);
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}
setSpawnSpeed(GAME_SPEED, Date.now());
if (GAME_SPEED !== 1) console.warn(`TEST ENGINE: the game runs at ${GAME_SPEED}x speed (TEST_GAME_SPEED). Never use this on a real host.`);
// The message bucket scales with it: a client keeping pace sends N times as many commands a second (an explicit RATE_LIMITS wins).
const EFFECTIVE_RATE_LIMITS: Partial<RateLimitConfig> | undefined = GAME_SPEED === 1 ? RATE_LIMITS : {
  messagesPerSecond: DEFAULT_RATE_LIMITS.messagesPerSecond * GAME_SPEED, messageBurst: DEFAULT_RATE_LIMITS.messageBurst * GAME_SPEED, ...RATE_LIMITS,
};
// SYS-platform-beta/log-retention: every log line also goes to LOG_DIR/engine.log (off when unset), 10 MB/daily files, 14 days and 50 MB at most (log-ip-retention-window: the only log with whole IPs), so a
// container recreate keeps them. Enabled first, so the boot lines are kept too.
if (process.env.LOG_DIR) enableFileLog(resolve(process.env.LOG_DIR));
// SYS-platform-beta/second-engine-same-store: before anything writes beside players.db (the world switch and the reset below too).
// The nightly module restart keeps it: it belongs to the process.
// A stop while it waits ends it at once: nothing is open yet, and as a container's first process it would otherwise ignore the signal.
const stopWaiting = (): never => process.exit(0);
const storeLock = await takeStoreLock(DB_PATH, {
  onWait: () => {
    process.on("SIGTERM", stopWaiting).on("SIGINT", stopWaiting);
    log("warn", "store_lock_waiting", { path: DB_PATH, upToSeconds: STORE_LOCK_WAIT_S, note: "another game server is using this player database; waiting for it to stop" });
  },
});
process.off("SIGTERM", stopWaiting).off("SIGINT", stopWaiting);
// The updater and the restore read this line: from here on this server may have players.db open (deploy/start-wait.mjs storeRefused).
if (storeLock.state === "taken") log("info", "store_lock_taken", { path: DB_PATH });
if (storeLock.state === "held") {
  log("error", "store_lock_refused", { path: DB_PATH });
  console.error(storeHeldText(DB_PATH));
  process.exit(1);
}
if (storeLock.state === "unavailable") log("warn", "store_lock_unavailable", { path: DB_PATH, error: storeLock.error, note: "the server starts, but a second one on this player database would not be noticed" });
const LINK = LINK_ADDR ? { ...LINK_ADDR, secret: linkSecret() } : null;
// SYS-platform-beta/backups: online SQLite backups into BACKUP_DIR (off when unset), once at boot and then on a schedule.
// s334 (backup-schedule-console): the console sets the schedule (platform/backups.ts backupSchedule); one an hour, 48 kept,
// until it does.
const BACKUP_DIR = process.env.BACKUP_DIR ? resolve(process.env.BACKUP_DIR) : undefined;
/** The schedule in force now: read from the DB at each use, so a console change applies without a restart. */
const backupScheduleNow = (db: PlayerDatabase): BackupSchedule => backupSchedule(db.settings.serverSettings(), DEFAULT_BACKUP_SCHEDULE);
// SYS-platform-beta/tester-intake: optional GitHub Issues forwarding (fine-grained token, Issues read/write, one repo).
// SYS-platform-beta/console-github-one-repo: GITHUB_REPO + GITHUB_TOKEN; a hand-set BUG_GITHUB_* pair still wins.
const BUG_GITHUB_REPO = process.env.BUG_GITHUB_REPO || process.env.GITHUB_REPO;
const BUG_GITHUB_TOKEN = process.env.BUG_GITHUB_TOKEN || process.env.GITHUB_TOKEN;
const BUG_FORWARDER = BUG_GITHUB_REPO && BUG_GITHUB_TOKEN
  ? githubForwarder({ repo: BUG_GITHUB_REPO, token: BUG_GITHUB_TOKEN })
  : null;
// SYS-platform-beta/email-pack: SMTP_* / MAIL_* (engine.env); SMTP_HOST=file:<dir> writes each mail as JSON instead of sending.
const MAILER = mailerFromEnv(process.env);

// SYS-platform-beta/offline-play (ADR-0027): the shared worker that plays offline characters. One per process: it outlives the
// nightly module restart, so its map is built once.
const offlineRunner = new OfflineRunner({
  dataDir: GAME_DATA_DIR,
  // SYS-platform-beta/bots-planner-worker-memory: the runner and planner workers parse the page's built map text, not the folder
  navJson: () => builtMapText(clientData),
  gameSpeed: GAME_SPEED,
  onError: (message, id) => log("warn", "offline_runner_error", { id, message: message.slice(0, 2000) }),
  // OFFLINE_TRACE=1: every offline run's rooms, commands and wind-down steps in the log (debugging a live pass).
  onTrace: process.env.OFFLINE_TRACE === "1"
    ? (id, event, fields) => log("info", `offline_${event}`, { id, ...fields })
    : undefined,
  // SYS-platform-beta/bots-perf-bench (ADR-0029 gate): the runner worker's loop delay and pass cost, every 10 s.
  onLag: (lag) => {
    metrics.observe("runner_loop_p99_ms", lag.loopP99Ms);
    metrics.observe("runner_loop_max_ms", lag.loopMaxMs);
    metrics.observe("runner_pass_avg_ms", lag.passAvgMs);
    metrics.observe("runner_pass_max_ms", lag.passMaxMs);
    metrics.observe("runners", lag.runners);
  },
});

// SYS-platform-beta/bots-planner-frame-lag-bench (ADR-0029 gate, planner clause): BENCH_PLANNER=1 keeps the planner worker
// busy with back-to-back asks that miss its cache (a new band and budget each, from BENCH_PLANNER_ROOM, default 1:1), so a
// bench sees whether planning delays the runners' frames. Each answer's time goes to the metrics as planner_ms. Bench only.
if (process.env.BENCH_PLANNER === "1") {
  const here = process.env.BENCH_PLANNER_ROOM || "1:1";
  let n = 0;
  const next = (): void => {
    const min = 1 + (n % 60);
    // The budget grows by one each lap of 60 bands, so no ask repeats and every one is a real plan (s486: a 300-ask cycle
    // let the cache answer nearly all of them, so the first bench measured an idle planner).
    const ask = { req: { min, max: min + 4, budget: 100 + Math.floor(n / 60) }, here, who: { level: min, copper: 0, items: [], evil: 0 } };
    n++;
    offlineRunner.plan(ask).then(
      (a) => metrics.observe("planner_ms", a.ms),
      (err: unknown) => log("warn", "bench_planner_error", { message: String(err).slice(0, 500) }),
    ).finally(() => setTimeout(next, 0));
  };
  setTimeout(next, 30_000);
}

// SYS-platform-beta/map-data-ready-gate (owner s594): players come in (the edge's hello, or the WebSocket sign-in) only once
// the world is loaded and the page's map data is built; a failed build, a build with no progress for 5 minutes or the
// 30-minute backstop opens anyway (update-progress-not-clock), logged as an error and shown on the console (`status`
// host.mapData, with the build's progress). Open for the process: the nightly restart is not gated again.
/** The running server's `startingBeat` (set once `boot()` made it: a progress report can never meet the `engine` binding unmade). */
let startingBeat = (): void => {};
const readyGate = new ReadyGate({
  clock: defaultClock,
  onOpen: (v) => v.reason === "ready"
    ? log("info", "game_opened", { waitedMs: (v.openedAt ?? v.since) - v.since })
    : log("error", "map_data_gate_failed_open", {
      reason: v.reason, waitedMs: (v.openedAt ?? v.since) - v.since, error: v.dataError?.slice(0, 2000) ?? null, progress: v.progress,
      note: "players were let in without the map and travel data; the build is retried and the map fills in once it is done",
    }),
  onLateReady: (v) => log("info", "map_data_ready_after_open", { waitedMs: defaultClock.now() - v.since }),
});

// SYS-platform-beta/world-switch-killed-midway: a world switch that was cut short is finished here, before anything reads the folder
// (admin/switchJournal.ts). One that cannot be is not started on: half of each game would run, and be saved.
try {
  const finished = finishSwitch(DB_PATH);
  if (finished) log("info", "world_switch_finished", { steps: finished.steps, left: finished.left });
} catch (e) {
  const reason = (e as Error).message;
  log("error", "world_switch_unfinished", { reason, note: "the server does not start on half a world; it tries again at the next start" });
  console.error(reason);
  process.exit(1);
}

// SYS-platform-beta/reset-world: a reset the last restart asked for runs here, before anything reads players.db
// (admin/resetWorld.ts). The nightly module restart never passes this point.
const resetDone = await runPendingReset({ dbPath: DB_PATH, backupDir: BACKUP_DIR, now: new Date(), ...backupStamp(process.env, DB_PATH) });
if (resetDone) {
  const { kind, ...fields } = resetDone;
  if (kind === "failed") log("error", "world_reset_failed", { ...fields, note: "nothing was reset; the world is as it was" });
  else if (kind === "done") log("info", "world_reset_done", fields);
  else log("warn", "world_reset_skipped", { ...fields, why: kind });
}

console.log("Loading game data...");
// The published world (content/serverLoad.ts, owner s564): content.db beside players.db, built once from GAME_DATA_DIR's
// JSON on the first boot without one.
const CONTENT_DB_PATH = contentDbPath(process.env, DB_PATH);
// The world's game text and fact tables (originals/bootOriginals.ts, O58/O75), checked before content.db is built so a refusal writes nothing:
// the world folder's own, content.db's, or the example world's. A developer's checkout has the world folder's written from its
// BYO files by src/harness/byoWorldFolder.ts.
const holdFolder = folderHeld(DB_PATH, CONTENT_DB_PATH);
if (holdFolder) {
  log("warn", "game_data_folder_held", { from: GAME_DATA_DIR, note: `a world switch stopped before it changed the world (${FOLDER_NOTE}); the world runs from its own database, and the next world switch, restore or installer run puts the folder's files back` });
}
let bootText: BootOriginals;
try {
  bootText = bootOriginals({ contentDb: CONTENT_DB_PATH, importDir: GAME_DATA_DIR, holdFolder });
} catch (e) {
  if (!(e instanceof OriginalsRefused)) throw e;
  log("error", "originals_refused", { from: GAME_DATA_DIR, reason: e.message });
  console.error(e.message);
  process.exit(1);
}
// world-own-text-tables piece 3a: an editor publish changed the store's words or tables after its import, so the world
// folder's own text.json / tables.json no longer override them (an operator who edits the files sees why nothing changed).
if (bootText.source === "content.db" && bootText.folderPassedOver) {
  log("info", "originals_folder_passed_over", { from: GAME_DATA_DIR, reason: "the words or tables were changed in the editor after the folder was imported" });
}
for (const note of missingFileLines(bootText.provider)) log("info", "game_file_lines_missing", { note });
let serverContent: ReturnType<typeof loadServerContent>;
try {
  serverContent = loadServerContent({
    contentDb: CONTENT_DB_PATH, importDir: GAME_DATA_DIR, holdFolder, env: process.env, now: new Date(),
    savedUse: () => savedUseFor(DB_PATH, CONTENT_DB_PATH),
    // import-dll-originals: what the boot read from the world folder goes into content.db.
    originals: bootText.toStore,
    // Publishes set for the next boot (addon-api 1.20.0 `ChangeSets.publishAtBoot`; the editor's "at the next restart") run
    // here, after the migration (SYS-platform-beta/content-boot-publish-before-migrate) and before the load, so this load has
    // them (content/scheduleBoot.ts). A refusal is recorded on the row; nothing here stops the boot.
    bootPublish: () => {
      try {
        runBootPublishes(CONTENT_DB_PATH, {
          now: () => new Date(),
          backupDir: resolve(dirname(CONTENT_DB_PATH), "backups"),
          live: () => liveUseFrom(savedUseFor(DB_PATH, CONTENT_DB_PATH) ?? new Map()),
          log: (event, fields) => log("info", event, fields),
          timeout: 10_000,
        });
      } catch (e) {
        log("error", "boot_publish_failed", { path: CONTENT_DB_PATH, error: String((e as Error)?.message ?? e).slice(0, 300) });
      }
    },
  });
} catch (e) {
  // First boot with no content.db: a refused import leaves no world to run (a later boot keeps the old one instead).
  if (!(e instanceof ImportRefused)) throw e;
  log("error", "content_import_refused", { path: CONTENT_DB_PATH, from: GAME_DATA_DIR, reason: e.message });
  process.exit(1);
}
if (serverContent.sourceRefused) {
  log("warn", "content_source_refused", { path: CONTENT_DB_PATH, from: GAME_DATA_DIR, note: `the game data folder changed, but the old world was kept: ${serverContent.sourceRefused}` });
}
const gameData = serverContent.gameData;
setOriginals(bootText.provider);
setFactTables(bootText.tables);
console.log(`  game text: ${bootText.source === "content.db" ? "the world's content.db" : bootText.source === "world" ? "the game data folder's own" : "the example world (its own words)"}`);
if (serverContent.originalsWritten) log("info", "originals_written", { path: CONTENT_DB_PATH, source: bootText.toStore?.meta.originals_source ?? null, build: bootText.toStore?.meta.originals_build ?? null });
if (serverContent.imported) log("info", "content_imported", { path: CONTENT_DB_PATH, from: GAME_DATA_DIR, why: serverContent.imported });
if (serverContent.danglingHolds) {
  // SYS-platform-beta/beta-content-source-refused-dangling-item: the swap lost none of these, but the saves hold them with no record
  log("warn", "saved_state_dangling", { path: CONTENT_DB_PATH, holds: serverContent.danglingHolds.slice(0, 5), count: serverContent.danglingHolds.length });
}
if (serverContent.staleSource) {
  log("warn", "content_source_changed", {
    path: CONTENT_DB_PATH,
    from: GAME_DATA_DIR,
    revision: serverContent.revision,
    note: "the game data folder changed since the import, but the world has published edits, so it was kept; `pnpm content import --replace` takes the new files",
  });
}
console.log(
  serverContent.source === "db"
    ? `  world: ${CONTENT_DB_PATH} revision ${serverContent.revision} (${(serverContent.hash ?? "").slice(0, 12)})${serverContent.imported ? ", built from the game data folder on this boot" : ""}${serverContent.staleSource ? " (the game data folder changed since; kept, see the log)" : ""}`
    : `  world: the JSON files in ${GAME_DATA_DIR} (MMUD_CONTENT_SOURCE=json)`,
);
// SYS-platform-beta/client-runtime-data: the web page's map + travel files, built in a worker (about 13 s, off the game loop)
// and served at /data/*.json; a request before it is done waits for it. SYS-platform-beta/editor-json-readers-from-store: built
// from the published world (content.db) when the server runs from one, else from GAME_DATA_DIR, and rebuilt in the background
// after a live publish that changed what it reads (the boot passes `refresh` to the LivePublisher).
// SYS-platform-beta/map-data-cache: the build is saved beside players.db (map-data.<key16>.cache, derived: safe to delete, never
// backed up) and reused at the next start while the world and the nav code are unchanged.
// SYS-platform-beta/client-map-refetch-after-publish: open pages refetch the map files after a build (set once the server is up)
let dataTagsChanged: () => void = () => {};
const clientData = new ClientGameData({
  dataDir: GAME_DATA_DIR,
  // SYS-platform-beta/map-build-heap-scales-with-world: the build's heap cap follows the running world's room count
  rooms: () => gameData.rooms.size,
  // SYS-platform-beta/nav-data-server-alignment-words: the build words alignment doors with the set the players get.
  originals: () => worldClientSet(gameData),
  ...(serverContent.source === "db" ? { contentDb: CONTENT_DB_PATH } : {}),
  cachePath: resolve(dirname(DB_PATH), MAP_DATA_CACHE_FILE),
  onCache: (e) => {
    if (e.kind === "miss") log("info", "map_data_cache_miss", { why: e.why, ...(e.error ? { error: e.error } : {}) });
    else if (e.kind === "save-failed") log("warn", "map_data_cache_save_failed", { error: e.error });
    else if (e.kind === "hit") log("info", "map_data_cache_hit", {});
    else log("info", "map_data_cache_saved", {});
  },
  onProgress: (p) => {
    readyGate.progress(p);
    startingBeat(); // edge-hold-build-progress: the edge keeps holding players while the build moves
  },
  onBuilt: (r) => {
    if ("error" in r) log("warn", "client_data_build_failed", { error: r.error.slice(0, 2000) });
    else console.log(`  web page data: ${r.files} files, ${Math.round(r.bytes / 1024)} KB${r.cached ? " (saved build)" : ""}`);
    readyGate.dataBuilt("error" in r ? r : { ok: true });
    dataTagsChanged(); // client-map-refetch-after-publish: a page signed in during the build learns the files' tags
  },
  onRefreshed: (r) => "error" in r
    ? log("warn", "map_data_refresh_failed", { error: r.error.slice(0, 2000), note: "the map data from before the publish is still served" })
    : (log("info", "map_data_refreshed", { files: r.files, bytes: r.bytes, cached: r.cached, ms: r.ms }), dataTagsChanged()),
});
void clientData.start();
setGearOverrides(loadGearOverrides());
console.log(
  `  ${gameData.races.size} races, ${gameData.classes.size} classes, ` +
    `${gameData.monsters.size} monsters, ${gameData.items.size} items, ` +
    `${gameData.rooms.size} rooms, ${gameData.spells.size} spells, ` +
    `${gameData.messages.size} messages, ${gameData.textBlocks.size} text blocks, ` +
    `${gameData.actions.size} actions, ${gameData.spawnMonsters.length} spawn instances, ` +
    `${gameData.config.settings.size} config settings`,
);

/**
 * Boot step 1: the world over a freshly opened player DB, the saved settings and rates applied. The player DB opens BEFORE
 * the world is populated (see below).
 */
function bootWorld(): { world: WorldState; playerDb: PlayerDatabase; restockQueue: ReturnType<typeof restoreWorldFromStore>["restockQueue"] } {
  const world = new WorldState();
  // SYS-platform-beta/test-rate-multipliers (ADR-0014, D-010): vanilla rates until the `rates` verb's saved values below.
  world.operatorOptions = { ...VANILLA_OPERATOR_OPTIONS };

  // The player DB opens BEFORE the world is populated on purpose: it carries the
  // kill stamps, and the boot spawn loop below needs them to decide whether a
  // population-limited template's drop slots roll or are carried outright (F-085)
  // — and, once the world starts ticking, whether a unique is still inside its
  // respawn cooldown (F-088).
  console.log("Opening player database...");
  // SYS-platform-beta/save-writer-background: the live DB writes saves on a worker (`SAVE_WRITER=inline`: on this thread).
  const playerDb = new PlayerDatabase(DB_PATH, undefined, { saveWriter: saveWriterKind(process.env) });
  world.attachMonsterStateStore(playerDb);
  // SYS-platform-beta/server-zone-wall-clock: the game's wall clock (cleanup time, time-of-day monsters, restock dates) reads
  // in the console's Time zone, before anything reads the clock.
  setServerZone(consoleZone(playerDb));
  // SYS-platform-beta/console-settings: engine.env's old copies of console settings are copied in once, then never read.
  const seed = envSeedWrites(playerDb.settings.serverSettings(), process.env);
  for (const [key, value] of seed.writes) playerDb.settings.setServerSetting(key, value);
  const copied = seed.writes.filter(([k]) => !k.startsWith("env_seed_")).map(([k]) => k);
  if (copied.length) log("info", "env_settings_copied", { keys: copied });
  if (seed.skipped.length) log("warn", "env_settings_invalid", { skipped: seed.skipped });
  // SYS-platform-beta/live-knobs: rates saved by the `rates` admin verb, so a restart keeps them.
  const saved = withSavedRates(VANILLA_OPERATOR_OPTIONS, playerDb.settings.serverSettings());
  world.operatorOptions = saved.options;
  if (saved.skipped.length) log("warn", "operator_options_saved_invalid", { skipped: saved.skipped });
  if (!isVanillaOperatorOptions(world.operatorOptions)) log("info", "operator_options", { ...world.operatorOptions });

  const { restockQueue } = restoreWorldFromStore(world, gameData, playerDb, (line) => console.log(line), defaultRng);

  return { world, playerDb, restockQueue };
}

/** Boot step 2: the command dispatcher (with the DB's own verbs), the tick loop and the game server. */
function bootServer(world: WorldState, playerDb: PlayerDatabase): { loop: GameLoop; server: GameServer } {
  const dispatcher = createDefaultDispatcher();
  dispatcher.register(createToptenHandler(playerDb), ["TOPTEN"]);
  const { depositCommand, withdrawCommand, bankbookCommand } = createBankCommands(playerDb);
  dispatcher.register(depositCommand, ["DEPOSIT"]);
  dispatcher.register(withdrawCommand, ["WITHDRAW"]);
  dispatcher.register(bankbookCommand, ["BANKBOOK"]);
  const loop = new GameLoop(1000 / GAME_SPEED);
  const server: GameServer = new GameServer(PORT, world, gameData, dispatcher, playerDb, {
    allowedOrigin: CLIENT_ORIGIN,
    clientData,
    deferOpen: !readyGate.isOpen, // SYS-platform-beta/map-data-ready-gate: the first boot waits; the nightly restart does not
    host: HOST,
    httpPath: HTTP_PATH,
    trustProxy: TRUST_PROXY,
    link: LINK,
    build: BUILD_ID,
    tick: () => loop.currentTick(),
    bugForwarder: BUG_FORWARDER,
    backups: BACKUP_DIR ? { dir: BACKUP_DIR, schedule: () => backupScheduleNow(playerDb) } : null, // the privacy notice states them
    mailer: MAILER,
    turnstile: turnstileFromEnv(process.env), // SYS-platform-beta/turnstile-option: off unless both keys are set and the console switch is on
    rateLimits: EFFECTIVE_RATE_LIMITS,
    gameSpeed: GAME_SPEED,
    health: (): ReturnType<typeof healthReport> =>
      healthReport({ msSinceStep: loop.msSinceStep(), running: loop.isRunning() }, HEALTH_STALE_MS), // public: ok/not-ok only
  });
  dataTagsChanged = () => server.events.syncDataTags();

  return { loop, server };
}

/** Boot step 3: the sysop options in force for this boot (defaults, then the console's); returns the boot-read values. */
function bootOptions(world: WorldState, playerDb: PlayerDatabase): { deathThreshold: number; INACTIVE_SECONDS: number } {
  // The sysop options (data/sysopOptions.ts): defaults, then the ones the admin console saved (`options`, owner
  // 2026-10-28). DEATHHP and INACTIVE are read here once, so a console change to them applies at the next restart.
  const savedOptions = applySavedSysopOptions(playerDb.settings.serverSettings());
  if (savedOptions.skipped.length) log("warn", "sysop_options_skipped", { skipped: savedOptions.skipped });
  // SYS-platform-beta/invite-gate-live: engine.env's INVITE_GATE is only the first boot's value; it is saved, and the console's
  // setting wins from then on.
  for (const [name, value] of firstBootOptions(playerDb.settings.serverSettings(), process.env)) {
    setSysopOption(name, value);
    playerDb.settings.setServerSetting(optionKey(name), String(value));
  }
  world.arenaSafe = sysopOptions.ARENASAFE;
  // SYS-platform-beta/avatars-folder: the avatar files (compose mounts $LAZARUSMUD_DATA/avatars here; unset = none).
  setAvatarsFolder(process.env.AVATARS_DIR ? resolve(process.env.AVATARS_DIR) : undefined);
  // The soak rig's CLEANUP_TIME sets the nightly cleanup time for this run only (not saved).
  if (CLEANUP_TIME !== undefined) {
    const t = parseSysopOption("CLEANUP", CLEANUP_TIME);
    if ("error" in t) log("warn", "cleanup_time_ignored", { error: t.error });
    else setSysopOption("CLEANUP", t.value);
  }
  const deathThreshold = deathHpInForce(); // the boot value, as every other kill test reads it
  // SYS-host-services/inactivity-kick: INACTIVE (shipped 900 s, 60..32000). Owner ruling 2026-10-15: implemented from the DLL
  // read without an oracle diff. The console's option is its only home (console-settings).
  const INACTIVE_SECONDS = sysopOptions.INACTIVE as number;

  return { deathThreshold, INACTIVE_SECONDS };
}

/** Boot step 4: the boot fill and every tick subsystem, in their registration order (the order is the tick's order). */
function registerCycles(loop: GameLoop, server: GameServer, playerDb: PlayerDatabase, world: WorldState,
  restockQueue: ReturnType<typeof restoreWorldFromStore>["restockQueue"], deathThreshold: number, INACTIVE_SECONDS: number): void {
  // editor-sandbox-play S1 (editor-experience.md §17.2): the game's own boot fill and timed passes, shared with the editor's
  // sandbox (gameStack.ts); the server's own subsystems follow below.
  const stack = { world, gameData, server, rng: defaultRng, clock: defaultClock, deathThreshold, inactiveSeconds: INACTIVE_SECONDS, restockQueue };
  const parts = setUpGameWorld(stack);
  console.log(`  ${world.allMonsters().length} monsters after the boot fill`);
  registerGameSubsystems(loop, stack, parts);
  loop.register(server.createSaveSubsystem());
  loop.register(createItemCountsSubsystem(world, gameData, playerDb)); // limited-item counts, written through every few ticks
  loop.register(server.createAdminSubsystem()); // SYS-platform-beta/admin-tools: operator CLI queue
  loop.register(server.createAccountErasureSubsystem()); // SYS-platform-beta/account-settings: the 7-day delete grace
  loop.register(server.createBotRosterSubsystem()); // SYS-platform-beta/bots-accounts: BOTS / BOTLIMIT (ADR-0031)
  loop.register(server.maint.createRestartSubsystem()); // SYS-platform-beta/timed-restart: the operator's countdown
  loop.register(server.events.createOfflineAllowanceSubsystem()); // SYS-platform-beta/offline-play: the allowance, banked per online minute
  loop.register(server.events.createOfflineSpendSubsystem()); // SYS-platform-beta/offline-handover: offline characters spend it per second
  server.offline.attachOfflineRunner(offlineRunner);
  // The worker builds the map and catalogue (about 13 s), so it starts with the engine when offline play is on, never at a
  // handover. Switched on later from the console, the first handover boots it.
  if (sysopOptions.OFFPLAY) offlineRunner.boot().then(
    (r) => console.log(`  offline runner: ${r.rooms} rooms, ${r.loops} loops, ${r.destinations} destinations`),
    (err: Error) => log("warn", "offline_runner_boot_failed", { error: err.message }),
  );
  loop.register(server.events.createEventsSubsystem()); // SYS-platform-beta/live-events: timed exp/coin events (ADR-0025)
  // EX_TEMPFAIL, not 0: systemd's Restart=on-failure restarts it too (docker's unless-stopped restarts on any exit).
  server.onPlannedRestart = () => shutdown("planned_restart", 75);
  server.resetWorld = resetWorldRequest({ dbPath: DB_PATH, backupDir: BACKUP_DIR }); // SYS-platform-beta/reset-world
  server.hostStats = hostStats; // console-host-stats: process facts survive the nightly re-boot
  // SYS-action-delay/nightly-cleanup: the host's nightly cleanup. Default (D-030, ADR-0026, CLEANKICK off): no shutdown, no
  // hang-up; MCUROU's passes and the restart's world steps run in place while everyone stays logged in. CLEANKICK on
  // (vanilla): warnings, hang everyone up, then the module restart — MBBSEmu disposes and re-`Start`s the module
  // (MbbsHost.cs:1484-1505).
  // SYS-platform-beta/server-zone-wall-clock: a console change of the Time zone (a CLI write to the DB) reaches the running
  // wall clock within a minute, before the next cleanup minute is checked.
  loop.register({ name: "server-zone", cadence: 60, update: () => setServerZone(consoleZone(playerDb)) });
  // SYS-platform-beta/beta-daily-restart-tick-alert: DAILYRESTART starts the timed-restart countdown 10 minutes ahead.
  loop.register(createDailyRestartSubsystem({
    clock: defaultClock,
    time: () => sysopOptions.DAILYRESTART,
    cleanupTime: () => sysopOptions.CLEANUP,
    pending: () => server.admin.restartPending(),
    begin: (seconds) => { server.admin.beginCountdown(seconds, false, false); },
  }));
  const cleanupLive = (quiet: boolean): void => {
    server.runNightlyCleanupLive(quiet);
    nightlyWorldReset({ world, gameData, loop, generator: world.generator!, rng: defaultRng, restockQueue, store: playerDb });
    server.saveAllPlayers();
  };
  loop.register(createNightlyCleanupSubsystem({
    clock: defaultClock,
    cleanupTime: () => sysopOptions.CLEANUP,
    // ADR-0026 (D-030): CLEANKICK = vanilla's warnings, hang-up and module restart; off = the same end state online.
    warn: (minutesLeft) => { if (sysopOptions.CLEANKICK) server.sendCleanupWarning(minutesLeft); },
    run: () => {
      if (sysopOptions.CLEANKICK) {
        server.runNightlyCleanup();
        restart();
        return;
      }
      cleanupLive(false);
      console.log("NIGHTLY CLEANUP COMPLETE (players kept online)");
    },
    // SYS-action-delay/nightly-cleanup-missed: always the stay-online run, CLEANKICK or not: this boot was the restart.
    countedFrom: () => cleanupCountedFrom(playerDb.settings, defaultClock),
    catchUp: () => {
      log("info", "nightly_cleanup_caught_up", {});
      cleanupLive(true);
      console.log("NIGHTLY CLEANUP COMPLETE (it was missed while the server was down)");
    },
  }));
  loop.register(server.createOccupantsSubsystem()); // last: client-ui-spec §6.4, after the tick settles
}

/** Boot step 5: the live publisher, the after-step and tick metrics hooks, then the loop starts. */
function serve(loop: GameLoop, server: GameServer, playerDb: PlayerDatabase, world: WorldState,
  restockQueue: ReturnType<typeof restoreWorldFromStore>["restockQueue"]): LivePublisher | null {
  // ADR-0034 (SYS-platform-beta/editor-p1-live-reload): a publish is written and built on the publish worker, then applied
  // here between two steps, after the step's saves are handed over. A JSON-sourced world (MMUD_CONTENT_SOURCE=json) has no
  // content.db to publish into. The editor's publish reaches it as the `content-publish` admin row (net/server/admin.ts).
  const publisher = serverContent.source === "db"
    ? new LivePublisher({
        contentDb: CONTENT_DB_PATH,
        backupDir: resolve(dirname(CONTENT_DB_PATH), "backups"),
        host: {
          world, gameData, rng: defaultRng, clock: defaultClock, restockQueue, playerDb,
          movePlayer: (p, to) => server.moveForContentChange(p, to),
        },
        // The world half now; the saved half is read by the publish worker once the saves queued so far are on disk
        // (SYS-platform-beta/editor-liveuse-saves-large-roster): the tick never waits on either.
        liveUse: () => serverLiveUseAsk(world, gameData, playerDb),
        onApplied: (patch) => {
          // SYS-platform-beta/offline-runner-map-after-publish: then the offline runner worker gets the new map text too.
          if (patchChangesNavData(patch)) {
            void clientData.refresh()
              .then(() => offlineRunner.refreshMap())
              .then((size) => { if (size) log("info", "offline_runner_map_refreshed", size); })
              .catch((e: unknown) => log("warn", "offline_runner_map_refresh_failed", { message: e instanceof Error ? e.message : String(e) }));
          }
        },
      })
    : null;
  server.publisher = publisher; // the editor's publish row (SYS-platform-beta/editor-publish-backend): this boot's publisher
  loop.afterStep = () => {
    playerDb.commitSaves(); // the tick's queued saves go to the writer as one batch
    publisher?.drain();
  };
  const tickWatch = new TickWatch({ limitMs: () => sysopOptions.TICKALERT, players: () => server.playerCount() });
  loop.onStep = (stepMs, lateMs) => { // SYS-platform-beta/metrics-collect
    metrics.observe("tick_ms", stepMs);
    tickWatch.observe(stepMs, defaultClock.now()); // SYS-platform-beta/beta-daily-restart-tick-alert
    metrics.observe("tick_late_ms", Math.max(0, lateMs));
  };
  // SYS-platform-beta/perf-bench: per-subsystem tick time (sub_<name>_ms); a no-op while metrics are off.
  loop.onSubsystem = (name, ms) => metrics.observe(subsystemSeries(name), ms);
  loop.start();
  return publisher;
}

/** Build the world, the server and the tick loop over a freshly opened player DB (also the nightly restart). */
function boot(): { loop: GameLoop; server: GameServer; playerDb: PlayerDatabase; world: WorldState; publisher: LivePublisher | null; startedMs: number } {
  const { world, playerDb, restockQueue } = bootWorld();
  const { loop, server } = bootServer(world, playerDb);
  const { deathThreshold, INACTIVE_SECONDS } = bootOptions(world, playerDb);
  registerCycles(loop, server, playerDb, world, restockQueue, deathThreshold, INACTIVE_SECONDS);
  const publisher = serve(loop, server, playerDb, world, restockQueue);
  return { loop, server, playerDb, world, publisher, startedMs: performance.now() };
}

// s334 (SYS-platform-beta/console-host-stats): the console's Overview tiles. CPU is the share of one core this process
// used over the last minute (the engine is one thread, so one core is its ceiling); null until the first minute passes.
// Host facts, read from the process (no game effect, so no injectable clock needed: ADR-0021).
let cpuSample = { at: performance.now(), usage: process.cpuUsage() };
let cpuPct: number | null = null;
setInterval(() => {
  const at = performance.now(), usage = process.cpuUsage();
  const usedMs = (usage.user - cpuSample.usage.user + usage.system - cpuSample.usage.system) / 1000;
  cpuPct = Math.round((usedMs / Math.max(at - cpuSample.at, 1)) * 1000) / 10;
  cpuSample = { at, usage };
}, 60_000).unref();
function hostStats(): { uptimeSec: number; rssMb: number; cpuPct: number | null; mapData: ReadyGateView; mapBuild: { rooms: number; roomsMax: number; tight: boolean } } {
  // SYS-platform-beta/map-build-heap-scales-with-world: the console warns when the world nears what the map build can hold
  const { rooms, roomsMax, tight } = mapBuildHeap(gameData.rooms.size);
  return { uptimeSec: Math.floor(process.uptime()), rssMb: Math.round(process.memoryUsage().rss / 1048576), cpuPct, mapData: readyGate.view(), mapBuild: { rooms, roomsMax, tight } };
}

/** addon-discord-gossip D1: whether the connected console has the gossip relay on; a restarted world takes it over. */
let gossipRelayOn = false;
let engine = boot();
startingBeat = () => engine.server.startingBeat();
relayAdminDone();
readyGate.whenOpen(() => engine.server.openToPlayers()); // the server running then (a restart's boot opens at once)
readyGate.worldLoaded();
const logStarted = (port: string | number): void => log("info", "engine_started", { host: HTTP_PATH ? null : HOST, port, link: LINK_ADDR?.path ?? LINK_ADDR?.port ?? null, build: BUILD_ID, inviteGate: sysopOptions.INVITEGATE, trustProxy: TRUST_PROXY, db: DB_PATH, rateLimits: EFFECTIVE_RATE_LIMITS, cleanupTime: CLEANUP_TIME, timeZone: serverZone(), gameSpeed: GAME_SPEED });
const anyPort = HTTP_PATH || PORT !== 0 ? null : engine.server.http; // PORT=0: the port is known once the server listens
if (anyPort) anyPort.once("listening", () => logStarted((anyPort.address() as AddressInfo).port));
else logStarted(HTTP_PATH ?? PORT);

if (BACKUP_DIR) {
  const backup = (): void => {
    const at = new Date();
    // backup-safety (audit gap 41): the Server › Backups card shows a failure until the next success.
    const record = (error: string | null): void => {
      try { recordBackupResult(engine.playerDb, at, error); } catch { /* the DB itself is failing; the log still has it */ }
    };
    backupNow(engine.playerDb, BACKUP_DIR, at, backupScheduleNow(engine.playerDb), backupStamp(process.env, DB_PATH)) // editor-backup-now-names-world
      .then(async (path) => {
        log("info", "backup_done", { path });
        // privacy-story: the encrypted twins deploy/backup-offhost.sh copies off the computer; a failure shows on the card.
        // backup-local-encrypt-option: with the console switch on, the backups here are swapped for those twins.
        try {
          const twins = await afterBackup(BACKUP_DIR, localEncryptOn(engine.playerDb.settings.serverSettings()));
          record(null);
          if (twins.encrypted || twins.removed || twins.sealed || twins.waiting) log("info", "backup_offhost_synced", twins);
          // backup-partial-file-blocks-offhost: a backup that failed its check was moved to damaged/ (the rest went on)
          if (twins.damaged.length) log("warn", "backup_damaged_moved", { dir: BACKUP_DIR, files: twins.damaged });
        } catch (err) {
          record(`encrypting the off-host copy failed: ${err instanceof Error ? err.message : String(err)}`);
          logError("backup_offhost_failed", err, { dir: BACKUP_DIR });
        }
      })
      .catch((err: unknown) => { record(err instanceof Error ? err.message : String(err)); logError("backup_failed", err, { dir: BACKUP_DIR }); });
  };
  // s334: a minute check instead of a fixed interval, so a new "minutes between backups" applies at once.
  let lastBackupMs = performance.now();
  // backup-identity-off-engine: an old host's key file gives the public half now; the twins are made from it alone.
  migrateBackupRecipient(BACKUP_DIR)
    .then((wrote) => { if (wrote) log("info", "backup_recipient_saved", { from: "key file" }); })
    .catch((err: unknown) => logError("backup_recipient_failed", err, { dir: BACKUP_DIR }))
    .finally(backup);
  setInterval(() => {
    let intervalMin = DEFAULT_BACKUP_SCHEDULE.intervalMin;
    try { intervalMin = backupScheduleNow(engine.playerDb).intervalMin; } catch { /* DB trouble: keep the default interval */ }
    // soak-compressed-clock: a test engine at TEST_GAME_SPEED=N backs up N times as often (exactly the schedule at speed 1)
    if (performance.now() - lastBackupMs < testScaledMs(intervalMin * 60_000, GAME_SPEED) - 1000) return;
    lastBackupMs = performance.now();
    backup();
  }, 30_000).unref();
}

// SYS-platform-beta/load-telemetry-counters (ADR-0030 d8): anonymous hourly totals in telemetry.db beside the game database,
// kept (owner s485). TELEMETRY_DB=off skips it. Stopped after the server's quiet logoffs, so their session ends count.
const stopTelemetry = process.env.TELEMETRY_DB === "off"
  ? () => {}
  : startLoadTelemetry({ path: resolve(dirname(DB_PATH), "telemetry.db"), sample: () => engine.server.telemetrySample() });

// SYS-platform-beta/editor-telemetry-map (editor-experience.md §19.2): the live world's play counts for its builders, by the
// day, in playcounts.db beside its content.db (the world folder, ADR-0039 rule 5). Only a content.db world has builders.
// The console's Play counts switch (Server › Settings › General; on unless turned off) is read every minute, so it needs no restart.
const stopPlayCounts = serverContent.source !== "db"
  ? () => {}
  : startPlayCounts({ path: playCountsPathFor(CONTENT_DB_PATH), zone: () => consoleZone(engine.playerDb), on: () => playCountsOn(engine.playerDb) });

// SYS-platform-beta/metrics-collect: metrics.db beside the game database (server-metrics.md §3). METRICS_DB=off skips it.
if (process.env.METRICS_DB !== "off") {
  setProfileDir(resolve(dirname(DB_PATH), "profiles")); // vps-engine-cpu-episodes: `profile cpu`
  startMetricsCollection({
    path: resolve(dirname(DB_PATH), "metrics.db"),
    dataDir: dirname(DB_PATH),
    downsampleMs: testScaledMs(DOWNSAMPLE_MS, GAME_SPEED), // soak-compressed-clock: hourly on every real host
    // SYS-platform-beta/vps-engine-cpu-episodes: the player DB's files, and a profile of every thread when cpu_pct stays at
    // 40% or more for 3 windows, at most once an hour, into <data>/profiles. Fixed, not a setting (owner s555,
    // cpu-profile-console-setting: a diagnostic only a developer reads; no host reason to tune it).
    files: { players_db_mb: DB_PATH, players_journal_mb: `${DB_PATH}-journal`, players_wal_mb: `${DB_PATH}-wal` },
    profile: {
      dir: resolve(dirname(DB_PATH), "profiles"),
      thresholdPct: 40,
      windows: 3,
      cooldownMs: 3_600_000,
      durationMs: 60_000,
    },
    sample: () => ({
      players: engine.server.playerCount(),
      sessions: engine.server.sessionCount(),
      saves_waiting: engine.world.allPlayers().filter((p) => p.dirty).length,
      monsters: engine.world.allMonsters().length,
      // SYS-platform-beta/lag-meter: everyone's newest round trip (NaN with nobody measured: the collector skips it)
      lag_median_ms: engine.server.lagSummary()?.median ?? NaN,
      lag_p95_ms: engine.server.lagSummary()?.p95 ?? NaN,
    }),
  });
}

// `tickLag` = whole seconds since this boot's loop started minus ticks run: a stalled or late interval shows as growth.
if (METRICS_INTERVAL_MS > 0) {
  setInterval(() => {
    const mem = process.memoryUsage();
    const rooms = engine.world.allRooms();
    log("info", "metrics", {
      rssMb: Math.round(mem.rss / 1048576), heapMb: Math.round(mem.heapUsed / 1048576),
      tick: engine.loop.currentTick(), tickLag: Math.floor(((performance.now() - engine.startedMs) * GAME_SPEED) / 1000) - engine.loop.currentTick(),
      players: engine.server.playerCount(), monsters: engine.world.allMonsters().length,
      floorItems: rooms.reduce((n, r) => n + r.groundItems.length + (r.hiddenItems?.length ?? 0), 0),
      floorRooms: rooms.filter((r) => r.groundItems.length > 0).length,
    });
  }, METRICS_INTERVAL_MS).unref();
}

/**
 * SYS-platform-beta/console-instant-reads: the admin console's private channel (admin/consoleChannel.ts). On when
 * LAZARUSMUD_CONSOLE_SECRET and CONSOLE_CHANNEL_PATH (a Unix socket; compose: db/run/console.sock) or CONSOLE_CHANNEL_PORT
 * (127.0.0.1, or CONSOLE_CHANNEL_HOST; Docker Desktop) are set; off, the console runs the CLI in the container as before.
 */
const consoleDone = new Set<(id: number, verb: string, result: string, lookup?: boolean) => void>();
function relayAdminDone(): void {
  engine.server.adminDoneListeners.add((id, verb, result, lookup) => { for (const f of consoleDone) f(id, verb, result, lookup); });
  // this world's players' gossip goes to the console channel (declared below; null without one)
  engine.world.gossipRelay.listen((who, text) => consoleChannel?.gossipOut(who, text));
  engine.world.gossipRelay.setOn(gossipRelayOn);
}
const consoleChannel = ((): ConsoleChannel | null => {
  const secret = process.env.LAZARUSMUD_CONSOLE_SECRET;
  const path = process.env.CONSOLE_CHANNEL_PATH;
  const port = Number(process.env.CONSOLE_CHANNEL_PORT ?? "");
  if (!secret || (!path && !(port > 0))) return null;
  if (secret.length < 16) {
    log("warn", "console_channel_off", { reason: "LAZARUSMUD_CONSOLE_SECRET is shorter than 16 characters" });
    return null;
  }
  const ch = new ConsoleChannel({
    // Linux: the Unix socket only; TCP only when the env asks for it (Docker Desktop, compose.desktop.yaml)
    listen: path ? { path: resolve(path) } : { port, ...(process.env.CONSOLE_CHANNEL_HOST ? { host: process.env.CONSOLE_CHANNEL_HOST } : {}) },
    secret,
    dbPath: DB_PATH,
    server: {
      adminLookup: (verb, arg) => engine.server.adminLookup(verb, arg), adminDoneListeners: consoleDone,
      gossip: {
        setRelay: (on) => {
          gossipRelayOn = on;
          engine.world.gossipRelay.setOn(on);
        },
        post: (who, text, from) => engine.server.postDiscordGossip(who, text, from),
      },
    },
  });
  ch.start().catch((err) => logError("console_channel_failed", err));
  return ch;
})();

/** The module restart after the nightly cleanup: stop, release the port, boot again on the same DB file. */
function restart(): void {
  const old = engine;
  old.loop.stop();
  old.server.stop(() => {
    flushItemCounts(old.world, gameData, old.playerDb, true); // the snapshot the next boot reads (the floors are still in `old.world`)
    old.playerDb.close();
    console.log("NIGHTLY CLEANUP COMPLETE -- RESTARTING");
    engine = boot();
    relayAdminDone();
  });
}


// SYS-platform-beta/shutdown-signals: systemd and docker stop with SIGTERM, a terminal with SIGINT; both save every
// player (`server.stop` -> saveAllPlayers) before the DB closes. A second signal while stopping is ignored.
let stopping = false;
function shutdown(signal: string, exitCode = 0): void {
  if (stopping) return;
  stopping = true;
  log("info", "shutdown", { signal, players: engine.server.playerCount() });
  consoleChannel?.stopping();
  // C3 (edge-restart-without-drop): behind the edge, every client frame the edge forwarded runs before the save; the clients
  // stay open at the edge and resume when this engine is back. With no edge, this runs at once.
  engine.server.drainLink(() => {
    engine.loop.stop();
    engine.server.stop();
    stopTelemetry();
    stopPlayCounts();
    flushItemCounts(engine.world, gameData, engine.playerDb, true);
    // stop-during-map-data-build-aborts: the map build's worker ends before the process does
    const mapBuild = clientData.stop();
    // shutdown-console-read-after-db-close: the console channel (and its worker's reads) stops before the player DB closes
    void (consoleChannel?.close() ?? Promise.resolve()).finally(() => {
      // content-workers-ended-while-loading: the publish thread too, once the console can ask it nothing more
      const publish = engine.publisher?.stop();
      engine.playerDb.close();
      void Promise.allSettled([mapBuild, publish]).then(() => process.exit(exitCode));
    });
  });
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

// An exception that escapes every guard leaves the process in an unknown state: log it, save what can be saved,
// and exit non-zero so the supervisor (systemd Restart=on-failure) starts a clean process.
function crash(kind: LogEvent, err: unknown): void {
  logError(kind, err);
  try {
    engine.loop.stop();
    engine.server.saveAllPlayers();
    flushItemCounts(engine.world, gameData, engine.playerDb, true);
    engine.playerDb.close();
  } catch (saveErr) {
    logError("crash_save_failed", saveErr);
  }
  process.exit(1);
}
process.on("uncaughtException", (err) => crash("uncaught_exception", err));
process.on("unhandledRejection", (err) => crash("unhandled_rejection", err));

process.on("exit", () => {
  try { engine.playerDb.close(); } catch {}
});
