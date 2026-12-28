// SYS-platform-beta/metrics-collect (mmud/docs/ideas/server-metrics.md §2): the engine's in-memory tallies for one 10 s window.
// Host facts only (ADR-0021): no character name and no typed text in any series. `metricsStore.ts` writes each window to
// metrics.db and downsamples it. Call sites count with the `metrics` singleton; it records nothing until the collector
// switches it on, so tests, harness runs and METRICS_DB=off pay one boolean test per event.

/** One series' statistics over a window. Counters: every field is the count and n is 1. */
export interface WindowStat {
  series: string;
  min: number;
  avg: number;
  max: number;
  p99: number;
  sum: number;
  n: number;
}

export type CommandFamily = "movement" | "combat" | "info" | "comms" | "shop" | "sysop" | "other";
export const COMMAND_FAMILIES: readonly CommandFamily[] = ["movement", "combat", "info", "comms", "shop", "sysop", "other"];

/** Counters written every window, zero included, so a chart shows a quiet hour as 0 rather than a gap. */
export const COUNTER_SERIES: readonly string[] = [
  "logins", "deaths", "levelups", "errors", "sockets_dropped", "sockets_closed", "gc_ms",
  "save_batches", "save_rows", "save_kb", // vps-engine-cpu-episodes: the save writer's load per window
  ...COMMAND_FAMILIES.map((f) => `cmd_${f}`),
];

// Handler names (CommandHandler.name, upper-cased) by family. Anything unlisted is "other".
const FAMILY_OF: Record<string, CommandFamily> = {};
const add = (family: CommandFamily, names: string): void => {
  for (const n of names.split(/\s+/)) if (n) FAMILY_OF[n] = family;
};
add("movement", "NORTH SOUTH EAST WEST NORTHEAST NORTHWEST SOUTHEAST SOUTHWEST UP DOWN SNEAK DRAG FOLLOW TRACK");
add("combat", "ATTACK BASH BACKSTAB SMASH KICK JUMPKICK PUNCH BEARHUG CAST INVOKE DISARM ROB HIDE BREAK AID");
add("info", "LOOK EXITS EXP HEALTH HELP INVENTORY MAP SPELLS STATUS STATLINE TOPTEN WHO WEALTH VERSION KEYS POWERS PROFILE "
  + "SEARCH APPRAISE READ BANKBOOK");
add("comms", "SAY BROADCAST BROADGANG GLOBAL PAGE TALK WHISPER ASK GREET WAVE BOW KISS POKE ACTION FEEDBACK PARTY INVITE "
  + "UNINVITE JOIN LEAVE DISBAND FORGIVE");
add("shop", "BUY SELL LIST DEPOSIT WITHDRAW STOCK UNSTOCK MARKUP TRAIN");
add("sysop", "SET PURGE DIRECT");

/** The family of a dispatched command, by its handler name; null (speech, an unknown word) is comms or other per `speech`. */
export function commandFamily(handlerName: string | null, speech = false): CommandFamily {
  if (handlerName === null) return speech ? "comms" : "other";
  return FAMILY_OF[handlerName.toUpperCase()] ?? "other";
}

function percentile(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)]!;
}

export class MetricsRecorder {
  private dists = new Map<string, number[]>();
  private counts = new Map<string, number>();
  /** Off until a collector starts (metricsCollector.ts); off, every call is a no-op. */
  enabled = false;

  /** A timed value (tick ms, save ms): the window keeps min / avg / max / p99. */
  observe(series: string, value: number): void {
    if (!this.enabled) return;
    const list = this.dists.get(series);
    if (list) list.push(value);
    else this.dists.set(series, [value]);
  }

  count(series: string, by = 1): void {
    if (!this.enabled) return;
    this.counts.set(series, (this.counts.get(series) ?? 0) + by);
  }

  /** A command a player ran (typed or replayed from the delay queue). */
  command(handlerName: string | null, speech = false): void {
    this.count(`cmd_${commandFamily(handlerName, speech)}`);
  }

  /** The window's statistics, counters first (all of COUNTER_SERIES, zeros included); the tallies restart. */
  flush(): WindowStat[] {
    const out: WindowStat[] = [];
    const counters = new Set([...COUNTER_SERIES, ...this.counts.keys()]);
    for (const series of counters) {
      const v = this.counts.get(series) ?? 0;
      out.push({ series, min: v, avg: v, max: v, p99: v, sum: v, n: 1 });
    }
    for (const [series, values] of this.dists) {
      if (values.length === 0) continue;
      const sorted = [...values].sort((a, b) => a - b);
      const sum = sorted.reduce((s, v) => s + v, 0);
      out.push({ series, min: sorted[0]!, avg: sum / sorted.length, max: sorted[sorted.length - 1]!, p99: percentile(sorted, 0.99), sum, n: sorted.length });
    }
    this.dists = new Map();
    this.counts = new Map();
    return out;
  }
}

/** SYS-platform-beta/perf-bench: a tick subsystem's series name (`sub_<name>_ms`, hyphens as underscores). */
export function subsystemSeries(name: string): string {
  return `sub_${name.replace(/[^A-Za-z0-9_]/g, "_")}_ms`;
}

/** The process-wide recorder every call site counts into. */
export const metrics = new MetricsRecorder();
