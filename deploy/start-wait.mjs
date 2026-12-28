// SYS-platform-beta/update-progress-not-clock: the one wait the updater (step 7, going back) and the installer (step 7) share
// for "the game server is starting". It waits on progress, not on a clock: it fails only when the server crashed or
// restarted, when its map data build failed, when nothing has changed for 5 minutes, or after a 30-minute backstop.
// Fixed values, not console settings (owner, s608).

/**
 * How long nothing may change before the start counts as stuck, and the longest a start may take. They mirror the engine's
 * `platform/readyGate.ts` READY_GATE_STALL_MS / READY_GATE_BACKSTOP_MS, so the engine's gate opens (with a reason) before
 * the updater gives up on it.
 */
export const START_STALL_MS = 5 * 60_000;
export const START_BACKSTOP_MS = 30 * 60_000;
export const START_POLL_MS = 5_000;

/**
 * Poll `probe()` every `pollMs` until it says done. `probe` returns one of
 *   { done: true }
 *   { fail: "crashed" | "build-failed", detail?: string }   stop at once
 *   { signal: string, phase?: string }                      still waiting; a different `signal` than last time is progress
 * Resolves { ok: true } or { ok: false, why: "crashed" | "build-failed" | "stalled" | "backstop", detail, phase } where
 * `phase` is the last one the probe reported (the caller words its text by it). `now` and `sleep` are injectable.
 */
export async function waitForStart({ probe, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), stallMs = START_STALL_MS, backstopMs = START_BACKSTOP_MS, pollMs = START_POLL_MS }) {
  const began = now();
  let lastChange = began, lastSignal, phase;
  for (;;) {
    const r = await probe();
    if (r.done) return { ok: true };
    if (r.phase !== undefined) phase = r.phase;
    if (r.fail) return { ok: false, why: r.fail, detail: r.detail ?? "", phase };
    if (r.signal !== lastSignal) { lastSignal = r.signal; lastChange = now(); }
    if (now() - lastChange >= stallMs) return { ok: false, why: "stalled", detail: "", phase };
    if (now() - began >= backstopMs) return { ok: false, why: "backstop", detail: "", phase };
    await sleep(pollMs);
  }
}

/** What the sysop reads when the game server refused to start because another one holds players.db (engine platform/storeLock.ts). */
export const STORE_HELD = "another game server is using the same player database; stop that one first";

/**
 * Whether the game server's last word in `r` (a `compose logs` result) is that refusal, or that it still waits for the other server:
 * either way it never opened players.db. A line that it took the lock, goes without it or started ends that. A refusal is an error
 * line, so it comes on stderr while the others come on stdout: the lines' own times say which is newer (compose starts a refused
 * one again).
 */
export function storeRefused(r) {
  const KEPT_OUT = ["store_lock_waiting", "store_lock_refused"];
  let lastTime = "", lastEvent = "";
  for (const [, event, time] of `${r?.stdout ?? ""}\n${r?.stderr ?? ""}`.matchAll(/"event":"(store_lock_(?:waiting|refused|taken|unavailable)|engine_started)"[^\n]*?"time":"([^"]+)"/g)) if (time > lastTime) [lastTime, lastEvent] = [time, event];
  return KEPT_OUT.includes(lastEvent);
}

/**
 * The engine container's health, as `docker inspect -f '{{.State.Status}} {{.RestartCount}}'` prints it, from one poll to
 * the next: a crash (not running, or its restart count went up since the first look: compose may restart it by itself)
 * is `{ fail: "crashed" }`, else undefined. `seen` is the caller's own object that keeps the first restart count.
 * `logs()` gives the container's log (a `compose logs` result): a refused start says so there, and the detail is then STORE_HELD.
 */
export function crashCheck(raw, seen, logs = () => undefined) {
  const dead = containerCheck(raw, seen);
  return dead && storeRefused(logs()) ? { ...dead, detail: STORE_HELD } : dead;
}
function containerCheck(raw, seen) {
  const m = /^(\S+)\s+(\d+)\s*$/.exec(String(raw ?? "").trim());
  if (!m) return undefined; // not readable: no verdict (the stall rule still applies)
  const restarts = Number(m[2]);
  if (m[1] !== "running" && m[1] !== "restarting" && m[1] !== "created") return { fail: "crashed", detail: `the game server container is ${m[1]}` };
  if (m[1] === "restarting") return { fail: "crashed", detail: "the game server container keeps restarting" };
  seen.restarts ??= restarts;
  if (restarts > seen.restarts) return { fail: "crashed", detail: "the game server container restarted" };
  return undefined;
}
