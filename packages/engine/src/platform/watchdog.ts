/**
 * The beta host's watchdog (SYS-platform-beta/observability). One pass a minute (launchd, deploy/guide/index.html#watchdog): look at
 * the engine container, decide, act. This module is the decision (`watchdogPass`, pure); `admin/watchdog.ts` gathers
 * the observation from `docker` and carries the actions out.
 *
 * - Crash or restart: the container's start time moved without a watchdog restart -> an issue with the exit code,
 *   OOM flag and the log tail. Docker's `restart: unless-stopped` has already brought it back. A `planned_restart` log
 *   record (the operator's timed restart, SYS-platform-beta/timed-restart) marks the next start as planned: no issue.
 *   Nor does a start that an orderly stop or a restart of the machine explains (`explainStart`); it is only noted in the pass's log line.
 * - Hung: compose's healthcheck (`/healthz`, loop staleness) reports unhealthy for `unhealthyPasses` passes in a row
 *   -> restart the engine, then an issue.
 * - Down: not running for `downPasses` passes -> an issue (not a restart: a stop may be the operator's; the
 *   `maintenance` flag silences everything).
 * - Errors: each `level: "error"` log event name opens at most one issue per `errorCooldownMs`, with the count and the
 *   first record.
 * - Up: the public health URL answered 200 -> ping the dead-man's switch (healthchecks.io style). Its own 10-min grace
 *   is the external uptime check: a dead Mac, tunnel, proxy, engine or watchdog all stop the pings and the service
 *   e-mails the owner.
 * - Alert delivery (SYS-platform-beta/watchdog-alert-reliability, audit gaps 30-31): an alert or a close that GitHub
 *   refused is kept in `pending` and sent again every `alertRetryMs` (`recordAlertResults`), not marked as sent. A
 *   condition alert (`engine_down`, `engine_unhealthy`) is commented on and closed when the condition is over; an event
 *   alert (a crash restart, an error record) stays open for the owner to read.
 * - Maintenance released on start (gap 33): the console's Start leaves the flag as `release-on-start`; the watchdog
 *   records the new start time as the baseline and only then clears the flag, so a console Start is not a crash.
 */
export interface ContainerObservation {
  exists: boolean;
  running: boolean;
  /** Docker health status: healthy | unhealthy | starting | none. */
  health: string;
  startedAt: string;
  restartCount: number;
  exitCode: number;
  oomKilled: boolean;
}

export interface WatchdogObservation {
  now: number;
  maintenance: boolean;
  /** The flag was left by a console Start (`MAINTENANCE_RELEASE_ON_START`): clear it once the engine runs. */
  maintenanceReleaseOnStart?: boolean;
  /** When the flag was set (file time), ms. */
  maintenanceSince?: number;
  container: ContainerObservation;
  /** The engine's log records since the previous pass (parsed JSON lines; other lines dropped). */
  logRecords: Array<Record<string, unknown>>;
  /** The public /healthz answered 200 within the timeout. */
  publicHealthy: boolean;
  /** When the machine last started, ms; undefined when it can't be told. */
  bootedAt?: number;
}

/** What the passes have seen of how the engine's runs began and ended, all ms. Compared by time, so a record read twice does no harm. */
export interface RunEvidence {
  /** `engine_started` records since the start in `WatchdogState.startedAt`. */
  starts: number[];
  /** The latest `shutdown` record: the engine was asked to stop (SIGTERM, SIGINT). */
  stoppedAt?: number;
  /** The latest crash record, or sight of a container that ended with an error or was OOM-killed. */
  crashedAt?: number;
}

export interface WatchdogState {
  startedAt?: string;
  restartCount?: number;
  /** Set when the watchdog restarted the engine, so the next start-time move is not reported as a crash. */
  selfRestartAt?: number;
  /** Set when the engine logged `planned_restart` (the operator's timed restart): the next start is not a crash either. */
  plannedRestartAt?: number;
  runs?: RunEvidence;
  unhealthy: number;
  down: number;
  downAlerted: boolean;
  lastErrorAlert: Record<string, number>;
  /** Alerts and closes GitHub has not accepted yet, re-sent every `alertRetryMs`. */
  pending?: PendingOp[];
  /** Filed condition alerts, closed when the condition is over. */
  openAlerts?: Record<string, { number: number; url: string; title: string; at: number }>;
  /** For the console's Watchdog tile (gap 32). */
  lastPassAt?: number;
  lastAlert?: { title: string; at: number; url?: string; error?: string };
}

/** The first word of a `maintenance` file the console's Start leaves behind. */
export const MAINTENANCE_RELEASE_ON_START = "release-on-start";
/** Alerts closed when their condition is over; the others are events the owner reads and closes. */
export const CONDITION_ALERTS = ["engine_down", "engine_unhealthy", "tick_slow"] as const;

export interface WatchdogConfig {
  unhealthyPasses: number;
  downPasses: number;
  errorCooldownMs: number;
  alertRetryMs: number;
  /** A release-on-start flag whose engine never came up is cleared after this, so a failed start is reported. */
  releaseOnStartMaxMs: number;
}

export const DEFAULT_WATCHDOG_CONFIG: WatchdogConfig = {
  unhealthyPasses: 2, downPasses: 3, errorCooldownMs: 6 * 3600_000, alertRetryMs: 10 * 60_000, releaseOnStartMaxMs: 10 * 60_000,
};

/** File an issue (`closeAfter`: the condition ended before it could be filed, so close it at once). */
export interface AlertOp { kind: "alert"; key: string; title: string; body: string; withLogTail: boolean; closeAfter?: boolean; retry?: boolean }
/** Comment on a filed condition alert and close it. */
export interface ResolveOp { kind: "resolve"; key: string; number: number; title: string; comment: string; retry?: boolean }
export type PendingOp = (AlertOp | ResolveOp) & { tries: number; firstAt: number; lastTryAt: number; error: string };

export type WatchdogAction =
  | { kind: "restart" }
  | AlertOp
  | ResolveOp
  | { kind: "clear_maintenance" }
  /** Nothing to do: a line for the pass's log. */
  | { kind: "note"; text: string }
  | { kind: "ping" };

/** What the CLI got back for one alert or resolve (`body` is the final text it sent, log tail included). */
export interface AlertResult {
  op: AlertOp | ResolveOp;
  ok: boolean;
  /** No GitHub repo/key set: nothing to retry. */
  notConfigured?: boolean;
  number?: number;
  url?: string;
  error?: string;
}

export const initialWatchdogState = (): WatchdogState => ({ unhealthy: 0, down: 0, downAlerted: false, lastErrorAlert: {} });

const CRASH_EVENTS = ["uncaught_exception", "unhandled_rejection"];

function gatherRuns(prev: RunEvidence | undefined, obs: WatchdogObservation): RunEvidence {
  const runs: RunEvidence = { ...prev, starts: [...(prev?.starts ?? [])] };
  const latest = (a: number | undefined, b: number) => Math.max(a ?? b, b);
  for (const r of obs.logRecords) {
    const at = Date.parse(String(r.time));
    if (CRASH_EVENTS.includes(String(r.event))) runs.crashedAt = latest(runs.crashedAt, Number.isNaN(at) ? obs.now : at);
    if (Number.isNaN(at)) continue;
    if (r.event === "shutdown") runs.stoppedAt = latest(runs.stoppedAt, at);
    if (r.event === "engine_started" && !runs.starts.includes(at)) runs.starts.push(at);
  }
  // A running container's exit code is 0, so this is one that ended badly (or waits for Docker to start it again).
  if (obs.container.exists && (obs.container.exitCode !== 0 || obs.container.oomKilled)) runs.crashedAt = latest(runs.crashedAt, obs.now);
  return runs;
}

/**
 * SYS-platform-beta/watchdog-alert-host-and-reboot: why the engine started again, when that is certainly no crash; null
 * (so it is reported) when anything points to a crash or the evidence is missing. The last run seen must have ended in an
 * orderly stop or with the machine's restart, and this start must be the only one since. Docker sets its restart count
 * back to 0 for a start by hand or at boot, so any count means the engine also died on its own since then.
 */
export function explainStart(prevStartedAt: string, c: ContainerObservation, runs: RunEvidence, bootedAt: number | undefined): string | null {
  const before = Date.parse(prevStartedAt);
  const start = Date.parse(c.startedAt);
  if (Number.isNaN(before) || Number.isNaN(start) || c.restartCount !== 0 || c.oomKilled || c.exitCode !== 0) return null;
  if (runs.crashedAt !== undefined && runs.crashedAt > before) return null;
  const starts = runs.starts.filter((t) => t > before && t < start);
  // The last run's own record is one; a second is a run no pass saw, and nothing says how the one before it ended.
  if (starts.length > 1) return null;
  const endedLastRun = (t: number | undefined): t is number => t !== undefined && t > before && t < start && starts.every((s) => s < t);
  if (endedLastRun(runs.stoppedAt)) return `after an orderly stop at ${new Date(runs.stoppedAt).toISOString()}`;
  if (endedLastRun(bootedAt)) return `after the computer restarted at ${new Date(bootedAt).toISOString()}`;
  return null;
}

/** The computer's name for an alert's signature. `HOSTNAME` is a shell variable that launchd, systemd and Windows don't set, so it comes from the OS. */
export const hostLabel = (hostname: string, platform: string): string => {
  const os = ({ darwin: "macOS", linux: "Linux", win32: "Windows" } as Record<string, string>)[platform] ?? platform;
  return `${hostname.trim() || "a computer with no name"} (${os})`;
};

export function watchdogPass(prev: WatchdogState, obs: WatchdogObservation, cfg = DEFAULT_WATCHDOG_CONFIG): { state: WatchdogState; actions: WatchdogAction[] } {
  const state: WatchdogState = {
    ...prev, lastErrorAlert: { ...prev.lastErrorAlert }, pending: [...(prev.pending ?? [])], openAlerts: { ...prev.openAlerts }, lastPassAt: obs.now,
  };
  const actions: WatchdogAction[] = [];
  const c = obs.container;
  const runs = gatherRuns(prev.runs, obs);
  // Records from before the start now on file belong to a run that is settled.
  const settled = c.exists ? Date.parse(c.startedAt) : NaN;
  state.runs = Number.isNaN(settled) ? runs : { ...runs, starts: runs.starts.filter((t) => t > settled) };
  if (obs.maintenance) {
    // Silent, but keep the baseline: a planned restart must not read as a crash on the first pass after.
    if (c.exists) {
      state.startedAt = c.startedAt;
      state.restartCount = c.restartCount;
    }
    state.unhealthy = 0;
    state.down = 0;
    state.selfRestartAt = undefined;
    if (obs.maintenanceReleaseOnStart) {
      const stale = obs.maintenanceSince !== undefined && obs.now - obs.maintenanceSince > cfg.releaseOnStartMaxMs;
      // Running: the baseline above is the new start, so the next pass sees no move. Never came up: report it as down.
      if ((c.exists && c.running) || stale) actions.push({ kind: "clear_maintenance" });
    }
    return { state, actions };
  }
  // A restart that never produced a new start (docker failed) must not mute crash reports and restarts for good.
  if (state.selfRestartAt !== undefined && obs.now - state.selfRestartAt > 10 * 60_000) state.selfRestartAt = undefined;
  if (state.plannedRestartAt !== undefined && obs.now - state.plannedRestartAt > 10 * 60_000) state.plannedRestartAt = undefined;
  // Seen before the start moves (the record can land a pass ahead of the new start) or in the same pass.
  if (obs.logRecords.some((r) => r.event === "planned_restart")) state.plannedRestartAt = obs.now;

  if (c.exists && state.startedAt !== undefined && c.startedAt !== state.startedAt && c.running) {
    const explained = explainStart(state.startedAt, c, runs, obs.bootedAt);
    if (state.selfRestartAt !== undefined || state.plannedRestartAt !== undefined) {
      // Ours or the operator's timed restart.
    } else if (explained) {
      actions.push({ kind: "note", text: `engine started again ${explained}; no alert` });
    } else {
      actions.push({
        kind: "alert", key: "engine_restarted", withLogTail: true,
        // A running container's ExitCode is reset to 0 by the restart, so the cause is in the log tail, not the title.
        title: `Engine restarted (Docker restart ${c.restartCount}${c.oomKilled ? ", OOM-killed" : ""})`,
        body: `The engine container started again at ${c.startedAt} (previous start ${state.startedAt}) and nothing shows an orderly stop or a restart of the computer: a crash, an OOM kill or a manual restart.${c.oomKilled ? " The kernel OOM-killed it." : ""} The crash record (\`uncaught_exception\` / \`unhandled_rejection\`), if any, is in the log tail.`,
      });
    }
    state.selfRestartAt = undefined;
    state.plannedRestartAt = undefined;
  }
  if (c.exists) {
    state.startedAt = c.startedAt;
    state.restartCount = c.restartCount;
  }

  if (c.exists && c.running && c.health === "unhealthy") {
    state.unhealthy++;
    if (state.unhealthy >= cfg.unhealthyPasses && state.selfRestartAt === undefined) {
      actions.push({ kind: "restart" });
      actions.push({
        kind: "alert", key: "engine_unhealthy", withLogTail: true,
        title: "Engine unhealthy: restarted by the watchdog",
        body: `/healthz failed for ${state.unhealthy} watchdog passes (the loop is stale or stopped, or the process does not answer). The watchdog restarted the engine.`,
      });
      state.selfRestartAt = obs.now;
      state.unhealthy = 0;
    }
  } else {
    state.unhealthy = 0;
    if (c.exists && c.running && c.health === "healthy") resolveCondition(state, actions, "engine_unhealthy", obs.now, "The engine is healthy again");
  }

  if (!c.exists || !c.running) {
    state.down++;
    if (state.down >= cfg.downPasses && !state.downAlerted) {
      actions.push({
        kind: "alert", key: "engine_down", withLogTail: c.exists,
        title: "Engine down",
        body: c.exists
          ? `The engine container has not been running for ${state.down} passes (exit code ${c.exitCode}${c.oomKilled ? ", OOM-killed" : ""}). Docker did not bring it back.`
          : `No engine container for ${state.down} passes: the stack is not up.`,
      });
      state.downAlerted = true;
    }
  } else {
    state.down = 0;
    state.downAlerted = false;
    resolveCondition(state, actions, "engine_down", obs.now, "The engine is running again");
  }

  // SYS-platform-beta/beta-daily-restart-tick-alert: the engine's own slow-tick record opens one issue; tick_ok closes it.
  for (const r of obs.logRecords) {
    if (r.event === "tick_slow") {
      actions.push({
        kind: "alert", key: "tick_slow", withLogTail: false,
        title: `Server ticks running slow (p99 ${Number(r.p99Ms)} ms)`,
        body: `The 5-minute p99 of the server's tick time reached ${Number(r.p99Ms)} ms (alert limit ${Number(r.limitMs)} ms, ${Number(r.players)} players online). Players may notice lag. Tick time is known to grow with uptime (SYS-platform-beta/vps-tick-ms-150-bots); a restart brings it back down, and the daily restart (Game settings, Daily Restart Time) is the stopgap. The alert closes itself once ticks have stayed under the limit for 5 minutes.`,
      });
    } else if (r.event === "tick_ok") {
      resolveCondition(state, actions, "tick_slow", obs.now, "Tick time is back under the limit");
    }
  }

  const byEvent = new Map<string, Array<Record<string, unknown>>>();
  for (const r of obs.logRecords) {
    if (r.level !== "error") continue;
    const ev = String(r.event ?? "unknown");
    byEvent.set(ev, [...(byEvent.get(ev) ?? []), r]);
  }
  for (const [ev, recs] of byEvent) {
    const last = state.lastErrorAlert[ev];
    if (last !== undefined && obs.now - last < cfg.errorCooldownMs) continue;
    state.lastErrorAlert[ev] = obs.now;
    actions.push({
      kind: "alert", key: `error:${ev}`, withLogTail: false,
      title: `Engine error: ${ev} (${recs.length}x)`,
      body: `${recs.length} \`${ev}\` error record(s) since the last pass. Further ones are not reported for ${Math.round(cfg.errorCooldownMs / 3600_000)} h.\n\nFirst record:\n\n\`\`\`json\n${JSON.stringify(redactRecord(recs[0]), null, 2).slice(0, 6000)}\n\`\`\``,
    });
  }

  // Re-send what GitHub refused, at most every alertRetryMs; a key decided again this pass goes out once (fresh text).
  const fresh = new Set(actions.filter((a) => a.kind === "alert" || a.kind === "resolve").map((a) => `${a.kind}:${(a as AlertOp).key}`));
  for (const p of state.pending ?? []) {
    if (fresh.has(`${p.kind}:${p.key}`) || obs.now - p.lastTryAt < cfg.alertRetryMs) continue;
    const { tries: _t, firstAt: _f, lastTryAt: _l, error: _e, ...op } = p;
    actions.push({ ...op, retry: true } as AlertOp | ResolveOp);
  }

  if (obs.publicHealthy) actions.push({ kind: "ping" });
  return { state, actions };
}

/** The condition behind a filed alert is over: comment and close it; one still unfiled is closed as soon as it is filed. */
function resolveCondition(state: WatchdogState, actions: WatchdogAction[], key: string, now: number, what: string): void {
  const note = `${what} (seen ${new Date(now).toISOString()}).`;
  const open = state.openAlerts?.[key];
  if (open) {
    delete state.openAlerts![key];
    actions.push({ kind: "resolve", key, number: open.number, title: open.title, comment: `${note} Closed by the watchdog.` });
    return;
  }
  const p = state.pending?.find((x) => x.kind === "alert" && x.key === key) as (AlertOp & PendingOp) | undefined;
  if (p && !p.closeAfter) {
    p.body += `\n\n${note}`;
    p.closeAfter = true;
  }
}

/**
 * Fold the CLI's send results into the state: a refused alert or close is kept for a retry (gap 30), a filed condition
 * alert is remembered so its recovery can close it (gap 31), and the console's tile gets the last alert (gap 32).
 */
export function recordAlertResults(prev: WatchdogState, results: AlertResult[], now: number): WatchdogState {
  const state: WatchdogState = { ...prev, pending: [...(prev.pending ?? [])], openAlerts: { ...prev.openAlerts } };
  const same = (p: PendingOp, op: AlertOp | ResolveOp) => p.kind === op.kind && p.key === op.key;
  for (const r of results) {
    const { retry: _r, ...op } = r.op;
    const i = state.pending!.findIndex((p) => same(p, op));
    const was = i >= 0 ? state.pending![i] : undefined;
    if (r.ok || r.notConfigured) {
      if (i >= 0) state.pending!.splice(i, 1);
      if (op.kind === "alert") {
        state.lastAlert = r.ok ? { title: op.title, at: now, url: r.url } : { title: op.title, at: now, error: r.error ?? "not sent: no GitHub repository or key is set" };
        if (r.ok && !op.closeAfter && r.number !== undefined && (CONDITION_ALERTS as readonly string[]).includes(op.key)) {
          state.openAlerts![op.key] = { number: r.number, url: r.url ?? "", title: op.title, at: now };
        }
      }
      continue;
    }
    // An alert's body already carries the log tail, so a retry does not add another.
    const base = op.kind === "alert" ? { ...op, withLogTail: false } : op;
    const kept = { ...base, tries: (was?.tries ?? 0) + 1, firstAt: was?.firstAt ?? now, lastTryAt: now, error: r.error ?? "failed" } as PendingOp;
    if (i >= 0) state.pending![i] = kept;
    else state.pending!.push(kept);
    if (op.kind === "alert") state.lastAlert = { title: op.title, at: now, error: kept.error };
  }
  // Bounded: one entry per key already; drop the oldest past 20.
  if (state.pending!.length > 20) state.pending = state.pending!.slice(-20);
  return state;
}

/**
 * Fields that name a person (platform-beta.md "Log fields"): replaced before anything leaves the host, so an `[ops]`
 * issue carries events, counts, times and stacks but no IP, account, character, invite code or error text echoing input.
 */
export const PERSONAL_LOG_FIELDS = ["ip", "account", "player", "invite", "arg", "reason", "text"] as const;

export function redactRecord(r: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...r };
  for (const k of PERSONAL_LOG_FIELDS) if (k in out && out[k] !== undefined) out[k] = "[redacted]";
  return out;
}

/** A `docker logs` tail with every JSON record redacted; console banners (no personal data) kept as they are. */
export function redactLogText(text: string): string {
  return text
    .split("\n")
    .map((line) => {
      const i = line.indexOf("{");
      if (i < 0) return line;
      try {
        const v = JSON.parse(line.slice(i)) as unknown;
        if (v && typeof v === "object" && !Array.isArray(v)) return line.slice(0, i) + JSON.stringify(redactRecord(v as Record<string, unknown>));
      } catch {
        // not a record: drop it, it may be a fragment of one
        return "[unparsed line dropped]";
      }
      return line;
    })
    .join("\n");
}

/** Parse `docker logs` output: one JSON object per line; anything else (console banners) is dropped. */
export function parseLogLines(text: string): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const line of text.split("\n")) {
    const i = line.indexOf("{");
    if (i < 0) continue;
    try {
      const v = JSON.parse(line.slice(i)) as unknown;
      if (v && typeof v === "object" && !Array.isArray(v)) out.push(v as Record<string, unknown>);
    } catch {
      // not a structured record
    }
  }
  return out;
}

/** `docker inspect` State JSON -> the observation's container part. */
export function parseContainerState(json: string | null): ContainerObservation {
  if (!json) return { exists: false, running: false, health: "none", startedAt: "", restartCount: 0, exitCode: 0, oomKilled: false };
  const s = JSON.parse(json) as { State?: Record<string, unknown>; RestartCount?: number };
  const st = (s.State ?? {}) as { Running?: boolean; StartedAt?: string; ExitCode?: number; OOMKilled?: boolean; Health?: { Status?: string } };
  return {
    exists: true,
    running: st.Running === true,
    health: st.Health?.Status ?? "none",
    startedAt: st.StartedAt ?? "",
    restartCount: s.RestartCount ?? 0,
    exitCode: st.ExitCode ?? 0,
    oomKilled: st.OOMKilled === true,
  };
}
