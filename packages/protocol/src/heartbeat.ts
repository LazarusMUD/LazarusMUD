// SYS-platform-beta/ws-app-heartbeat + ws-drop-diagnostics (mmud/docs/ideas/vps-drop-heartbeat.md). Host plumbing, no game
// effect (ADR-0021): a tiny app frame per signed-in socket so the browser can tell a dead link (a proxy reset the server never
// heard about) from a quiet one, and the client's drop report, cleaned before it is logged.
import type { ClientDropReport, ReplayPoint } from "./messages.js";

/** The beat frame, serialised once (protocol `BeatMessage`). */
export const BEAT_FRAME = JSON.stringify({ type: "beat" });
/** The beat that asks the page to answer (`BeatMessage.ask`, SYS-platform-beta/frozen-tab-locks-character). */
export const BEAT_ASK_FRAME = JSON.stringify({ type: "beat", ask: true });
/** The server's answer to a page's own beat (`BeatMessage.re`, SYS-platform-beta/ws-page-answered-beat). */
export const BEAT_ANSWER_FRAME = JSON.stringify({ type: "beat", re: true });

const KINDS = new Set(["silent", "close", "error", "stall"]);

/** A whole number in [0, max], or null when `v` is not a finite number. */
function bounded(v: unknown, max: number): number | null {
  return typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(0, Math.round(v))) : null;
}

/** The client's `resume.drop`, kept only when every field has the right shape (numbers clamped); anything else is null. */
export function cleanDropReport(raw: unknown): ClientDropReport | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.kind !== "string" || !KINDS.has(r.kind)) return null;
  const agoMs = bounded(r.agoMs, 24 * 3_600_000);
  const code = bounded(r.code, 4999);
  const attempts = bounded(r.attempts, 100);
  if (agoMs === null || code === null || attempts === null) return null;
  const out: ClientDropReport = { kind: r.kind as ClientDropReport["kind"], agoMs, code, attempts, hidden: r.hidden === true };
  // ws-drop-client-timeline: optional ages; a malformed one is left out, never a guess.
  for (const k of ["frameAgoMs", "viewAgoMs", "timerAgoMs"] as const) {
    const v = bounded(r[k], 24 * 3_600_000);
    if (v !== null) out[k] = v;
  }
  // reconnect-spinner-stuck-safari (s556): stalled tries and hidden parks, when the client counted any.
  for (const k of ["stalls", "parks"] as const) {
    const v = bounded(r[k], 100);
    if (v !== null && v > 0) out[k] = v;
  }
  return out;
}

/** SYS-platform-beta/ws-resume-replay-gap: the client's `resume.last` when well formed (a short id, a whole number); else null. */
export function cleanReplayPoint(raw: unknown): ReplayPoint | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.stream !== "string" || !/^[\w-]{1,32}$/.test(r.stream)) return null;
  if (typeof r.seq !== "number" || !Number.isSafeInteger(r.seq) || r.seq < 0) return null;
  return { stream: r.stream, seq: r.seq };
}
