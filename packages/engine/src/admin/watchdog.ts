/**
 * Beta-host watchdog CLI (SYS-platform-beta/observability). Run once a minute by launchd (macOS), a systemd timer (Linux,
 * deploy/linux/install-watchdog.sh) or watchdogLoop.ts (Windows); each run is one `watchdogPass` (platform/watchdog.ts)
 * over the compose stack.
 *
 *   pnpm --filter @lazarus/engine watchdog             (one pass)
 *   pnpm --filter @lazarus/engine watchdog --dry-run   (print the actions; no restart, no issue, no ping)
 *
 * Env (deploy/watchdog.env.example): LAZARUSMUD_COMPOSE_DIR (the deploy/ directory), COMPOSE_PROJECT (lazarusmud),
 * WATCHDOG_STATE (state JSON; a `maintenance` file next to it silences the watchdog), PUBLIC_HEALTH_URL,
 * HEALTHCHECK_PING_URL, GITHUB_REPO + GITHUB_TOKEN (console-github-one-repo; a hand-set ALERT_GITHUB_* pair wins, then BUG_GITHUB_*).
 */
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { homedir, hostname, uptime } from "node:os";
import { fileURLToPath } from "node:url";
import { FALLBACK_PUSH_SUBJECT, pushFilePath, pushToAll, readPushFile } from "../platform/pushStore.js";
import {
  hostLabel, initialWatchdogState, MAINTENANCE_RELEASE_ON_START, parseContainerState, parseLogLines, recordAlertResults, redactLogText, watchdogPass,
  type AlertOp, type AlertResult, type ResolveOp, type WatchdogAction, type WatchdogObservation, type WatchdogState,
} from "../platform/watchdog.js";

const env = process.env;
const DRY = process.argv.includes("--dry-run");
const COMPOSE_DIR = resolve(env.LAZARUSMUD_COMPOSE_DIR ?? join(dirname(fileURLToPath(import.meta.url)), "../../../../deploy"));
const PROJECT = env.COMPOSE_PROJECT ?? "lazarusmud";
const STATE_FILE = resolve(env.WATCHDOG_STATE ?? join(homedir(), ".lazarusmud", "watchdog-state.json"));
const MAINTENANCE = join(dirname(STATE_FILE), "maintenance");
// `||`, not `??`: the env template ships these keys blank, and a blank key means unset.
const PUBLIC_HEALTH_URL = env.PUBLIC_HEALTH_URL || "http://127.0.0.1:3480/healthz";
const PING_URL = env.HEALTHCHECK_PING_URL || undefined;
const REPO = env.ALERT_GITHUB_REPO || env.GITHUB_REPO || env.BUG_GITHUB_REPO;
const TOKEN = env.ALERT_GITHUB_TOKEN || env.GITHUB_TOKEN || env.BUG_GITHUB_TOKEN;

function run(cmd: string, args: string[]): Promise<{ code: number; out: string }> {
  return new Promise((res) => {
    execFile(cmd, args, { cwd: COMPOSE_DIR, maxBuffer: 32 * 1024 * 1024, timeout: 120_000 }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as { code?: unknown }).code === "number" ? (err as { code: number }).code : 1) : 0;
      res({ code, out: `${stdout}${code ? stderr : ""}` });
    });
  });
}
const compose = (...args: string[]) => run("docker", ["compose", "-p", PROJECT, ...args]);

async function containerId(): Promise<string | null> {
  const r = await compose("ps", "-a", "-q", "engine");
  const id = r.out.trim().split("\n")[0];
  return r.code === 0 && id ? id : null;
}

async function fetchOk(url: string, timeoutMs = 10_000): Promise<boolean> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: "manual" });
    return res.status === 200;
  } catch {
    return false;
  }
}

const ghHeaders = () => ({ Accept: "application/vnd.github+json", Authorization: `Bearer ${TOKEN}`, "X-GitHub-Api-Version": "2022-11-28", "Content-Type": "application/json" });
/** A plain-English reason for the console: what GitHub said, and where to fix it (s339; Server › Settings, console-settings). */
const httpReason = (status: number) =>
  status === 401 || status === 403 ? `GitHub refused the key (HTTP ${status}); replace the alerts token on the Alerts and uptime card in the console (Server › Settings › Integrations)`
    : status === 404 ? "GitHub could not find the repository (HTTP 404); check the alerts repository on the Alerts and uptime card in the console (Server › Settings › Integrations)" : `GitHub answered HTTP ${status}`;

async function gh(path: string, method: string, payload: unknown): Promise<{ ok: boolean; json?: Record<string, unknown>; error?: string }> {
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}${path}`, { method, headers: ghHeaders(), body: JSON.stringify(payload), signal: AbortSignal.timeout(20_000) });
    if (!res.ok) return { ok: false, error: httpReason(res.status) };
    return { ok: true, json: (await res.json()) as Record<string, unknown> };
  } catch (err) {
    return { ok: false, error: `GitHub could not be reached (${String(err).slice(0, 120)})` };
  }
}

async function openIssue(op: AlertOp, body: string): Promise<AlertResult> {
  const sent = { ...op, body };
  if (!REPO || !TOKEN) return { op: sent, ok: false, notConfigured: true };
  const r = await gh("/issues", "POST", { title: `[ops] ${op.title}`, body, labels: ["ops-alert"] });
  if (!r.ok) return { op: sent, ok: false, error: r.error };
  const number = typeof r.json?.number === "number" ? r.json.number : undefined;
  const url = typeof r.json?.html_url === "string" ? r.json.html_url : undefined;
  // The condition ended before the alert got through: file it for the record, closed.
  if (op.closeAfter && number !== undefined) await gh(`/issues/${number}`, "PATCH", { state: "closed" });
  return { op: sent, ok: true, number, url };
}

async function resolveIssue(op: ResolveOp): Promise<AlertResult> {
  if (!REPO || !TOKEN) return { op, ok: false, notConfigured: true };
  const c = await gh(`/issues/${op.number}/comments`, "POST", { body: op.comment });
  if (!c.ok) return { op, ok: false, error: c.error };
  const r = await gh(`/issues/${op.number}`, "PATCH", { state: "closed" });
  // Commented but not closed: retrying would comment twice; leave it for the owner, who sees it open.
  return r.ok ? { op, ok: true } : { op, ok: true, error: r.error };
}

function loadState(): WatchdogState & { logSince?: string } {
  try {
    return { ...initialWatchdogState(), ...(JSON.parse(readFileSync(STATE_FILE, "utf8")) as WatchdogState) };
  } catch {
    return initialWatchdogState();
  }
}

async function main(): Promise<void> {
  const prev = loadState();
  const now = Date.now();
  const id = await containerId();
  const inspect = id ? await run("docker", ["inspect", "--format", "{{json .}}", id]) : null;
  const container = parseContainerState(inspect && inspect.code === 0 ? inspect.out.trim() : null);
  // Logs since the last pass that found the container (the first pass looks back 2 minutes): while Docker is down with the
  // computer, the engine's `shutdown` record waits to be read.
  const since = prev.logSince ?? new Date(now - 120_000).toISOString();
  const logs = id ? await run("docker", ["logs", "--since", since, id]) : { code: 0, out: "" };
  const obs: WatchdogObservation = {
    now,
    ...maintenanceFlag(),
    container,
    logRecords: parseLogLines(logs.out),
    publicHealthy: await fetchOk(PUBLIC_HEALTH_URL),
    bootedAt: now - uptime() * 1000,
  };
  const { state: decided, actions } = watchdogPass(prev, obs);
  const done: string[] = [];
  const results: AlertResult[] = [];
  for (const a of actions) {
    const r = await perform(a, id);
    done.push(r.line);
    if (r.result) results.push(r.result);
  }
  const state = recordAlertResults(decided, results, now);
  if (!DRY) {
    mkdirSync(dirname(STATE_FILE), { recursive: true });
    writeFileSync(STATE_FILE, JSON.stringify({ ...state, logSince: id ? new Date(now).toISOString() : since }, null, 2));
  }
  console.log(JSON.stringify({ event: "watchdog_pass", time: new Date(now).toISOString(), dryRun: DRY, container, publicHealthy: obs.publicHealthy, errors: obs.logRecords.filter((r) => r.level === "error").length, actions: done }));
}

/** The `maintenance` flag: present, left by a console Start (cleared once the engine runs), and since when. */
function maintenanceFlag(): Pick<WatchdogObservation, "maintenance" | "maintenanceReleaseOnStart" | "maintenanceSince"> {
  if (!existsSync(MAINTENANCE)) return { maintenance: false };
  try {
    const text = readFileSync(MAINTENANCE, "utf8");
    return { maintenance: true, maintenanceReleaseOnStart: text.startsWith(MAINTENANCE_RELEASE_ON_START), maintenanceSince: statSync(MAINTENANCE).mtimeMs };
  } catch {
    return { maintenance: true };
  }
}

/**
 * SYS-platform-beta/console-pwa-push: the sysop's phones hear engine down / restarted / back from the watchdog itself,
 * since the engine (and the console) may be down. Reads push.json next to the state file; the console owns writing it.
 */
async function phonePush(title: string, body: string): Promise<string> {
  const f = readPushFile(pushFilePath(dirname(STATE_FILE)));
  if (!f || !f.devices.length || !f.events.watchdog) return "";
  if (DRY) return `; push (dry run) to ${f.devices.length}`;
  const r = await pushToAll(f, "watchdog", { title, body: body.split("\n")[0]!.slice(0, 200), card: "/overview" }, f.subject ?? FALLBACK_PUSH_SUBJECT);
  return `; pushed to ${r.sent}${r.failed ? `, ${r.failed} failed` : ""}`;
}

async function perform(a: WatchdogAction, id: string | null): Promise<{ line: string; result?: AlertResult }> {
  if (a.kind === "ping") {
    if (!PING_URL) return { line: "ping skipped (no HEALTHCHECK_PING_URL)" };
    return { line: DRY ? "ping (dry run)" : `ping ${(await fetchOk(PING_URL)) ? "ok" : "failed"}` };
  }
  if (a.kind === "note") return { line: a.text };
  if (a.kind === "restart") {
    if (DRY) return { line: "restart (dry run)" };
    const r = await compose("restart", "engine");
    return { line: `restart exit ${r.code}` };
  }
  if (a.kind === "clear_maintenance") {
    if (DRY) return { line: "clear maintenance (dry run)" };
    rmSync(MAINTENANCE, { force: true });
    return { line: "maintenance cleared (engine started from the console)" };
  }
  if (a.kind === "resolve") {
    if (DRY) return { line: `resolve (dry run): #${a.number} ${a.comment}` };
    const r = await resolveIssue(a);
    const pushed = a.retry ? "" : await phonePush(`Back: ${a.title}`, a.comment);
    return { line: `resolve ${a.key} #${a.number}: ${r.ok ? (r.error ? `commented, not closed (${r.error})` : "closed") : r.error ?? "not configured"}${pushed}`, result: r };
  }
  if (a.retry) {
    if (DRY) return { line: `alert retry (dry run): ${a.title}` };
    const r = await openIssue(a, a.body);
    return { line: `alert ${a.key} (retry): ${r.url ?? r.error ?? "not configured"}`, result: r };
  }
  let body = a.body;
  if (a.withLogTail && id) {
    const tail = await run("docker", ["logs", "--tail", "80", id]);
    body += `\n\nLast 80 log lines (personal fields redacted; the full log stays on the host):\n\n\`\`\`\n${redactLogText(tail.out).slice(-20000)}\n\`\`\``;
  }
  body += `\n\n(watchdog on ${hostLabel(hostname(), process.platform)}, ${new Date().toISOString()})`;
  const pushed = await phonePush(a.title, a.body);
  if (DRY) return { line: `alert (dry run): ${a.title}${pushed}\n${body}` };
  const r = await openIssue(a, body);
  return { line: `alert ${a.key}: ${r.url ?? r.error ?? "not filed (GitHub alerts are not set up: the Alerts and uptime card in the console, Server › Settings › Integrations)"}${pushed}`, result: r };
}

main().catch((err: unknown) => {
  console.error(JSON.stringify({ event: "watchdog_failed", error: String(err) }));
  process.exitCode = 1;
});
