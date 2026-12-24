// SYS-platform-beta/load-telemetry-counters (ADR-0030 decision 8, plan A1): anonymous hourly totals of how people play, so the
// bot mix can be fitted to them (A4). Host facts (ADR-0021), not game state.
//
// What is written, and nothing else: one row per (hour, measure, bucket) with a number. A bucket is drawn from a fixed
// vocabulary: a command handler's name (code, never the typed text), a class name, a level, a session-length band, a room
// size band, a room's key (only for a room two or more people share), or a constant. No account or character name, IP, chat or id is ever stored, hashed or not (loadTelemetry.test.ts proves it).
// Bot sessions and offline runs are not counted: the totals describe people at a keyboard, which is what the bots copy.
// Retention (owner s485): these totals are kept past the testing window, so the store never prunes.
//
// Cost: every count is one Map increment behind an `enabled` test (O(1); its key is one short string). The once-a-minute
// sample of who is in the game, the hourly write and the SQLite file are on their own timer, off the tick.
import Database from "better-sqlite3";
import { logError } from "@lazarus/protocol/log";
import { RUNNER_STOP_KEYS } from "@lazarus/protocol/runnerStops";

export type TelemetryMeasure =
  | "cmd" // a command run, by handler name; "speech" for a line said by its shortcut (`.`, a leading blank), "unknown" for a line whose first word is
  // no command (the game says it too)
  | "player_minutes" // sampled once a minute: bucket "online" (every human in the game) and "combat" (those fighting)
  | "class_minutes" // the same minute sample, by class name
  | "level_minutes" // the same minute sample, by level
  | "session_ends" // a character left the game, by session-length band
  | "session_minutes" // bucket "total": the summed length of those sessions, in minutes
  | "saves" // bucket "character": character saves written (event and periodic)
  // SYS-platform-beta/beta-telemetry-deaths-crowding (owner s571): the beta's numbers beside the soaks'.
  | "deaths" // a character died in a fight (not a suicide), by its level at death
  | "crowd_minutes" // the minute sample, by how many people share the room: person-minutes in a room of that size band
  | "room_minutes" // the minute sample, by room key, for a room two or more people share (one alone is not recorded)
  // SYS-platform-beta/test-telemetry-runner-stops (owner s658): why runs stop, and whether automation was running at a death.
  | "runner_stops" // a Travel / loop run stopped: bucket `tab:<key>` or `away:<key>` (runnerStops.ts keys, never prose)
  | "automation_deaths"; // a character died in a fight while a tab run or an away run was active, by its level at death

export const TELEMETRY_MEASURES: readonly TelemetryMeasure[] = [
  "cmd", "player_minutes", "class_minutes", "level_minutes", "session_ends", "session_minutes", "saves",
  "deaths", "crowd_minutes", "room_minutes", "runner_stops", "automation_deaths",
];

/** Room-size bands (people in one room, lower bound inclusive); the last is open. Matches the crowd bench's sizes. */
export const CROWD_BANDS: readonly [number, string][] = [
  [1, "1"], [2, "2"], [3, "3-5"], [6, "6-15"], [16, "16-30"], [31, "31-45"], [46, "46+"],
];

export function crowdBand(people: number): string {
  let band = CROWD_BANDS[0]![1];
  for (const [from, name] of CROWD_BANDS) if (people >= from) band = name;
  return band;
}

/** A room key as a bucket (`map:x,y,z`, templates.ts `roomKey`): digits, commas, a colon and a sign only. */
const ROOM_BUCKET = /^-?\d{1,6}:-?\d{1,9},-?\d{1,9},-?\d{1,9}$/;

/** Session-length bands in minutes (lower bound inclusive); the last is open. */
export const SESSION_BANDS: readonly [number, string][] = [
  [0, "0-5"], [5, "5-15"], [15, "15-30"], [30, "30-60"], [60, "60-120"], [120, "120-240"], [240, "240+"],
];

export function sessionBand(minutes: number): string {
  let band = SESSION_BANDS[0]![1];
  for (const [from, name] of SESSION_BANDS) if (minutes >= from) band = name;
  return band;
}

/** A handler name as a bucket: lower case, and only if it is a plain word (a handler name always is). */
const HANDLER_BUCKET = /^[a-z][a-z0-9_]{0,31}$/;

/** One sampled character: what the minute sample reads, nothing that names it. */
export interface TelemetrySample {
  className: string;
  level: number;
  inCombat: boolean;
  /** Its room's key (`roomKey`): only counted, by room, where two or more people share it. */
  room: string;
}

export interface TelemetryRow {
  measure: TelemetryMeasure;
  bucket: string;
  value: number;
}

const SEP = "\u0000";

const levelBucket = (level: number): string => String(Math.max(0, Math.floor(level)));

export class LoadTelemetry {
  /** Off until `startLoadTelemetry` runs; off, every call is one boolean test. */
  enabled = false;
  private counts = new Map<string, number>();

  private add(measure: TelemetryMeasure, bucket: string, by = 1): void {
    const key = measure + SEP + bucket;
    this.counts.set(key, (this.counts.get(key) ?? 0) + by);
  }

  /** A command a person ran: its handler's name (`null` = no command matched: speech or an unknown word). */
  command(handlerName: string | null, speech = false): void {
    if (!this.enabled) return;
    if (handlerName === null) return this.add("cmd", speech ? "speech" : "unknown");
    const name = handlerName.toLowerCase();
    this.add("cmd", HANDLER_BUCKET.test(name) ? name : "other");
  }

  /** The minute sample: everyone a person plays, one entry each. */
  sample(players: readonly TelemetrySample[]): void {
    if (!this.enabled) return;
    const inRoom = new Map<string, number>();
    for (const p of players) {
      this.add("player_minutes", "online");
      if (p.inCombat) this.add("player_minutes", "combat");
      this.add("class_minutes", p.className);
      this.add("level_minutes", levelBucket(p.level));
      inRoom.set(p.room, (inRoom.get(p.room) ?? 0) + 1);
    }
    for (const [room, people] of inRoom) {
      this.add("crowd_minutes", crowdBand(people), people);
      if (people >= 2 && ROOM_BUCKET.test(room)) this.add("room_minutes", room, people);
    }
  }

  /** A character a person played died in a fight (a suicide is not counted), at `level`. */
  died(level: number): void {
    if (!this.enabled) return;
    this.add("deaths", levelBucket(level));
  }

  /** A run stopped (`source` "tab" = the browser's runner, "away" = the offline autopilot) for a reason in `RUNNER_STOP_KEYS`. */
  runnerStopped(source: "tab" | "away", key: string): void {
    if (!this.enabled) return;
    this.add("runner_stops", `${source}:${(RUNNER_STOP_KEYS as readonly string[]).includes(key) ? key : "other"}`);
  }

  /** A person's character died in a fight while a tab run or an away run was active, at `level`. */
  diedAutomated(level: number): void {
    if (!this.enabled) return;
    this.add("automation_deaths", levelBucket(level));
  }

  /** A character a person played left the game after `ms` in it. */
  sessionEnded(ms: number): void {
    if (!this.enabled || !(ms >= 0)) return;
    const minutes = ms / 60_000;
    this.add("session_ends", sessionBand(minutes));
    this.add("session_minutes", "total", minutes);
  }

  /** A character save was written. */
  saved(): void {
    if (!this.enabled) return;
    this.add("saves", "character");
  }

  /** The totals since the last take; the tallies restart. */
  take(): TelemetryRow[] {
    const out: TelemetryRow[] = [];
    for (const [key, value] of this.counts) {
      const i = key.indexOf(SEP);
      out.push({ measure: key.slice(0, i) as TelemetryMeasure, bucket: key.slice(i + 1), value });
    }
    this.counts = new Map();
    return out;
  }
}

/** The process-wide counter every call site counts into. */
export const loadTelemetry = new LoadTelemetry();

/** telemetry.db: one table of hourly totals, never pruned (owner s485). */
export class TelemetryStore {
  private readonly db: Database.Database;
  private readonly upsert: Database.Statement;

  constructor(path: string) {
    this.db = new Database(path);
    // No WAL: a small file written once an hour, and no -wal sidecar to lose (capture-playbook §7).
    this.db.pragma("journal_mode = DELETE");
    this.db.exec(`CREATE TABLE IF NOT EXISTS hourly (
      hour INTEGER NOT NULL, measure TEXT NOT NULL, bucket TEXT NOT NULL, value REAL NOT NULL,
      PRIMARY KEY (hour, measure, bucket)) WITHOUT ROWID`);
    // Adds, so an hour written in two parts (a restart inside it) sums rather than overwrites.
    this.upsert = this.db.prepare(
      `INSERT INTO hourly (hour, measure, bucket, value) VALUES (?, ?, ?, ?)
       ON CONFLICT (hour, measure, bucket) DO UPDATE SET value = value + excluded.value`,
    );
  }

  /** `hourSec`: the hour's start, epoch seconds (aligned down to the hour). */
  addHour(hourSec: number, rows: readonly TelemetryRow[]): void {
    const hour = Math.floor(hourSec / 3600) * 3600;
    this.db.transaction(() => {
      for (const r of rows) this.upsert.run(hour, r.measure, r.bucket, r.value);
    })();
  }

  rows(): { hour: number; measure: string; bucket: string; value: number }[] {
    return this.db.prepare(`SELECT hour, measure, bucket, value FROM hourly ORDER BY hour, measure, bucket`).all() as never;
  }

  close(): void {
    this.db.close();
  }
}

export interface LoadTelemetryOptions {
  /** telemetry.db's path (beside the game database). */
  path: string;
  /** The characters people are playing right now (bots and offline runs left out by the caller). */
  sample: () => readonly TelemetrySample[];
  /** Wall clock, epoch ms. */
  now?: () => number;
  /** Timer seams for tests. */
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}

// cap: engineering time unit
const MINUTE_MS = 60_000;
// cap: engineering time unit
const HOUR_MS = 3_600_000;

/**
 * Starts counting: a sample at each minute boundary, the finished hour written at each hour boundary. The returned stop
 * function writes the hour so far (it adds to that hour's row when the next boot writes the rest) and stops counting.
 */
export function startLoadTelemetry(opts: LoadTelemetryOptions): () => void {
  const now = opts.now ?? (() => Date.now());
  const setTimer = opts.setTimer ?? ((fn, ms) => { const t = setTimeout(fn, ms); t.unref(); return t; });
  const clearTimer = opts.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
  let store: TelemetryStore;
  try {
    store = new TelemetryStore(opts.path);
  } catch (err) {
    logError("telemetry_store_failed", err, { path: opts.path });
    return () => {};
  }
  let failures = 0;
  const guard = (what: string, fn: () => void): void => {
    try {
      fn();
    } catch (err) {
      failures++;
      if ((failures & (failures - 1)) === 0) logError("telemetry_write_failed", err, { what, failures });
    }
  };
  const hourOf = (ms: number) => Math.floor(ms / HOUR_MS) * HOUR_MS;
  let hour = hourOf(now());
  const write = (): void => guard("hour", () => {
    const rows = loadTelemetry.take();
    if (rows.length > 0) store.addHour(hour / 1000, rows);
  });

  let timer: unknown;
  const tick = (): void => {
    const t = now();
    if (hourOf(t) !== hour) {
      write();
      hour = hourOf(t);
    }
    guard("sample", () => loadTelemetry.sample(opts.sample()));
    schedule();
  };
  // To the next minute boundary, measured afresh each time so the timer does not drift.
  const schedule = (): void => {
    timer = setTimer(tick, MINUTE_MS - (now() % MINUTE_MS) + 5);
  };

  loadTelemetry.take();
  loadTelemetry.enabled = true;
  schedule();
  return () => {
    clearTimer(timer);
    write();
    loadTelemetry.enabled = false;
    store.close();
  };
}
