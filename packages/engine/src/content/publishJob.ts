import { buildLivePatch, type LivePatch } from "./livePatch.js";
import { preparePublish, publishChanges, type BackupRetention, type HistoryEntry, type PublishResult } from "./drafts.js";
import { ContentStore } from "./store.js";
import { liveUseFrom, resolveLiveUse, type LiveUseAsk, type LiveUseIndex } from "../world/liveUse.js";

/*
 * One publish, as the publish worker runs it (ADR-0034 rule 1; SYS-platform-beta/editor-p1-live-reload): off the tick thread,
 * on the worker's own connection to content.db. Plain data in, plain data out, so the same function runs in the worker
 * (content/publishWorker.ts) and inline in tests.
 *
 * 1. `preparePublish` (rebase, check against the live use the main thread built, back up, write, stamp; not committed).
 * 2. The live patch for every publish the running world has not taken yet: `liveRev` is the revision the main thread's
 *    world is at (or will be at once its queued patches apply). Normally that is the revision just before this one; a
 *    publish made by another process in between (a CLI tool) is folded in, so the live world never skips one.
 * 3. The main thread decides (`PreparedJob.commit` / `rollback`) at its next step boundary, after re-checking what the
 *    running world took while this ran (SYS-platform-beta/editor-live-apply-window-holders).
 */

export interface PublishJob {
  contentDb: string;
  /** One draft, or a bundle written in this order as consecutive revisions, all or none (editor-review-flow S3). */
  draftIds: number[];
  author: string;
  /** ISO time of the publish (the history row's `at`). */
  now: string;
  /**
   * What live and saved state points at: the ask built on the main thread (`liveUseAsk`), whose saved half this job reads
   * on its own connection (`resolveLiveUse`), or a whole index (tests, tools without a running world).
   */
  live: LiveUseIndex | LiveUseAsk;
  backupDir: string;
  retention?: BackupRetention;
  /** The revision the live world is at once every queued patch has applied. */
  liveRev: number;
}

export interface PublishJobResult {
  result: PublishResult;
  /** Set when the publish was written: the patch that brings the live world from `liveRev` to `result.rev`. */
  patch?: LivePatch;
  /** The publish's own time in the worker (write + patch build), ms. */
  ms: number;
}

/**
 * The history rows of revisions `from + 1 .. to`, one per record (the newest change to it wins: its `after` is what the
 * store now holds, and its replacement is the one that applies).
 */
export function changesSince(store: ContentStore, from: number, to: number): HistoryEntry[] {
  const byRecord = new Map<string, HistoryEntry>();
  for (let rev = from + 1; rev <= to; rev++) {
    for (const c of publishChanges(store, rev)) {
      const key = `${c.kind}\t${c.id}`;
      byRecord.delete(key); // re-insert, so the order is that of the latest change
      byRecord.set(key, c);
    }
  }
  return [...byRecord.values()];
}

/**
 * A job written but not committed (`preparePublish`): the main thread re-checks live state at its step boundary, then
 * commits (and applies) or rolls back (SYS-platform-beta/editor-live-apply-window-holders). The store stays open, and its
 * write lock held, until one of the two runs.
 */
export interface PreparedJob extends PublishJobResult {
  /** `timedOut`: the worker did not answer, so whether the store took it is unknown. */
  commit(): { ok: true; pruned: string[] } | { ok: false; message: string; timedOut?: boolean };
  rollback(): void;
}

export function preparePublishJob(job: PublishJob): PreparedJob {
  const started = performance.now();
  const store = ContentStore.open(job.contentDb);
  const close = () => store.close();
  try {
    const p = preparePublish(store, job.draftIds, {
      author: job.author,
      now: new Date(job.now),
      live: liveUseFrom(resolveLiveUse(job.live)),
      backupDir: job.backupDir,
      ...(job.retention ? { retention: job.retention } : {}),
    });
    if (!("commit" in p)) {
      close();
      const ms = performance.now() - started;
      return { result: p, ms, commit: () => ({ ok: false, message: "nothing to commit" }), rollback: () => undefined };
    }
    let patch: LivePatch;
    try {
      patch = buildLivePatch(store, p.rev, changesSince(store, Math.min(job.liveRev, p.rev - 1), p.rev));
    } catch (e) {
      p.rollback();
      throw e;
    }
    const result: PublishResult = { ok: true, rev: p.rev, hash: p.hash, backup: p.backup, check: p.check, pruned: [], ...(p.bundle ? { bundle: p.bundle } : {}) };
    return {
      result,
      patch,
      ms: performance.now() - started,
      commit() {
        try {
          return { ok: true, pruned: p.commit().pruned };
        } catch (e) {
          return { ok: false, message: e instanceof Error ? e.message : String(e) };
        } finally {
          close();
        }
      },
      rollback() {
        try {
          p.rollback();
        } finally {
          close();
        }
      },
    };
  } catch (e) {
    close();
    throw e;
  }
}

/** Prepare and commit at once (no live re-check): tests and tools without a running world. */
export function runPublishJob(job: PublishJob): PublishJobResult {
  const p = preparePublishJob(job);
  if (!p.result.ok) return { result: p.result, ms: p.ms };
  const c = p.commit();
  if (!c.ok) throw new Error(c.message);
  return { result: { ...p.result, pruned: c.pruned }, ...(p.patch ? { patch: p.patch } : {}), ms: p.ms };
}
