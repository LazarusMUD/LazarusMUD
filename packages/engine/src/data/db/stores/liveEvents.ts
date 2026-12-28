/**
 * Live events and the console's event presets (`live_events`, `event_presets`), on PlayerDatabase's connection as
 * `db.events`. Moved verbatim from data/database.ts (SYS-platform-beta/split-server-and-database-files).
 */
import type Database from "better-sqlite3";
import type { Clock } from "../../../util/rng.js";
import type { EventPreset, LiveEvent } from "../../../world/liveEvents.js";
import type { EventSeries } from "../../../world/eventSeries.js";

export class LiveEventStore {
  constructor(private readonly db: Database.Database, private readonly clock: Clock) {}

  /** SYS-platform-beta/live-events: every kept event, oldest start first. */
  liveEvents(): LiveEvent[] {
    const rows = this.db.prepare("SELECT id, name, start_at, end_at, exp_mult, cash_mult, drop_mult, spawn_mult, regen_mult, series_id FROM live_events ORDER BY start_at, id").all() as
      { id: number; name: string; start_at: number; end_at: number; exp_mult: number; cash_mult: number; drop_mult: number; spawn_mult: number; regen_mult: number; series_id: number | null }[];
    return rows.map((r) => ({
      id: r.id, name: r.name, startAt: r.start_at, endAt: r.end_at, expMultiplier: r.exp_mult, cashMultiplier: r.cash_mult,
      dropMultiplier: r.drop_mult, spawnMultiplier: r.spawn_mult, regenMultiplier: r.regen_mult, seriesId: r.series_id,
    }));
  }

  /** Save a new event; returns its id. */
  addLiveEvent(e: Omit<LiveEvent, "id">): number {
    return Number(this.db.prepare("INSERT INTO live_events (name, start_at, end_at, exp_mult, cash_mult, drop_mult, spawn_mult, regen_mult, series_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(e.name, e.startAt, e.endAt, e.expMultiplier, e.cashMultiplier, e.dropMultiplier, e.spawnMultiplier, e.regenMultiplier, e.seriesId ?? null, this.clock.isoNow()).lastInsertRowid);
  }

  /** End an event early (its end becomes `endAt`). */
  setLiveEventEnd(id: number, endAt: number): void {
    this.db.prepare("UPDATE live_events SET end_at = ? WHERE id = ?").run(endAt, id);
  }

  /** Drop an event (a cancelled upcoming one, or an old one the boot prunes). */
  deleteLiveEvent(id: number): void {
    this.db.prepare("DELETE FROM live_events WHERE id = ?").run(id);
  }

  /** SYS-platform-beta/live-events-more-effects: the operator's saved event presets, by name. */
  eventPresets(): EventPreset[] {
    const rows = this.db.prepare("SELECT id, name, minutes, exp_mult, cash_mult, drop_mult, spawn_mult, regen_mult, repeat_days, start_minute FROM event_presets ORDER BY name COLLATE NOCASE, id").all() as
      { id: number; name: string; minutes: number; exp_mult: number; cash_mult: number; drop_mult: number; spawn_mult: number; regen_mult: number; repeat_days: number | null; start_minute: number | null }[];
    return rows.map((r) => ({
      id: r.id, name: r.name, minutes: r.minutes, expMultiplier: r.exp_mult, cashMultiplier: r.cash_mult,
      dropMultiplier: r.drop_mult, spawnMultiplier: r.spawn_mult, regenMultiplier: r.regen_mult,
      ...(r.repeat_days !== null && r.start_minute !== null ? { repeatDays: r.repeat_days, startMinute: r.start_minute } : {}),
    }));
  }

  /** Save a preset; one with the same name (any case) is replaced. Returns its id. */
  saveEventPreset(p: Omit<EventPreset, "id">): number {
    this.db.prepare(`INSERT INTO event_presets (name, minutes, exp_mult, cash_mult, drop_mult, spawn_mult, regen_mult, repeat_days, start_minute, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(name) DO UPDATE SET name = excluded.name, minutes = excluded.minutes, exp_mult = excluded.exp_mult,
        cash_mult = excluded.cash_mult, drop_mult = excluded.drop_mult, spawn_mult = excluded.spawn_mult, regen_mult = excluded.regen_mult,
        repeat_days = excluded.repeat_days, start_minute = excluded.start_minute`)
      .run(p.name, p.minutes, p.expMultiplier, p.cashMultiplier, p.dropMultiplier, p.spawnMultiplier, p.regenMultiplier, p.repeatDays ?? null, p.startMinute ?? null, this.clock.isoNow());
    return (this.db.prepare("SELECT id FROM event_presets WHERE name = ?").get(p.name) as { id: number }).id;
  }

  /** Delete a preset; false when there was none. */
  deleteEventPreset(id: number): boolean {
    return this.db.prepare("DELETE FROM event_presets WHERE id = ?").run(id).changes > 0;
  }

  /** Drop the events that ended before `beforeMs`; returns how many went. */
  pruneLiveEvents(beforeMs: number): number {
    return this.db.prepare("DELETE FROM live_events WHERE end_at < ?").run(beforeMs).changes;
  }

  /** SYS-platform-beta/console-events-recurring: every series, oldest first. */
  eventSeries(): EventSeries[] {
    const rows = this.db.prepare("SELECT id, name, days, start_minute, minutes, exp_mult, cash_mult, drop_mult, spawn_mult, regen_mult FROM event_series ORDER BY id").all() as
      { id: number; name: string; days: number; start_minute: number; minutes: number; exp_mult: number; cash_mult: number; drop_mult: number; spawn_mult: number; regen_mult: number }[];
    return rows.map((r) => ({
      id: r.id, name: r.name, days: r.days, startMinute: r.start_minute, minutes: r.minutes, expMultiplier: r.exp_mult, cashMultiplier: r.cash_mult,
      dropMultiplier: r.drop_mult, spawnMultiplier: r.spawn_mult, regenMultiplier: r.regen_mult,
    }));
  }

  /** Save a new series; returns its id. */
  addEventSeries(s: Omit<EventSeries, "id">): number {
    return Number(this.db.prepare("INSERT INTO event_series (name, days, start_minute, minutes, exp_mult, cash_mult, drop_mult, spawn_mult, regen_mult, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(s.name, s.days, s.startMinute, s.minutes, s.expMultiplier, s.cashMultiplier, s.dropMultiplier, s.spawnMultiplier, s.regenMultiplier, this.clock.isoNow()).lastInsertRowid);
  }

  /** Change a series (its later runs follow); false when there was none. */
  updateEventSeries(s: EventSeries): boolean {
    return this.db.prepare("UPDATE event_series SET name = ?, days = ?, start_minute = ?, minutes = ?, exp_mult = ?, cash_mult = ?, drop_mult = ?, spawn_mult = ?, regen_mult = ? WHERE id = ?")
      .run(s.name, s.days, s.startMinute, s.minutes, s.expMultiplier, s.cashMultiplier, s.dropMultiplier, s.spawnMultiplier, s.regenMultiplier, s.id).changes > 0;
  }

  /** Stop a series: it goes, and its kept runs become one-off events (a run left to finish, and the recent ones). */
  deleteEventSeries(id: number): boolean {
    this.db.prepare("UPDATE live_events SET series_id = NULL WHERE series_id = ?").run(id);
    return this.db.prepare("DELETE FROM event_series WHERE id = ?").run(id).changes > 0;
  }
}
