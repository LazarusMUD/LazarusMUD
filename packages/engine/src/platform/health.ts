/**
 * Liveness for the watchdog and the uptime check (SYS-platform-beta/observability). `GET /healthz` on the engine's
 * port answers from `healthReport`: 200 while the game loop has stepped recently, 503 once it is stale or stopped.
 * A crashed process answers nothing and a blocked event loop answers too late; both count as down for the caller
 * (the compose healthcheck times out, the watchdog restarts). The route is public behind the tunnel (an Access bypass),
 * so the body is `{"ok":true}` or `{"ok":false}` and nothing else.
 */
export interface HealthInputs {
  /** Milliseconds since the loop last stepped (monotonic clock); Infinity before the first step. */
  msSinceStep: number;
  running: boolean;
}

/**
 * The public answer is ok/not-ok only (SYS-platform-beta/edge-healthz-minimal, audit s503): no build id, uptime or tick, which
 * would tell an outsider when the host restarted and what it runs. The console shows those from docker. `reason` stays on the
 * report for the engine's own use; it is not sent.
 */
export interface HealthReport {
  status: 200 | 503;
  reason?: "loop_stopped" | "loop_stale";
  body: { ok: boolean };
}

/** A 1 s loop that has not stepped for this long is wedged (the soak's worst late callback was well under 1 s). */
// cap: engineering loop-wedged threshold, soak's worst late callback is well under 1 s
export const DEFAULT_HEALTH_STALE_MS = 10_000;

export function healthReport(h: HealthInputs, staleMs = DEFAULT_HEALTH_STALE_MS): HealthReport {
  const reason = !h.running ? "loop_stopped" : h.msSinceStep > staleMs ? "loop_stale" : undefined;
  return { status: reason ? 503 : 200, ...(reason ? { reason } : {}), body: { ok: !reason } };
}
