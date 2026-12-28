import { MessageChannel, receiveMessageOnPort, Worker, type MessagePort } from "node:worker_threads";
import { applyLivePatch, deletesSaveKind, type LiveApplyHost, type LiveApplyReport } from "./liveApply.js";
import { offlineReconcileJob, runOfflineReconcile, type OfflineReconcileJob, type OfflineReconcileResult } from "../player/offlineReconcilePass.js";
import type { LivePatch } from "./livePatch.js";
import type { PublishResult } from "./drafts.js";
import type { PreparedJob, PublishJob } from "./publishJob.js";
import { currentFactTables } from "../originals/factTables.js";
import type { CommitReply, FromPublishWorker, PublishWorkerData, ToPublishWorker } from "./publishWorker.js";
import type { ContentKind } from "@lazarus/game-model";
import type { Player } from "../types/player.js";
import { log, logError } from "@lazarus/protocol/log";
import { FROM_SOURCE } from "../platform/workerBundles.js";
import { endWorker, workerLoaded } from "../platform/endWorker.js";
import { trackWorker } from "../platform/threadStats.js";
import { banksUseIndex, mergeLiveUse, resolveLiveUse, worldLiveUseIndex, type LiveUseAsk, type LiveUseIndex } from "../world/liveUse.js";

/*
 * Publishing into the running world (ADR-0034 rules 1-5; SYS-platform-beta/editor-p1-live-reload).
 *
 *   publish(draft) -> [main] the live use's world half (`liveUseAsk`), after the saves queued so far are on disk
 *                  -> [publish worker] the saved half from players.db (`resolveLiveUse`), preparePublish + buildLivePatch, written but not committed (content/publishJob.ts)
 *                  -> [main] the prepared publish waits in `pending`
 *                  -> [main, loop.afterStep] drain(): re-check, commit, applyLivePatch, all between two steps
 *
 * Publishes run one at a time, in the order asked: the next starts once the one before is committed and applied or
 * rolled back (its write lock is held until then). The promise a publish returns settles when its patch has applied (or at
 * once, when the publish was refused). Nothing here sends players a line (rule 7).
 *
 * Window holders (SYS-platform-beta/editor-live-apply-window-holders, s625). The delete check reads live state as it was
 * when the publish was asked; the worker then runs for about half a second. A record the draft deletes with no
 * replacement that something took in that moment (a pickup, a spawn, a cast, a new character, a step into the room) would
 * keep a dangling id. So the drain checks again, on the world as it is at the step boundary plus the players who logged off
 * since the ask (their saves hold what they held), and only then commits: a held record rolls the publish back, refused
 * `in-use-at-apply` with its holders, exactly as the ask-time check refuses (rule 4). The draft stays open; the author names
 * a replacement and publishes again. The commit is waited for on the tick thread (milliseconds), so no step runs between the
 * check, the commit and the apply.
 *
 * Saved characters (SYS-platform-beta/editor-liveuse-saves-large-roster, s676): the worker reads them on its own read-only
 * connection, so the tick pays only the world half whatever the roster's size. The ask waits (without blocking the tick)
 * until every save queued at the ask is written, and skips the players online at the ask. Everyone who leaves the world
 * between the ask and the drain is checked at the drain by their state as they left (`onRemovePlayer`), so a character who
 * logs in and out inside the window is covered too (SYS-platform-beta/editor-window-login-logout-holder), and a bank a
 * publish deletes bare is counted again at the drain (SYS-platform-beta/editor-window-bank-deposit-holder).
 *
 * Offline saves (SYS-platform-beta/editor-offline-reconcile-off-tick, s677; ADR-0034 Perf part D). When the publish deletes
 * a kind a save holds and players.db is a file, the drain applies with step 6 deferred: it builds the job (the reconcile
 * view after the apply, the players online now) and starts the save barrier; after the barrier the publish worker runs the
 * pass (`player/offlineReconcilePass.ts`), a compare-and-swap per row. The publish promise settles after the pass. A pass
 * that fails logs content_offline_reconcile_failed and sets `report.offlineFailed`; the publish stays ok (each row is
 * reconciled or untouched, and a login reconciles the rest). An in-memory players DB keeps step 6 inline.
 *
 * A commit that fails leaves the store as it was and nothing applied (`commit-failed`). An apply that throws leaves the
 * world part-way: the publish is in content.db, so the next boot loads it whole. Later publishes are refused
 * (`restart-needed`) until then.
 */

export type LivePublishOutcome =
  | { ok: true; result: Extract<PublishResult, { ok: true }>; report: LiveApplyReport; workerMs: number }
  | { ok: false; result: PublishResult; workerMs: number }
  | { ok: false; reason: "in-use-at-apply"; inUse: InUseAtApply[]; workerMs: number }
  | { ok: false; reason: "restart-needed" | "worker-failed" | "commit-failed" | "apply-failed" | "closed"; message?: string; rev?: number; timedOut?: true };

export interface InUseAtApply {
  kind: ContentKind;
  id: string;
  holders: string[];
}

/** Prepares one job: the publish worker by default; tests pass `preparePublishJob` inline. */
export type PublishRunner = (job: PublishJob) => Promise<PreparedJob>;

export interface LivePublisherOptions {
  contentDb: string;
  /** Where pre-publish backups go (`<content.db folder>/backups`). */
  backupDir: string;
  host: LiveApplyHost;
  /**
   * What live and saved state points at, asked on the main thread when a publish starts: `liveUseAsk` (world half now, saved
   * half for the worker) behind `PlayerDatabase.savesOnDisk`, or a whole index (tests). Must take its snapshot synchronously
   * when called; the promise only waits for the saves.
   */
  liveUse(): LiveUseIndex | LiveUseAsk | Promise<LiveUseIndex | LiveUseAsk>;
  run?: PublishRunner;
  /** Resolves an ask's saved half off the main thread (`holders`): the publish worker by default; tests resolve inline. */
  resolveLiveUse?: (ask: LiveUseAsk) => Promise<LiveUseIndex>;
  /**
   * After a patch applied, still on the main thread (SYS-platform-beta/editor-json-readers-from-store: the page's map data
   * rebuilds from it in the background). Must return at once; a throw is logged, never undoes the apply.
   */
  onApplied?: (patch: LivePatch) => void;
  /**
   * Runs a publish's offline save reconcile after its apply (SYS-platform-beta/editor-offline-reconcile-off-tick): the
   * publish worker by default; tests run it inline.
   */
  reconcileOffline?: (job: OfflineReconcileJob) => Promise<OfflineReconcileResult>;
}

interface Pending {
  prepared: PreparedJob;
  patch: LivePatch;
  result: Extract<PublishResult, { ok: true }>;
  workerMs: number;
  /** Everyone who left the world since the ask, by id, in their state as they left: checked at the drain if still gone. */
  left: Map<number, Player>;
  unwatch(): void;
  done(o: LivePublishOutcome): void;
}

export class LivePublisher {
  private readonly run: PublishRunner;
  private readonly resolveAsk: (ask: LiveUseAsk) => Promise<LiveUseIndex>;
  private readonly offlinePass: (job: OfflineReconcileJob) => Promise<OfflineReconcileResult>;
  private worker: PublishWorkerClient | null = null;
  private tail: Promise<unknown> = Promise.resolve();
  private readonly pending: Pending[] = [];
  /** The revision the live world is at once every pending patch has applied. */
  private liveRev: number;
  private broken: string | null = null;
  private closed = false;

  constructor(private readonly o: LivePublisherOptions) {
    this.liveRev = o.host.gameData.content?.revision ?? 1;
    this.run = o.run ?? ((job) => (this.worker ??= new PublishWorkerClient()).run(job));
    this.resolveAsk = o.resolveLiveUse ?? (o.run ? async (ask) => resolveLiveUse(ask) : (ask) => (this.worker ??= new PublishWorkerClient()).liveUse(ask));
    this.offlinePass = o.reconcileOffline ?? (o.run ? async (job) => runOfflineReconcile(job, { now: () => performance.now() }) : (job) => (this.worker ??= new PublishWorkerClient()).offlineReconcile(job));
  }

  /** Publishes a draft into content.db and, at the next step boundary, into the running world. */
  publish(draftIds: number | readonly number[], author: string): Promise<LivePublishOutcome> {
    const ids = typeof draftIds === "number" ? [draftIds] : [...draftIds];
    // Chained to the end: a publish queued behind another starts once that one is committed and applied or rolled back
    // (a prepared publish holds content.db's write lock until the drain decides it).
    const ran = this.tail.then(() => this.runJob(ids, author)).then((r) => ("applied" in r ? r.applied : r));
    this.tail = ran.catch(() => undefined);
    return ran;
  }

  /**
   * What live and saved state holds of each record asked (`<kind>\t<id>` keys, as `LiveUseIndex`), for the editor's publish
   * preview (SYS-platform-beta/editor-publish-backend). Only the keys asked are returned, so the answer stays as small as the
   * draft's deletes. Advisory: `publish` builds its own live use and checks again; it never reads this.
   */
  async holders(keys: readonly { kind: ContentKind; id: string }[]): Promise<Record<string, string[]>> {
    if (!keys.length) return {};
    const live = await this.o.liveUse();
    const index = live instanceof Map ? live : await this.resolveAsk(live);
    const out: Record<string, string[]> = {};
    for (const { kind, id } of keys) {
      const key = `${kind}\t${id}`;
      const list = index.get(key);
      if (list?.length) out[key] = list;
    }
    return out;
  }

  /** Patches waiting for the next step boundary. */
  get waiting(): number {
    return this.pending.length;
  }

  private async runJob(draftIds: number[], author: string): Promise<LivePublishOutcome | { applied: Promise<LivePublishOutcome> }> {
    if (this.closed) return { ok: false, reason: "closed" };
    if (this.broken) return { ok: false, reason: "restart-needed", message: this.broken };
    // From the ask on, everyone who leaves is kept as they left: the worker skips the players online now, and a save written
    // after the barrier may or may not be in its read, so the drain checks each of them itself.
    const left = new Map<number, Player>();
    const unwatch = this.o.host.world.onRemovePlayer((pl) => left.set(pl.id, pl));
    const now = this.o.host.clock.isoNow();
    let prepared: PreparedJob;
    try {
      const live = await this.o.liveUse();
      const job: PublishJob = { contentDb: this.o.contentDb, draftIds, author, now, live, backupDir: this.o.backupDir, liveRev: this.liveRev };
      prepared = await this.run(job);
    } catch (e) {
      unwatch();
      const message = e instanceof Error ? e.message : String(e);
      log("error", "content_publish_failed", { draftIds, author, message });
      return { ok: false, reason: "worker-failed", message };
    }
    const { result, patch, ms } = prepared;
    if (!result.ok || !patch) {
      unwatch();
      if (result.ok) prepared.rollback();
      log("info", "content_publish_refused", { draftIds, author, reason: result.ok ? "no-patch" : result.reason });
      return { ok: false, result, workerMs: ms };
    }
    if (this.closed) {
      unwatch();
      prepared.rollback();
      return { ok: false, reason: "closed" };
    }
    return {
      applied: new Promise<LivePublishOutcome>((done) =>
        this.pending.push({ prepared, patch, result, workerMs: ms, left, unwatch, done: (o) => { unwatch(); done(o); } }),
      ),
    };
  }

  /** Decides every waiting publish, in order: re-check, commit, apply. The loop calls it between two steps (`afterStep`). */
  drain(): void {
    while (this.pending.length) {
      const p = this.pending.shift()!;
      if (this.broken) {
        p.prepared.rollback();
        p.done({ ok: false, reason: "restart-needed", message: this.broken, rev: p.patch.rev });
        continue;
      }
      const started = performance.now();
      const online = new Set(this.o.host.world.allPlayers().map((pl) => pl.id));
      const loggedOff = [...p.left.values()].filter((pl) => !online.has(pl.id));
      let inUse: InUseAtApply[];
      try {
        inUse = holdersOfUnreplacedDeletes(this.o.host, p.patch, loggedOff);
      } catch (e) {
        p.prepared.rollback();
        logError("content_publish_failed", e);
        p.done({ ok: false, reason: "commit-failed", message: e instanceof Error ? e.message : String(e), rev: p.patch.rev });
        continue;
      }
      if (inUse.length) {
        p.prepared.rollback();
        log("warn", "content_publish_refused", { rev: p.patch.rev, reason: "in-use-at-apply", records: inUse });
        p.done({ ok: false, reason: "in-use-at-apply", inUse, workerMs: p.workerMs });
        continue;
      }
      const committed = p.prepared.commit();
      if (!committed.ok) {
        log("error", "content_publish_failed", { rev: p.patch.rev, message: committed.message });
        if (committed.timedOut) this.broken = `revision ${p.patch.rev}: the commit did not answer; restart to load the store`;
        p.done({ ok: false, reason: "commit-failed", message: committed.message, rev: p.patch.rev, ...(committed.timedOut ? { timedOut: true as const } : {}) });
        continue;
      }
      const result = { ...p.result, pruned: committed.pruned };
      this.liveRev = result.rev;
      log("info", "content_published", { rev: result.rev, backup: result.backup, records: p.patch.records.length, restartOnly: p.patch.restart.length, workerMs: Math.round(p.workerMs) });
      const host = this.o.host;
      // Step 6 (offline saves) runs on the publish worker after the apply when there is a file DB to open
      // (SYS-platform-beta/editor-offline-reconcile-off-tick); an in-memory DB (tests, tools) keeps it inline.
      const db = host.playerDb;
      const defer = !!db && deletesSaveKind(p.patch) && db.path !== "" && db.path !== ":memory:";
      let report: LiveApplyReport;
      try {
        report = applyLivePatch(host, p.patch, { offlineSaves: defer ? "deferred" : "inline" }); // SYS-platform-beta/editor-offline-reconcile-off-tick
      } catch (e) {
        this.broken = `revision ${p.patch.rev} failed to apply live; restart to load it`;
        logError("content_live_apply_failed", e);
        p.done({ ok: false, reason: "apply-failed", message: e instanceof Error ? e.message : String(e), rev: p.patch.rev });
        continue;
      }
      const applyMs = performance.now() - started;
      log("info", "content_live_applied", {
        rev: report.rev,
        applied: report.applied,
        restartOnly: report.restart,
        players: report.players.length,
        roomsAdded: report.roomsAdded,
        roomsRemoved: report.roomsRemoved,
        monstersDespawned: report.monstersDespawned,
        monstersReplaced: report.monstersReplaced,
        itemsReplaced: report.itemsReplaced,
        shopsReseeded: report.shopsReseeded,
        banksMoved: report.banksMoved.length,
        offlineSaves: defer ? "deferred" : report.offlineSaves.length, // SYS-platform-beta/editor-offline-reconcile-off-tick
        applyMs: Math.round(applyMs * 10) / 10,
      });
      try {
        this.o.onApplied?.(p.patch);
      } catch (e) {
        logError("content_live_applied_hook_failed", e);
      }
      const job = defer ? offlineReconcileJob(db!, host.gameData, host.world.allPlayers().map((pl) => pl.id)) : null;
      if (!job) {
        p.done({ ok: true, result, report, workerMs: p.workerMs });
        continue;
      }
      // The barrier first: every save queued at the drain (a logoff on this tick) is on disk before the worker reads. The
      // publish settles after the pass; the chain waits for it, so no other publish overlaps it. A failed pass leaves the
      // publish applied (store and world are committed): logins reconcile what is left (rule 6).
      void this.offlineReconcile(db!, job, report).then(() => p.done({ ok: true, result, report, workerMs: p.workerMs }));
    }
  }

  private async offlineReconcile(db: NonNullable<LiveApplyHost["playerDb"]>, job: OfflineReconcileJob, report: LiveApplyReport): Promise<void> {
    const started = performance.now();
    try {
      await db.savesOnDisk();
      const r = await this.offlinePass(job);
      for (const c of r.changed) report.offlineSaves.push(...c.changes.map((x) => ({ ...x, player: c.player })));
      log("info", "content_offline_reconciled", {
        rev: report.rev,
        rows: r.rows,
        written: r.written,
        reread: r.reread,
        maxHoldMs: Math.round(r.maxHoldMs * 10) / 10,
        ms: Math.round(performance.now() - started),
      });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      report.offlineFailed = message;
      log("error", "content_offline_reconcile_failed", { rev: report.rev, message });
    }
  }

  /**
   * SYS-platform-beta/content-workers-ended-while-loading: ends the thread before the process exits. A publish still being
   * prepared is dropped uncommitted, as the exit itself would (`close` waits for it instead).
   */
  async stop(): Promise<void> {
    this.closed = true;
    await this.worker?.close();
  }

  async close(): Promise<void> {
    this.closed = true;
    // A prepared publish holds the store's write lock and the chain waits on it: let go of every one not yet decided.
    for (const p of this.pending.splice(0)) {
      p.prepared.rollback();
      p.done({ ok: false, reason: "closed" });
    }
    await this.tail;
    await this.worker?.close();
    this.worker = null;
  }
}

/**
 * Records the patch deletes with no replacement that live state (online players, floors, monsters, gang shops) holds now,
 * or that a player who logged off since the ask held at the logoff (`loggedOff`: their final state, which their save
 * holds). The worker's check saw none (a held record needs a replacement), so each one was taken while the publish ran.
 */
export function holdersOfUnreplacedDeletes(
  host: Pick<LiveApplyHost, "world" | "gameData" | "playerDb">,
  patch: LivePatch,
  loggedOff: readonly Player[] = [],
): InUseAtApply[] {
  const bare = patch.records.filter((r) => r.template === null && r.replacement === undefined);
  if (!bare.length) return [];
  let index = worldLiveUseIndex({ world: host.world, gameData: host.gameData, savedPlayers: loggedOff });
  // A balance kept at a bank the patch deletes bare: a deposit can land in the window (the ask counted none). One COUNT,
  // only when a shop is deleted bare (SYS-platform-beta/editor-window-bank-deposit-holder).
  if (host.playerDb && bare.some((r) => r.kind === "shops")) index = mergeLiveUse(index, banksUseIndex(host.playerDb.bankHoldersByShop()));
  const out: InUseAtApply[] = [];
  for (const r of bare) {
    const holders = index.get(`${r.kind}\t${r.id}`);
    if (holders?.length) out.push({ kind: r.kind, id: r.id, holders });
  }
  return out;
}

/** How long the tick thread waits for a commit before it gives up on the store (a COMMIT takes milliseconds). */
const COMMIT_WAIT_MS = 10_000;

/** The publish worker's main-thread side: one job in flight at a time (the publisher serializes them). */
class PublishWorkerClient {
  private worker: Worker | null = null;
  private loaded: Promise<void> = Promise.resolve();
  private seq = 0;
  private readonly waiting = new Map<number, { resolve(r: PreparedJob): void; reject(e: Error): void }>();
  private readonly waitingUse = new Map<number, { resolve(r: LiveUseIndex): void; reject(e: Error): void }>();
  private readonly waitingOffline = new Map<number, { resolve(r: OfflineReconcileResult): void; reject(e: Error): void }>();
  private readonly signal = new SharedArrayBuffer(4);
  private readonly flag = new Int32Array(this.signal);
  private reply: MessagePort | null = null;

  run(job: PublishJob): Promise<PreparedJob> {
    const w = (this.worker ??= this.start());
    const seq = ++this.seq;
    return new Promise((resolve, reject) => {
      this.waiting.set(seq, { resolve, reject });
      w.postMessage({ t: "job", seq, job } satisfies ToPublishWorker);
    });
  }

  /** An ask's whole index, its saved half read in the worker. */
  liveUse(live: LiveUseAsk): Promise<LiveUseIndex> {
    const w = (this.worker ??= this.start());
    const seq = ++this.seq;
    return new Promise((resolve, reject) => {
      this.waitingUse.set(seq, { resolve, reject });
      w.postMessage({ t: "liveUse", seq, live } satisfies ToPublishWorker);
    });
  }

  /** A publish's offline save reconcile, run in the worker (SYS-platform-beta/editor-offline-reconcile-off-tick). */
  offlineReconcile(job: OfflineReconcileJob): Promise<OfflineReconcileResult> {
    const w = (this.worker ??= this.start());
    const seq = ++this.seq;
    return new Promise((resolve, reject) => {
      this.waitingOffline.set(seq, { resolve, reject });
      w.postMessage({ t: "offlineReconcile", seq, job } satisfies ToPublishWorker);
    });
  }

  /** Commits a prepared job, waiting on this thread for the worker's answer (no step runs in between). */
  private commit(w: Worker, seq: number): ReturnType<PreparedJob["commit"]> {
    const reply = this.reply;
    if (this.worker !== w || !reply) return { ok: false, message: "the publish worker stopped before the commit" };
    Atomics.store(this.flag, 0, 0);
    w.postMessage({ t: "commit", seq } satisfies ToPublishWorker);
    if (Atomics.wait(this.flag, 0, 0, COMMIT_WAIT_MS) === "timed-out") {
      return { ok: false, message: `the commit did not answer in ${COMMIT_WAIT_MS} ms`, timedOut: true };
    }
    for (let m = receiveMessageOnPort(reply); m; m = receiveMessageOnPort(reply)) {
      const r = m.message as CommitReply;
      if (r.seq !== seq) continue;
      return r.ok ? { ok: true, pruned: r.pruned } : { ok: false, message: r.message };
    }
    return { ok: false, message: "the commit's answer was lost" };
  }

  private start(): Worker {
    const channel = new MessageChannel();
    this.reply = channel.port1;
    const data: PublishWorkerData = { publishWorker: true, signal: this.signal, reply: channel.port2, factTables: currentFactTables() };
    const worker = new Worker(new URL(FROM_SOURCE ? "./publishWorker.ts" : "./publishWorker.js", import.meta.url), {
      workerData: data,
      transferList: [channel.port2],
      name: "publish",
      execArgv: FROM_SOURCE ? ["--import", "tsx"] : [],
    });
    trackWorker("publish", worker);
    this.loaded = workerLoaded(worker); // its first message is an answer, given once its database was open
    worker.unref(); // idle between publishes; never holds the process open
    channel.port1.unref();
    worker.on("message", (msg: FromPublishWorker) => {
      const o = this.waitingOffline.get(msg.seq);
      if (o) {
        this.waitingOffline.delete(msg.seq);
        if (msg.t === "offlineReconciled") o.resolve(msg.result);
        else o.reject(new Error(msg.t === "error" ? msg.message : "unexpected reply"));
        return;
      }
      const u = this.waitingUse.get(msg.seq);
      if (u) {
        this.waitingUse.delete(msg.seq);
        if (msg.t === "liveUse") u.resolve(msg.index);
        else u.reject(new Error(msg.t === "error" ? msg.message : "unexpected reply"));
        return;
      }
      const w = this.waiting.get(msg.seq);
      if (!w) return;
      this.waiting.delete(msg.seq);
      if (msg.t === "error") return w.reject(new Error(msg.message));
      if (msg.t !== "done") return w.reject(new Error("unexpected reply"));
      const seq = msg.seq;
      const prepared = msg.result.ok;
      w.resolve({
        result: msg.result,
        ...(msg.patch ? { patch: msg.patch } : {}),
        ms: msg.ms,
        commit: () => (prepared ? this.commit(worker, seq) : { ok: false, message: "nothing to commit" }),
        rollback: () => {
          if (prepared && this.worker === worker) worker.postMessage({ t: "rollback", seq } satisfies ToPublishWorker);
        },
      });
    });
    worker.on("error", (err) => logError("content_publish_worker_error", err));
    worker.on("exit", (code) => {
      if (this.worker === worker) this.worker = null; // the next job starts a new one
      for (const w of this.waiting.values()) w.reject(new Error(`publish worker exited (${code})`));
      for (const w of this.waitingUse.values()) w.reject(new Error(`publish worker exited (${code})`));
      for (const w of this.waitingOffline.values()) w.reject(new Error(`publish worker exited (${code})`));
      this.waiting.clear();
      this.waitingUse.clear();
      this.waitingOffline.clear();
    });
    return worker;
  }

  async close(): Promise<void> {
    const w = this.worker;
    this.worker = null;
    this.reply?.close();
    this.reply = null;
    if (w) await endWorker(w, this.loaded);
  }
}
