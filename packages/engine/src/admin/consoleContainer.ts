/**
 * The admin console's container target (SYS-platform-beta/edge-c4-test-gaps, finding 55): the `ConsoleRunner` that drives
 * the compose stack through docker, plus the timed-stop watcher it shares with the Settings Apply. Moved out of console.ts
 * (the host script, which listens at import) so a test can build it with a fake `run` and `spawn`.
 */
import { DOORS_PORT, DOORS_SECRET_MIN } from "./doorsLink.js";
import type { spawn as nodeSpawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { PassThrough, Readable } from "node:stream";
import { createInterface } from "node:readline";
import { join } from "node:path";
import { withOrigin } from "../platform/actionOrigin.js";
import { CLI_PROTOCOL_PROBE, fitCliLine, parseCliProtocolProbe, type EngineCliProtocol } from "./cliProtocol.js";
import { mergeLogLines, mergeLogText } from "./logMerge.js";
import { pendingStopVerdict, pollMs, stopAtOnce, type StopStatus } from "./consoleStop.js";
import { cliChangesState, type CliResult, type ConsoleRunner, type ContainerStatus, type ServiceState, type WatchdogSummary } from "../platform/adminConsole.js";
import { ChannelError, type ChannelResult } from "./consoleChannelClient.js";

/** console.ts's `run`: execFile with (cwd, timeout, stdin, env); a failure is a code, never a throw. */
export type RunFn = (cmd: string, args: string[], cwd?: string, timeout?: number, stdin?: string, childEnv?: NodeJS.ProcessEnv) => Promise<CliResult>;

/** A CLI call with a notice body on stdin: it stores the notice, previews it or mails one copy (s305: the server sends the notice itself). */
// cap: engineering console notice command deadline
export const NOTICE_TIMEOUT = 2 * 60_000;
/** `backup rekey` opens and re-encrypts every encrypted backup, about 80 ms each on a Mac (48 of 7 MB in 3.7 s, s877). */
// cap: engineering room for the most backups the schedule keeps (1000) on a slow host
export const REKEY_TIMEOUT = 4 * 60_000;
/** How long one spawned CLI command may take. Over the channel: consoleChannel.ts consoleReqTimeoutMs. */
// cap: engineering CLI command deadline (a waited row is 15 s at most)
export const cliTimeoutMs = (args: readonly string[], stdin: string | undefined): number =>
  args[0] === "backup" && args[1] === "rekey" ? REKEY_TIMEOUT : stdin !== undefined ? NOTICE_TIMEOUT : 60_000;

/** The flag that silences the watchdog while the console has the engine stopped. */
export const maintenanceFile = (stateDir: string): string => join(stateDir, "maintenance");

export interface ContainerDeps {
  run: RunFn;
  spawn: typeof nodeSpawn;
  /** The compose project whose containers this drives (COMPOSE_PROJECT). */
  project: string;
  /** The console's state folder: the maintenance flag and pending-stop.json live here. */
  stateDir: string;
  /** The cwd for docker calls given one explicitly (console.ts: the engine folder). */
  cwd: string;
  /** The Game server card's maintenance and watchdog fields. */
  maintenance: () => Pick<ContainerStatus, "maintenance" | "maintenanceSince" | "maintenanceReason"> & { watchdog?: WatchdogSummary };
  /** After a start: hand the maintenance flag to the watchdog (console.ts's handBackToWatchdog). */
  handBack: (what: string) => void;
  /** A timed Apply at 0: recreate the engine (console.ts's recreateEngine). */
  recreateEngine: () => Promise<CliResult>;
  /** SYS-platform-beta/console-instant-reads: the engine's console channel (consoleChannelClient.ts), tried first; absent
   *  (no secret, an install from before it) every call spawns the CLI in the container as before. */
  channel?: ChannelLike;
}

const dotenvLine = (text: string, k: string): string | undefined => new RegExp(`^${k}=(.*)$`, "m").exec(text)?.[1]?.trim().replace(/^(["'])(.*)\1$/, "$2");

/** The host side of compose.desktop.yaml's published port. */
export const DESKTOP_CHANNEL_PORT = 3410;

/**
 * Where the console finds the engine's channel, and its secret, or null (no secret: an install from before the channel, or a
 * hand-run stack). The console's own env wins (dev, tests); else deploy/.env's LAZARUSMUD_CONSOLE_SECRET, with the socket in
 * the data folder ($LAZARUSMUD_DATA/db/run/console.sock, compose.yaml's mount) or, when deploy/.env names
 * compose.desktop.yaml (Docker Desktop), 127.0.0.1:3410.
 */
export function consoleChannelTarget(env: NodeJS.ProcessEnv, dotenvText: string, dataDir: string): { target: { path: string } | { port: number }; secret: string } | null {
  const line = (k: string) => dotenvLine(dotenvText, k);
  const secret = env.LAZARUSMUD_CONSOLE_SECRET || line("LAZARUSMUD_CONSOLE_SECRET") || "";
  if (secret.length < 16) return null;
  if (env.CONSOLE_CHANNEL_PATH) return { target: { path: env.CONSOLE_CHANNEL_PATH }, secret };
  const port = Number(env.CONSOLE_CHANNEL_PORT ?? "");
  if (port > 0) return { target: { port }, secret };
  if ((line("COMPOSE_FILE") ?? "").includes("compose.desktop.yaml")) return { target: { port: DESKTOP_CHANNEL_PORT }, secret };
  if (!dataDir) return null;
  return { target: { path: join(dataDir, "db", "run", "console.sock") }, secret };
}

/** How this console opens its two doors to the tunnel (Remote access, Remote builders). */
export type DoorsTarget = { via: "socket" } | { via: "relay"; port: number; secret: string } | { via: "none"; why: string };

/**
 * SYS-platform-beta/console-tunnel-socket-docker-desktop: Unix sockets in the data folder (Linux, a hand-run stack), or, when
 * deploy/.env names compose.desktop.yaml, its `doors` container on 127.0.0.1:3411 (doorsClient.ts). `none`: no door opens.
 */
export function doorsTarget(env: NodeJS.ProcessEnv, dotenvText: string, platform: NodeJS.Platform = process.platform): DoorsTarget {
  if ((dotenvLine(dotenvText, "COMPOSE_FILE") ?? "").includes("compose.desktop.yaml")) {
    const secret = dotenvLine(dotenvText, "LAZARUSMUD_DOORS_SECRET") ?? "";
    if (secret.length < DOORS_SECRET_MIN) return { via: "none", why: "no secret for the doors container in deploy/.env; run the installer again" };
    return { via: "relay", port: Number(env.CONSOLE_DOORS_PORT) || DOORS_PORT, secret };
  }
  return platform === "win32" ? { via: "none", why: "this install has no doors container; run the installer again" } : { via: "socket" };
}

/** What `cli` needs from ConsoleChannelClient. */
export interface ChannelLike {
  readonly isUp: boolean;
  /** The engine's ADMIN_CLI_PROTOCOL while up (cliProtocol.ts); absent on a test double = the console's own. */
  readonly engineCli?: number;
  run(args: readonly string[], stdin?: string): Promise<ChannelResult>;
}

/** A write sent over the channel whose answer was lost (the engine went away mid-request): never re-sent, it may be queued. */
export const CHANNEL_LOST_WRITE: CliResult = {
  code: 1, stdout: "",
  stderr: "The game server went away before it answered. Check Sysop actions before trying again: it may already be queued.\n",
};

export interface ContainerTarget {
  runner: ConsoleRunner;
  serviceId(service: "engine" | "edge" | "tunnel"): Promise<string | null>;
  engineId(): Promise<string | null>;
  noContainer: CliResult;
  countdown(minutes: number, then: "stop" | "apply"): Promise<CliResult>;
  pendingStopAt(): number | undefined;
  dropPendingStop(why: string): void;
  watchPendingStop(delayMs?: number): void;
  /**
   * A service's env as it was started (Config.Env), for the Apply button; null = nothing to compare. A stopped tunnel
   * counts as absent (SYS-platform-beta/console-tunnel-check-stopped-and-log-window, console-round2 P49): Apply is what
   * starts it, so a saved token then waits and the restart bar the tunnel Check points to shows. A stopped engine keeps
   * its env: starting it is the Start button's job, which reads the files.
   */
  startEnv(service: "engine" | "tunnel"): Promise<Record<string, string> | null>;
  /** The tunnel for its settings Check: running, and whether this run of the container has registered with Cloudflare. */
  tunnelState(): Promise<{ running: boolean; registered: boolean }>;
}

/** cloudflared's line for each connection it opens to Cloudflare. */
export const TUNNEL_REGISTERED = /Registered tunnel connection/;

export function containerRunnerFor({ run, spawn, project: PROJECT, stateDir: STATE_DIR, cwd: ENGINE_DIR, maintenance, handBack, recreateEngine, channel }: ContainerDeps): ContainerTarget {
  const MAINTENANCE = maintenanceFile(STATE_DIR);

  /** A compose service's container in this project, found by its labels (no compose file or env needed). */
  async function serviceId(service: "engine" | "edge" | "tunnel"): Promise<string | null> {
    const r = await run("docker", [
      "ps", "-aq", "--filter", `label=com.docker.compose.project=${PROJECT}`, "--filter", `label=com.docker.compose.service=${service}`,
    ]);
    const id = r.stdout.trim().split("\n")[0];
    return r.code === 0 && id ? id : null;
  }
  const engineId = () => serviceId("engine");

  const noContainer: CliResult = { code: 1, stdout: "", stderr: `no engine container in compose project ${PROJECT}` };

  /**
   * SYS-platform-beta/stop-restart-warnings (audit gap 36): a timed Stop engine. The engine runs the restart countdown in
   * stop mode (shutdown notices, no exit at 0: docker's `unless-stopped` would bring an exit straight back) and reports
   * `stopDue`; this watcher then stops the container. The plan is a file, so a console restart picks it up again. A
   * cancel or a replacing restart (from here or the terminal) shows in `status`, and the watcher drops the plan.
   */
  const PENDING_STOP = join(STATE_DIR, "pending-stop.json");
  let stopWatch: NodeJS.Timeout | undefined;

  /** `then: "apply"`: a settings Apply with a countdown; at 0 the console recreates the engine instead of stopping it. */
  function pendingStop(): { at?: number; minutes?: number; then?: "apply" } {
    try {
      return JSON.parse(readFileSync(PENDING_STOP, "utf8")) as { at?: number; minutes?: number; then?: "apply" };
    } catch {
      return {};
    }
  }
  const pendingStopAt = () => pendingStop().at;

  function dropPendingStop(why: string): void {
    rmSync(PENDING_STOP, { force: true });
    if (stopWatch) clearTimeout(stopWatch);
    stopWatch = undefined;
    console.log(JSON.stringify({ event: "timed_stop_dropped", why }));
  }

  async function stopNow(): Promise<CliResult> {
    const id = await engineId();
    if (!id) return noContainer;
    // A stop the console made is planned work: the watchdog must neither restart it nor file "Engine down".
    mkdirSync(STATE_DIR, { recursive: true });
    writeFileSync(MAINTENANCE, `admin console stop ${new Date().toISOString()}\n`);
    return run("docker", ["stop", id], ENGINE_DIR, 120_000); // SIGTERM: the engine saves every player and exits
  }

  function watchPendingStop(delayMs = 5_000): void {
    if (stopWatch) clearTimeout(stopWatch);
    stopWatch = setTimeout(async () => {
      stopWatch = undefined;
      const at = pendingStopAt();
      if (at === undefined) return;
      const r = await containerRunner.cli(["status"]);
      let st: StopStatus | undefined;
      try {
        st = JSON.parse((JSON.parse(r.stdout) as { result: string }).result) as typeof st;
      } catch {
        st = undefined;
      }
      const verdict = pendingStopVerdict(st, Date.now() - at, pendingStop().minutes);
      if (verdict === "stop") {
        const apply = pendingStop().then === "apply";
        rmSync(PENDING_STOP, { force: true });
        const res = apply ? await recreateEngine() : await stopNow();
        console.log(JSON.stringify({ event: apply ? "timed_apply" : "timed_stop", code: res.code, stderr: res.stderr.trim().slice(0, 200) }));
        return;
      }
      if (verdict === "drop") return dropPendingStop("cancelled or replaced in the game");
      watchPendingStop(pollMs(pendingStop().minutes));
    }, delayMs);
  }

  /** One container's state for the Game server card (`docker inspect`); `detail` = docker's error. */
  async function inspectService(id: string): Promise<ServiceState | { detail: string }> {
    const r = await run("docker", ["inspect", "--format", "{{json .}}", id]);
    if (r.code !== 0) return { detail: r.stderr.trim() };
    const c = JSON.parse(r.stdout) as {
      State?: { Running?: boolean; StartedAt?: string; Health?: { Status?: string } };
      Config?: { Image?: string };
      RestartCount?: number;
    };
    return {
      running: c.State?.Running ?? false,
      health: c.State?.Health?.Status ?? "none",
      startedAt: c.State?.StartedAt,
      image: c.Config?.Image,
      restartCount: c.RestartCount ?? 0,
    };
  }

  /** console-engine-version-skew: the engine container's ADMIN_CLI_PROTOCOL, probed once per container (a recreate is a new id). */
  const cliProtocols = new Map<string, number>();
  async function engineCliOf(id: string): Promise<EngineCliProtocol> {
    const known = cliProtocols.get(id);
    if (known !== undefined) return known;
    const r = await run("docker", ["exec", id, ...CLI_PROTOCOL_PROBE]);
    const v = parseCliProtocolProbe(r.code, r.stdout);
    if (v !== null) cliProtocols.set(id, v);
    return v;
  }

  const containerRunner: ConsoleRunner = {
    async cli(args, stdin) {
      // the channel first (milliseconds, no spawn); the CLI in the container when it is down, or for a read it lost.
      // backup-identity-off-engine: a backup key on stdin never goes over the channel (it is the running engine's).
      // `backup rekey` with no stdin reads this host's old key file, which the running engine refuses too (backupKeyText).
      const keyed = args[0] === "backup" && (stdin !== undefined || args[1] === "rekey");
      if (channel?.isUp && !keyed) {
        const fit = fitCliLine([...withOrigin(args), "--json"], channel.engineCli ?? null);
        if ("refused" in fit) return { code: 1, stdout: "", stderr: fit.refused };
        try {
          const r = await channel.run(fit.args, stdin);
          return { code: r.code, stdout: r.out, stderr: r.err };
        } catch (err) {
          if (err instanceof ChannelError && err.sent && cliChangesState(args)) return CHANNEL_LOST_WRITE;
        }
      }
      const id = await engineId();
      if (!id) return noContainer;
      const fit = fitCliLine([...withOrigin(args), "--json"], await engineCliOf(id));
      if ("refused" in fit) return { code: 1, stdout: "", stderr: fit.refused };
      if (stdin !== undefined) return run("docker", ["exec", "-i", id, "node", "dist/admin/cli.js", ...fit.args], ENGINE_DIR, cliTimeoutMs(args, stdin), stdin);
      return run("docker", ["exec", id, "node", "dist/admin/cli.js", ...fit.args], ENGINE_DIR, cliTimeoutMs(args, stdin));
    },
    async container(): Promise<ContainerStatus> {
      const id = await engineId();
      const maint = maintenance();
      if (!id) return { available: true, exists: false, ...maint };
      const c = await inspectService(id);
      if ("detail" in c) return { available: true, exists: false, ...maint, detail: c.detail };
      // SYS-platform-beta/edge-deploy (C4 e): the edge (players' connections) is its own container; absent on an install
      // from before the edge, or when docker cannot read it (the card then shows the game server alone).
      const edgeId = await serviceId("edge");
      const edge = edgeId ? await inspectService(edgeId) : undefined;
      return {
        available: true, exists: true, ...maint, ...c,
        ...(edge && !("detail" in edge) ? { edge } : {}),
        pendingStopAt: ((t) => (t === undefined ? undefined : new Date(t).toISOString()))(pendingStopAt()),
        ...(pendingStop().then === "apply" ? { pendingStopApply: true } : {}),
      };
    },
    async stop(minutes = 0) {
      if (minutes <= 0) {
        if (pendingStopAt() !== undefined) dropPendingStop("stopped now instead");
        await this.cli(["queue", "log", "engine-stop"]); // audit gap 43; logged before the DB goes away
        // F43 (edge-stop-now-holds-clients): through the engine first, so the edge closes its clients (consoleStop.ts).
        return stopAtOnce({ countdown: () => countdown(0, "stop"), cancel: () => this.cli(["restart", "cancel"]), stopNow });
      }
      return countdown(minutes, "stop");
    },
    async start() {
      const id = await engineId();
      if (!id) return noContainer;
      // C4 (e): the card's Start also brings back a stopped edge (no one can connect without it; `docker start` on a
      // running container is a no-op). With the engine already running that is all it does: no watchdog hand-back.
      // C4.1 nit 5: an edge that will not start never keeps a stopped engine down; its failure is still what the card shows.
      const edgeId = await serviceId("edge");
      const edge = edgeId ? await run("docker", ["start", edgeId]) : undefined;
      const edgeFailed = edge && edge.code !== 0 ? edge : undefined;
      const was = await inspectService(id);
      if (!("detail" in was) && was.running) return edgeFailed ?? { code: 0, stdout: "", stderr: "" };
      const r = await run("docker", ["start", id]);
      if (r.code !== 0) return r;
      handBack("start");
      await this.cli(["queue", "log", "engine-start"]); // audit gap 43; a failure here never fails the start
      return edgeFailed ?? r;
    },
    // SYS-platform-beta/edge-log-into-console (F33, owner s497): the game log is the engine's and the edge's container logs as
    // one timeline (logMerge.ts); with no edge (an install from before it) the engine's alone, as before.
    async logs(tail, until) {
      const id = await engineId();
      if (!id) return noContainer;
      const args = (c: string) => ["logs", "--tail", String(tail), ...(until ? ["--until", until.toISOString()] : []), c];
      const edgeId = await serviceId("edge");
      const [r, e] = await Promise.all([run("docker", args(id)), edgeId ? run("docker", args(edgeId)) : undefined]);
      if (r.code !== 0 || !e || e.code !== 0) return r;
      return { code: 0, stdout: await mergeLogText([r.stdout, e.stdout], tail), stderr: await mergeLogText([r.stderr, e.stderr], tail) };
    },
    // SYS-platform-beta/console-logs-server-range: the whole log in a range as a stream, never held in memory.
    async logStream(since, until) {
      const id = await engineId();
      if (!id) return noContainer;
      const edgeId = await serviceId("edge");
      const engine = containerLogStream(id, since, until);
      if (!edgeId) return engine;
      const edge = containerLogStream(edgeId, since, until);
      const merged = Readable.from((async function* () {
        for await (const l of mergeLogLines([linesOf(engine), linesOf(edge)])) yield `${l}\n`;
      })());
      merged.on("close", () => { engine.destroy(); edge.destroy(); });
      return merged;
    },
  };

  /** One container's `docker logs` (stdout and stderr) in a range, as a stream. */
  function containerLogStream(id: string, since?: Date, until?: Date): PassThrough {
    const child = spawn("docker", ["logs", ...(since ? ["--since", since.toISOString()] : []), ...(until ? ["--until", until.toISOString()] : []), id], { stdio: ["ignore", "pipe", "pipe"] });
    const out = new PassThrough();
    let open = 2;
    for (const s of [child.stdout, child.stderr]) {
      s.pipe(out, { end: false });
      s.on("end", () => { if (--open === 0) out.end(); });
    }
    child.on("error", () => out.end());
    out.on("close", () => child.kill());
    return out;
  }

  /** A stream's lines. */
  async function* linesOf(s: NodeJS.ReadableStream): AsyncGenerator<string> {
    yield* createInterface({ input: s, crlfDelay: Infinity });
  }

  /** A timed stop or settings Apply: the engine counts down with shutdown notices; the watcher acts at 0. */
  async function countdown(minutes: number, then: "stop" | "apply"): Promise<CliResult> {
    const r = await containerRunner.cli(["restart", "in", String(minutes), "--stop", ...(then === "apply" ? ["--as-restart"] : []), ...(minutes === 0 ? ["--wait"] : [])]);
    if (r.code !== 0) return r;
    mkdirSync(STATE_DIR, { recursive: true });
    writeFileSync(PENDING_STOP, JSON.stringify({ at: Date.now() + minutes * 60_000, minutes, ...(then === "apply" ? { then } : {}) }));
    watchPendingStop(pollMs(minutes)); // a stop now: the engine sets stopDue on its next tick
    return { code: 0, stdout: `${then} in ${minutes} min`, stderr: "" };
  }

  async function inspectJson<T>(id: string, format: string): Promise<T | undefined> {
    const r = await run("docker", ["inspect", "--format", format, id]);
    if (r.code !== 0) return undefined;
    try { return JSON.parse(r.stdout) as T; } catch { return undefined; }
  }

  async function startEnv(service: "engine" | "tunnel"): Promise<Record<string, string> | null> {
    const id = await serviceId(service);
    if (!id) return null;
    const seen = await inspectJson<{ running: boolean; env: string[] | null }>(id, '{"running":{{json .State.Running}},"env":{{json .Config.Env}}}');
    if (!seen?.env || (service === "tunnel" && seen.running !== true)) return null;
    return Object.fromEntries(seen.env.map((kv) => { const i = kv.indexOf("="); return [kv.slice(0, i), kv.slice(i + 1)]; }));
  }

  async function tunnelState(): Promise<{ running: boolean; registered: boolean }> {
    const id = await serviceId("tunnel");
    if (!id) return { running: false, registered: false };
    const state = await inspectJson<{ Running?: boolean; StartedAt?: string }>(id, "{{json .State}}");
    if (state?.Running !== true) return { running: false, registered: false };
    // The whole of this run (console-round2 P50): cloudflared logs its registrations at start, so a fixed tail missed them on
    // a long-running tunnel. --since drops the lines of a run before a restart.
    const logs = await run("docker", ["logs", ...(state.StartedAt ? ["--since", state.StartedAt] : []), id]);
    return { running: true, registered: TUNNEL_REGISTERED.test(logs.stdout + logs.stderr) };
  }

  return { runner: containerRunner, serviceId, engineId, noContainer, countdown, pendingStopAt, dropPendingStop, watchPendingStop, startEnv, tunnelState };
}
