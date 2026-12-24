// SYS-platform-beta/lag-meter (mmud/docs/ideas/server-metrics.md §4): each socket's WebSocket round trip, timed by a
// ping every LAG_PING_MS. Per-player numbers live in memory only, for the console's live table (never written to disk:
// beta privacy). The overall median and p95 go to metrics.db as gauges. Host plumbing (ADR-0021: no game effect).

export const LAG_PING_MS = 10_000; // cap: measured mmud/docs/ideas/vps-drop-heartbeat.md lag ping and heartbeat interval
/** How far back a player's "worst lately" looks. */
export const LAG_WINDOW_MS = 10 * 60_000; // cap: engineering look-back for worst lately
/** A player's last sample older than this no longer counts toward the overall median (a stalled socket). */
export const LAG_STALE_MS = 3 * LAG_PING_MS; // cap: derived 3 x LAG_PING_MS (packages/protocol/src/lagMeter.ts)

interface Sample { at: number; ms: number }

export interface PlayerLag {
  /** The newest round trip, ms. */
  lastMs: number;
  /** The worst round trip in the last 10 minutes, ms. */
  worstMs: number;
}

export interface LagSummary { median: number; p95: number; n: number }

/** Nearest-rank percentile of sorted values. */
export function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return NaN;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))]!;
}

export class LagMeter<K> {
  private readonly samples = new Map<K, Sample[]>();

  record(key: K, ms: number, nowMs: number): void {
    const list = this.samples.get(key) ?? [];
    list.push({ at: nowMs, ms });
    while (list.length && list[0]!.at < nowMs - LAG_WINDOW_MS) list.shift();
    this.samples.set(key, list);
  }

  forget(key: K): void {
    this.samples.delete(key);
  }

  /** A player's lag, or null before their first pong. */
  of(key: K, nowMs: number): PlayerLag | null {
    const list = this.samples.get(key)?.filter((s) => s.at >= nowMs - LAG_WINDOW_MS);
    const last = list?.[list.length - 1];
    if (!list || !last) return null;
    return { lastMs: Math.round(last.ms), worstMs: Math.round(Math.max(...list.map((s) => s.ms))) };
  }

  /** The median and p95 of everyone's newest round trip (fresh ones only), or null with nobody measured. */
  summary(nowMs: number): LagSummary | null {
    const latest: number[] = [];
    for (const list of this.samples.values()) {
      const last = list[list.length - 1];
      if (last && last.at >= nowMs - LAG_STALE_MS) latest.push(last.ms);
    }
    if (latest.length === 0) return null;
    latest.sort((a, b) => a - b);
    return { median: percentile(latest, 50), p95: percentile(latest, 95), n: latest.length };
  }
}
