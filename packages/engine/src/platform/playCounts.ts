// SYS-platform-beta/editor-telemetry-map T1 (design mmud/docs/ideas/editor-experience.md §19, owner s691 Q5 B): how the live world
// is played, counted by the day for its builders. Host facts beside the world (ADR-0039 rule 5), not game state: nothing the
// game says or decides reads them.
//
// What is written, and nothing else: one row per (day, measure, bucket) with a count. A bucket holds only record ids: a room
// (`map/room`), a monster, an item, a text block's line. No account or character name, IP, typed text or session is ever a
// bucket or stored beside one (playCounts.test.ts proves it). Server bots and sandboxes never count (§19.1).
//
// Cost: every count is one Map increment behind an `enabled` test. The write is on its own timer, off the tick.
import Database from "better-sqlite3";
import { dirname, join } from "node:path";
import { logError } from "@lazarus/protocol/log";
import type { SettingsStore } from "../data/db/stores/settings.js";

export type PlayMeasure =
  | "visit" // a character entered a room: bucket `map/room`
  | "kill" // a monster died with a person's character sharing the kill: `map/room m<monster>`
  | "death" // a person's character died in a fight: `map/room m<monster>` (the striker) or `map/room other`
  | "pickup" // an item a person's character took from a room: `i<item> map/room`
  | "quest"; // a text block's line a person's character ran: `b<block> <part> <line>`

export const PLAY_MEASURES: readonly PlayMeasure[] = ["visit", "kill", "death", "pickup", "quest"];

/** A room as the editor names it (game-model `roomId`): the room number is the coordinates' x. */
export interface PlayRoom {
  map: number;
  x: number;
}

const roomOf = (r: PlayRoom): string => `${r.map}/${r.x}`;
const id = (n: number): boolean => Number.isInteger(n) && n >= 0 && n <= 0x7fffffff;
const okRoom = (r: PlayRoom): boolean => id(r.map) && id(r.x);

/** Every bucket's shape, by measure: digits, `/`, a letter tag and single spaces only. */
export const BUCKET_SHAPE: Readonly<Record<PlayMeasure, RegExp>> = {
  visit: /^\d+\/\d+$/,
  kill: /^\d+\/\d+ m\d+$/,
  death: /^\d+\/\d+ (m\d+|other)$/,
  pickup: /^i\d+ \d+\/\d+$/,
  quest: /^b\d+ \d+ \d+$/,
};

export interface PlayRow {
  measure: PlayMeasure;
  bucket: string;
  value: number;
}

const SEP = "\u0000";

export class PlayCounts {
  /** Off until `startPlayCounts` runs (the live game only); off, every call is one boolean test. */
  enabled = false;
  private counts = new Map<string, number>();

  private add(measure: PlayMeasure, bucket: string): void {
    const key = measure + SEP + bucket;
    this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
  }

  /** A person's character came into `room`. */
  visit(room: PlayRoom): void {
    if (!this.enabled || !okRoom(room)) return;
    this.add("visit", roomOf(room));
  }

  /** A monster of record `monster` died in `room`, a person's character sharing the kill. */
  kill(room: PlayRoom, monster: number): void {
    if (!this.enabled || !okRoom(room) || !id(monster)) return;
    this.add("kill", `${roomOf(room)} m${monster}`);
  }

  /** A person's character died in a fight in `room`; `monster` = the striker's record, undefined when no monster struck. */
  death(room: PlayRoom, monster: number | undefined): void {
    if (!this.enabled || !okRoom(room)) return;
    this.add("death", `${roomOf(room)} ${monster !== undefined && id(monster) ? `m${monster}` : "other"}`);
  }

  /** A person's character took an item of record `item` from `room`. */
  pickup(item: number, room: PlayRoom): void {
    if (!this.enabled || !okRoom(room) || !id(item)) return;
    this.add("pickup", `i${item} ${roomOf(room)}`);
  }

  /** A person's character ran line `line` of part `part` of text block `block`. */
  questLine(block: number, part: number, line: number): void {
    if (!this.enabled || !id(block) || !id(part) || !id(line)) return;
    this.add("quest", `b${block} ${part} ${line}`);
  }

  /** The counts since the last take; the tallies restart. */
  take(): PlayRow[] {
    const out: PlayRow[] = [];
    for (const [key, value] of this.counts) {
      const i = key.indexOf(SEP);
      out.push({ measure: key.slice(0, i) as PlayMeasure, bucket: key.slice(i + 1), value });
    }
    this.counts = new Map();
    return out;
  }
}

/** The process-wide tally every seam counts into. A sandbox worker's copy is never started, so it never counts. */
export const playCounts = new PlayCounts();

/** playcounts.db: beside a world's content.db, in its folder (ADR-0039 rule 5). */
export function playCountsPathFor(contentDb: string): string {
  return join(dirname(contentDb), "playcounts.db");
}

/** A day as `YYYY-MM-DD`. */
export const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** `ms`'s date in `zone` (an IANA name), `YYYY-MM-DD`. */
export function dayIn(ms: number, zone: string): string {
  try {
    // en-CA prints ISO order.
    return new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(ms);
  } catch {
    return new Date(ms).toISOString().slice(0, 10);
  }
}

export interface PlayCountsQuery {
  /** First and last day, inclusive (`YYYY-MM-DD`); absent = no bound. */
  from?: string;
  to?: string;
  measures?: readonly PlayMeasure[];
}

/** playcounts.db beside the live world's content.db: one table of daily counts, never pruned. */
export class PlayCountsStore {
  private readonly db: Database.Database;
  private readonly upsert: Database.Statement | null;

  constructor(path: string, readonly = false) {
    this.db = new Database(path, readonly ? { readonly: true, fileMustExist: true } : {});
    if (readonly) {
      this.upsert = null;
      return;
    }
    // No WAL: a small file, and no -wal sidecar to lose (capture-playbook §7).
    this.db.pragma("journal_mode = DELETE");
    this.db.exec(`CREATE TABLE IF NOT EXISTS daily (
      day TEXT NOT NULL, measure TEXT NOT NULL, bucket TEXT NOT NULL, value INTEGER NOT NULL,
      PRIMARY KEY (day, measure, bucket)) WITHOUT ROWID`);
    // Adds, so a day written in several parts sums rather than overwrites.
    this.upsert = this.db.prepare(
      `INSERT INTO daily (day, measure, bucket, value) VALUES (?, ?, ?, ?)
       ON CONFLICT (day, measure, bucket) DO UPDATE SET value = value + excluded.value`,
    );
  }

  /** Adds `rows` to `day`. A row whose bucket is not its measure's shape is dropped (it could only be a bug). */
  addDay(day: string, rows: readonly PlayRow[]): void {
    if (!this.upsert) throw new Error("playcounts store is read-only");
    if (!DAY.test(day)) throw new Error(`not a day: ${day}`);
    const upsert = this.upsert;
    this.db.transaction(() => {
      for (const r of rows) if (BUCKET_SHAPE[r.measure]?.test(r.bucket)) upsert.run(day, r.measure, r.bucket, r.value);
    })();
  }

  /** The summed counts over the query's days, per measure and bucket. */
  read(q: PlayCountsQuery = {}): PlayRow[] {
    const where: string[] = [];
    const args: string[] = [];
    if (q.from !== undefined) { where.push("day >= ?"); args.push(q.from); }
    if (q.to !== undefined) { where.push("day <= ?"); args.push(q.to); }
    if (q.measures && q.measures.length > 0) {
      where.push(`measure IN (${q.measures.map(() => "?").join(",")})`);
      args.push(...q.measures);
    }
    const sql = `SELECT measure, bucket, SUM(value) AS value FROM daily${where.length ? ` WHERE ${where.join(" AND ")}` : ""}
      GROUP BY measure, bucket ORDER BY measure, bucket`;
    return this.db.prepare(sql).all(...args) as PlayRow[];
  }

  /** The first and last day with any count; null when nothing was counted yet. */
  days(): { first: string; last: string } | null {
    const r = this.db.prepare("SELECT MIN(day) AS first, MAX(day) AS last FROM daily").get() as { first: string | null; last: string | null };
    return r.first && r.last ? { first: r.first, last: r.last } : null;
  }

  close(): void {
    this.db.close();
  }
}

/** The console's Play counts switch (Server › Settings › General): kept in the server settings, on unless turned off. */
export const PLAY_COUNTS_KEY = "console.playCounts";

/** Whether the saved switch is on (anything but "off"). */
export function playCountsOn(db: { settings: Pick<SettingsStore, "serverSettings"> }): boolean {
  return db.settings.serverSettings()[PLAY_COUNTS_KEY] !== "off";
}

export interface PlayCountsOptions {
  /** playcounts.db's path (beside the live world's content.db). */
  path: string;
  /** The console's time zone, read at each write (a sysop may change it). */
  zone: () => string;
  /** The console's Play counts switch, read at every check; absent = always on. */
  on?: () => boolean;
  /** Wall clock, epoch ms. */
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}

// cap: engineering (main s795f): a crash loses at most this much counting; each write is one small transaction
export const PLAY_WRITE_MS = 10 * 60_000;
// cap: engineering (main s795k): how soon the console's switch takes hold, and how close to midnight a day closes; one small settings read
export const PLAY_CHECK_MS = 60_000;

/**
 * Starts counting. Every PLAY_CHECK_MS the console's switch is read: off stops the counting and drops the unwritten tally
 * (nothing is kept while off); on starts it again. The tally is added to the day it was counted on every PLAY_WRITE_MS, and
 * at once when the day changes (so a count lands on its own day to within a check). The returned stop writes what is left.
 */
export function startPlayCounts(opts: PlayCountsOptions): () => void {
  const now = opts.now ?? (() => Date.now());
  const isOn = opts.on ?? (() => true);
  const setTimer = opts.setTimer ?? ((fn, ms) => { const t = setInterval(fn, ms); t.unref(); return t; });
  const clearTimer = opts.clearTimer ?? ((t) => clearInterval(t as ReturnType<typeof setInterval>));
  let store: PlayCountsStore;
  try {
    store = new PlayCountsStore(opts.path);
  } catch (err) {
    logError("playcounts_store_failed", err, { path: opts.path });
    return () => {};
  }
  let failures = 0;
  const zone = (): string => {
    try { return opts.zone(); } catch { return "UTC"; }
  };
  const readOn = (): boolean => {
    try { return isOn(); } catch { return playCounts.enabled; } // a failed read keeps the last state
  };
  let day = dayIn(now(), zone());
  let lastWrite = now();
  const write = (): void => {
    try {
      const rows = playCounts.take();
      if (rows.length > 0) store.addDay(day, rows);
    } catch (err) {
      failures++;
      if ((failures & (failures - 1)) === 0) logError("playcounts_write_failed", err, { failures });
    }
    day = dayIn(now(), zone());
    lastWrite = now();
  };
  const check = (): void => {
    if (!readOn()) {
      playCounts.enabled = false;
      playCounts.take();
      day = dayIn(now(), zone());
      return;
    }
    playCounts.enabled = true;
    if (now() - lastWrite >= PLAY_WRITE_MS || dayIn(now(), zone()) !== day) write();
  };
  playCounts.take();
  playCounts.enabled = readOn();
  const timer = setTimer(check, PLAY_CHECK_MS);
  return () => {
    clearTimer(timer);
    if (playCounts.enabled) write();
    playCounts.enabled = false;
    store.close();
  };
}
