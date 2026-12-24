/**
 * The save queue (SYS-platform-beta/save-writer-background): a character's snapshot is taken on the tick thread and written
 * inline, or queued and handed to the save worker at the tick boundary; the read barrier waits for it. Moved verbatim from
 * data/database.ts (SYS-platform-beta/engine-database-ts-split); PlayerDatabase keeps the same methods and hands them here.
 */
import type Database from "better-sqlite3";
import { randomBytes } from "node:crypto";
import { logError } from "@lazarus/protocol/log";
import { metrics } from "@lazarus/protocol/metrics";
import type { Player } from "../../types/player.js";
import type { Clock } from "../../util/rng.js";
import { chatPrefsBits } from "../../player/chatPrefs.js";
import { stripLevelGatedGrants } from "../../player/stats.js";
import { loadTelemetry } from "../../platform/loadTelemetry.js";
import { InlineSaveWriter, WorkerSaveWriter, type SaveWriter, type SaveWriterKind } from "../saveWriter.js";
import { saveBatchSize, type PlayerSnapshot, type SaveBatch, type SaveFailure } from "../saveWrite.js";
import { prefColumns, statColumns, serializeItems, gangBits, serializeActiveSpells, serializeGrants } from "./playerRows.js";
import { immediateTx } from "./tx.js";

/** vps-engine-cpu-episodes: each batch's rows, bytes and visited-rooms bytes, counted per metrics window (only while metrics run). */
function countSaveBatch(batch: SaveBatch): void {
  if (!metrics.enabled) return;
  const z = saveBatchSize(batch);
  metrics.count("save_batches");
  metrics.count("save_rows", z.rows);
  metrics.count("save_kb", z.bytes / 1024);
  if (z.visitedBytes) metrics.count("save_visited_kb", z.visitedBytes / 1024);
}

export class SaveQueue {
  /** Where saves are written (SYS-platform-beta/save-writer-background): inline, or the save worker. */
  private writer: SaveWriter;
  private readonly inlineWriter: InlineSaveWriter;
  /** Snapshots waiting for the tick boundary (the worker writer only), oldest first, with their players. */
  private saveQueue: PlayerSnapshot[] = [];
  private saveQueuePlayers: Player[] = [];
  private saveSeq = 0;
  /** This open's save-batch identity (`save_batch_applied.run`): `seq` restarts at 1 on every open. A host fact, not game state. */
  private readonly saveRun = randomBytes(8).toString("hex");
  /** Submitted batches not yet reported written, by seq: their players, so a failed row is saved again (as before). */
  private inflight = new Map<number, { rows: PlayerSnapshot[]; players: Player[] }>();
  /** `savesOnDisk` callers, each waiting for every batch up to its seq to be reported written. */
  private diskWaiters: { seq: number; resolve: () => void }[] = [];
  /** Online backups running: batches are written on this connection meanwhile (another writer would restart the copy). */
  private backupsRunning = 0;

  /** `saveWriter: "worker"` with a file path writes on the save worker; anything else writes inline. */
  constructor(private readonly db: Database.Database, private readonly clock: Clock, path: string, opts: {
    saveWriter?: SaveWriterKind;
    saveWriterTest?: { testHooks?: boolean; flushTimeoutMs?: number };
  }) {
    this.inlineWriter = new InlineSaveWriter(this.db, this.batchDone);
    this.writer = opts.saveWriter === "worker" && path !== ":memory:" && path !== ""
      ? new WorkerSaveWriter({
        dbPath: path,
        inline: (batch) => this.inlineWriter.write(batch),
        onDone: this.batchDone,
        ...opts.saveWriterTest,
      })
      : this.inlineWriter;
  }

  /** One IMMEDIATE transaction on PlayerDatabase's connection (data/db/tx.ts). */
  private tx<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
    return immediateTx(this.db, fn);
  }

  /** An online backup runs: batches are written on this connection until it settles (another writer would restart the copy). */
  whileBackingUp<T>(run: () => Promise<T>): Promise<T> {
    this.backupsRunning++;
    return run().finally(() => {
      this.backupsRunning--;
    });
  }

  /** The save worker stops (PlayerDatabase.close, after the last flush). */
  closeWriter(): void {
    this.writer.close();
  }

  /**
   * The periodic save pass (server `save` subsystem). Inline: one transaction (one commit for the pass instead of one per
   * write; s483 bots-perf-bench measured the per-write commits as the tick's worst stall, under the old rollback journal
   * that synced each commit). With the save worker: each character's snapshot joins the queue, written at the tick boundary. Host pacing
   * (ADR-0015): the same rows end up written. A player whose save throws is reported to `onError` and the rest are still
   * saved (a row the worker fails is logged `save_failed` and marked dirty again).
   */
  savePlayers(players: Iterable<Player>, onError: (player: Player, err: unknown) => void): void {
    if (this.writer.batched && this.backupsRunning === 0) {
      for (const p of players) {
        try {
          this.savePlayer(p);
        } catch (err) {
          onError(p, err);
        }
      }
      return;
    }
    this.tx(() => {
      for (const p of players) {
        try {
          this.savePlayer(p);
        } catch (err) {
          onError(p, err);
        }
      }
    })();
  }

  /**
   * Save one character (SYS-persistence/event-saves and the save pass). The snapshot is taken now, on the tick thread, so the
   * sequence of row images is the one the requests made (the `exp_seq` trigger bumps in write order). The inline writer writes
   * it now (a failure throws, the character stays dirty); the save worker gets it at the tick boundary (`commitSaves`).
   */
  savePlayer(player: Player): void {
    const startedMs = performance.now(); // SYS-platform-beta/metrics-collect: save time (a host fact, not game state)
    let snap: PlayerSnapshot;
    const visitedWasDirty = !!player.visited?.dirty;
    try {
      snap = this.snapshotPlayer(player);
      if (!player.bot) loadTelemetry.saved(); // SYS-platform-beta/load-telemetry-counters: save churn, a count only
    } finally {
      metrics.observe("save_ms", performance.now() - startedMs);
    }
    if (this.writer.batched && this.backupsRunning === 0) {
      this.saveQueue.push(snap);
      this.saveQueuePlayers.push(player);
      return;
    }
    try {
      this.inlineWriter.writeOne(snap);
    } catch (err) {
      player.dirty = true;
      if (visitedWasDirty && player.visited) player.visited.dirty = true;
      throw err;
    }
  }

  /**
   * A save that is on disk when the call returns (the worker writer: queued, then the queue handed over and waited for; FIFO
   * holds, as it goes through the same queue). For an event save paired with another table's write in the same action (a
   * bank book, a gang record, a second player's row): that write is on disk at once, so the save must be too, or a crash
   * inside the tick would keep one without the other. Inline, the same as `savePlayer`. SYS-platform-beta/save-writer-background.
   */
  savePlayerNow(player: Player): void {
    this.savePlayer(player);
    if (this.writer.batched) this.flushSaves();
  }

  /**
   * The tick-boundary hook (GameLoop `afterStep`, src/index.ts): the queued snapshots go to the writer as one batch, written
   * as one transaction. A no-op with nothing queued or an inline writer.
   */
  commitSaves(): void {
    this.writer.watch();
    if (!this.saveQueue.length) return;
    const batch: SaveBatch = { run: this.saveRun, seq: ++this.saveSeq, rows: this.saveQueue };
    countSaveBatch(batch);
    const players = this.saveQueuePlayers;
    this.saveQueue = [];
    this.saveQueuePlayers = [];
    this.inflight.set(batch.seq, { rows: batch.rows, players });
    if (this.backupsRunning > 0) this.inlineWriter.submit(batch);
    else this.writer.submit(batch);
  }

  /**
   * The read barrier: every queued and submitted save is on disk when this returns (bounded wait; nothing pending returns at
   * once). Called before every read of a `players` / `player_visited` column the save writes, before every write to
   * `players` (the `exp_seq` triggers read the whole table; a narrower UPDATE must land after the whole-row images before
   * it), and before backup / close.
   */
  flushSaves(): void {
    this.commitSaves();
    this.writer.flush();
  }

  /**
   * The read barrier without the wait (SYS-platform-beta/editor-liveuse-saves-large-roster): commits the queued saves now and
   * settles once every batch submitted up to here is reported written, so another connection (the publish worker's) reads
   * them. The tick thread never blocks on it; a save worker that dies and restarts resends its batches, and they settle
   * this the same way.
   */
  savesOnDisk(): Promise<void> {
    this.commitSaves();
    const seq = this.saveSeq;
    if (!this.pendingThrough(seq)) return Promise.resolve();
    return new Promise((resolve) => this.diskWaiters.push({ seq, resolve }));
  }

  private pendingThrough(seq: number): boolean {
    for (const s of this.inflight.keys()) if (s <= seq) return true;
    return false;
  }

  /** Which writer is writing saves now ("inline" after the save worker's second death). */
  saveWriterKind(): SaveWriterKind {
    return this.writer.kind;
  }

  /** Tests only: the worker writer, for crash injection. */
  get workerWriterForTests(): WorkerSaveWriter | null {
    return this.writer instanceof WorkerSaveWriter ? this.writer : null;
  }

  /** A written batch's report (inline or the worker): log and re-dirty the rows that failed. */
  private readonly batchDone = (seq: number, failed: SaveFailure[], ms: number): void => {
    metrics.observe("save_batch_ms", ms);
    const sent = this.inflight.get(seq);
    this.inflight.delete(seq);
    if (this.diskWaiters.length) {
      const still = this.diskWaiters.filter((w) => this.pendingThrough(w.seq));
      for (const w of this.diskWaiters) if (!still.includes(w)) w.resolve();
      this.diskWaiters = still;
    }
    for (const f of failed) {
      logError("save_failed", new Error(f.error), { player: f.name });
      if (!sent) continue;
      sent.rows.forEach((r, i) => {
        if (r.id !== f.id) return;
        const p = sent.players[i];
        p.dirty = true; // saved again by the next pass, as a failed row always was
        if (r.visited && p.visited) p.visited.dirty = true;
      });
    }
  };

  /**
   * The character's saved image, taken now (the tick thread's half of a save). `_SAVE_PLAYER` zeroes
   * unqualified 0x20 / 0xba / 0xbb grants in the live record first (F-174). Clears the dirty flags it captured.
   */
  private snapshotPlayer(player: Player): PlayerSnapshot {
    stripLevelGatedGrants(player);
    const v = player.visited;
    const visited = v?.dirty && player.id > 0 ? { rooms: v.encode(), at: this.clock.isoNow() } : null;
    const row = {
      id: player.id,
      gender: player.gender,
      level: player.level,
      xp: player.xp,
      xp_split: player.xpSplit ?? null,
      xp_overflow: player.xpOverflow,
      ...statColumns(player),
      hp: player.hp,
      ma: player.ma,
      sp: player.sp,
      alignment: player.alignment,
      evil_points: player.evilPoints,
      evil_warnings: player.evilWarnings ? 1 : 0,
      chat_prefs: chatPrefsBits(player),
      ...prefColumns(player),
      lawful: player.lawful ? 1 : 0,
      hung_up: player.hungUp ? 1 : 0,
      drag_slot_stale: player.dragging === null ? 0 : 1,
      half_minutes: player.halfMinutes ?? 0,
      lifetime_minutes: player.lifetimeMinutes ?? 0,
      evil_gained: player.evilGained ? 1 : 0,
      gang_items_gone: player.gangItemsGone ? 1 : 0,
      gang: player.gang,
      gang_bits: gangBits(player),
      lives: player.lives,
      initial_hp_modifier: player.initialHpModifier,
      stat_points_remaining: player.statPointsRemaining,
      max_hp: player.maxHp,
      max_sp: player.maxSp,
      room_map: player.room.map,
      room_x: player.room.x,
      room_y: player.room.y,
      room_z: player.room.z,
      copper: player.copper,
      silver: player.silver,
      gold: player.gold,
      platinum: player.platinum,
      runic: player.runic,
      inventory: serializeItems(player.inventory),
      key_ring: serializeItems(player.keyRing ?? []),
      equipment: serializeItems(player.equipment),
      weapon: player.weapon ? JSON.stringify(player.weapon) : "null",
      spellbook: JSON.stringify(player.spellbook),
      attack_type: player.attackType,
      light_slot: player.activeLightSlot,
      light_value: player.equippedLightValue,
      no_topten: player.noTopten ? 1 : 0,
      hidden: player.hidden ? 1 : 0,
      immortal: player.immortal ? 1 : 0,
      suicide_password: player.suicidePassword,
      custom_statline: player.customStatline,
      ability_grants: serializeGrants(player.abilityGrants),
      room_history: JSON.stringify((player.roomHistory ?? []).map((r) => [r.map, r.x, r.y, r.z])),
      active_spells: serializeActiveSpells(player.activeSpells),
      poison: player.poison ?? 0,
      arena_hp: player.arenaHp ?? 0,
      content_revision: player.contentRevision ?? null,
      hair_length: player.hairLength,
      hair_color: player.hairColor,
      eye_color: player.eyeColor,
    };
    if (visited) v!.dirty = false;
    player.dirty = false;
    return { id: player.id, name: player.name, row, visited };
  }
}
