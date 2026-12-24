import type { CommandWords } from "../shared/commandTable.js";
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { copyEditorDb, editorTwinName } from "./worldFiles.js";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { checkWorld } from "./check.js";
import { SCHEMAS, type ContentKind } from "@lazarus/game-model";
import { isOriginalsKind, originalProblems } from "../originals/originalsEdits.js";
import { ContentValidationError, type ContentStore, type DraftKind } from "./store.js";
import { validateRecord } from "@lazarus/game-model";
import { compareToBase, type DraftDelete, type Issue, type LiveUse } from "./xref.js";
import { RESTART_KINDS } from "./livePatch.js";

/*
 * Drafts, publish and history (ADR-0033 rules 3-5; SYS-platform-beta/editor-p1-publish-history).
 *
 * - A draft is a named change set over the published revision it started from (`base_rev`). Each change keeps the record
 *   as it was published (`before`) and as the draft wants it (`after`); NULL = absent, so an add has no before and a delete
 *   no after. Nothing writes the published records except `publishDraft` (and a whole-world import).
 * - Rebase: when other publishes landed since `base_rev`, each change is compared with what is published now. Unchanged
 *   underneath = carried over; already published the same way = dropped; changed differently: per field (ADR-0038 rule 7),
 *   so different fields on the two sides merge onto the new record, and only a field both changed to different values (or
 *   an add/delete on either side) is a conflict the author settles ("mine": keep the draft's record over the new one;
 *   "theirs": drop the change). Undo merges the same way.
 * - Publish = rebase, check the would-be world (base + draft) against the base's own issues (`compareToBase`: the base's
 *   problems are warnings, a draft is blocked only by what it adds), `VACUUM INTO` a backup, apply in one transaction, stamp
 *   the next revision and its SHA-256, and log every change's before/after in `history`.
 * - History is append-only. Undo builds a new draft that puts back the `before` of chosen changes of a revision; it is
 *   checked and published like any other.
 *
 * The clock is the caller's (`now`), so tests and tools fix it.
 */

export type DraftState = "open" | "published" | "discarded";
type Rec = Record<string, unknown>;

export interface DraftInfo {
  id: number;
  name: string;
  author: string;
  baseRev: number;
  state: DraftState;
  createdAt: string;
  updatedAt: string;
  /** The revision this draft undoes (`undoPublish`), else null. */
  undoOf: number | null;
}

export interface DraftChange {
  kind: DraftKind;
  id: string;
  /** The record as published when the change was staged (or last rebased); null = it did not exist. */
  before: Rec | null;
  /** The record the draft publishes; null = the draft deletes it. */
  after: Rec | null;
  /** For a delete: what replaces the record in live state (ADR-0034 rule 4; a monster may "despawn"). */
  replacement?: string;
  /** Set by a rebase: what is published now where the draft expected `before` (null = it was deleted). */
  conflict?: {
    published: Rec | null;
    /** The fields both sides changed (ADR-0038 rule 7); absent for an add or delete on either side, or a strings slot. */
    fields?: string[];
  };
}

export interface PublishInfo {
  rev: number;
  at: string;
  author: string;
  draftId: number | null;
  name: string;
  hash: string;
  /** The backup taken just before this publish (file name in the world's `backups/`), null for the import. */
  backup: string | null;
  undoOf: number | null;
  /** The reviewer whose approval the draft carried (ADR-0038 rule 9), null = published without one. */
  reviewer: string | null;
  /** The first revision of the bundle this publish was part of (editor-review-flow S3), null = published alone. */
  bundle: number | null;
}

export interface HistoryEntry {
  rev: number;
  kind: DraftKind;
  id: string;
  before: Rec | null;
  after: Rec | null;
  replacement?: string;
}

export interface DraftCheck {
  /** The draft's issues, the base's own downgraded to warnings (`compareToBase`). */
  issues: Issue[];
  /** Base issues the draft resolves. */
  fixed: Issue[];
  /** Changes a rebase could not carry over; publish refuses until each is settled. */
  conflicts: DraftChange[];
  blocked: boolean;
  /**
   * Changes the running world does not take live: they are published, and apply at the next restart (ADR-0034 rule 5,
   * `RESTART_KINDS`). The editor shows them as "applies at next restart" before the author publishes.
   */
  restartOnly: { kind: DraftKind; id: string }[];
}

/**
 * `rev` = the last revision written (a bundle writes one per draft, in the order asked; `bundle` lists them). A refusal of
 * a bundle names the draft that refused (`draftId`); nothing of the bundle is written.
 */
export type PublishResult =
  | { ok: true; rev: number; hash: string; backup: string; check: DraftCheck; pruned: string[]; bundle?: BundlePart[] }
  /** `review`: the publish was asked while the draft was approved, and it changed since (no longer approved). */
  | { ok: false; reason: "not-open" | "empty" | "conflicts" | "blocked" | "review"; check?: DraftCheck; draftId?: number };

/** One draft of a bundle publish and the revision it became. */
export interface BundlePart {
  draftId: number;
  rev: number;
  check: DraftCheck;
}

/** The most drafts one bundle publishes. */
export const BUNDLE_MAX = 20;

/** A change-set call that is not possible now (`@lazarus/addon-api` ChangeSetRefusal `state`). */
export class DraftError extends Error {
  readonly refused = "change-set" as const;
  readonly refusal = "state" as const;
}

const iso = (d: Date) => d.toISOString();
const parse = (t: string | null): Rec | null => (t === null ? null : (JSON.parse(t) as Rec));
const same = (a: string | null, b: string | null) =>
  a === b || (a !== null && b !== null && isDeepStrictEqual(JSON.parse(a), JSON.parse(b)));

interface ChangeRow {
  kind: DraftKind;
  id: string;
  before: string | null;
  after: string | null;
  replacement: string | null;
  conflict: string | null;
}

function toChange(r: ChangeRow): DraftChange {
  return {
    kind: r.kind,
    id: r.id,
    before: parse(r.before),
    after: parse(r.after),
    ...(r.replacement !== null ? { replacement: r.replacement } : {}),
    ...(r.conflict !== null ? { conflict: conflictOf(r) } : {}),
  };
}

function conflictOf(r: ChangeRow): NonNullable<DraftChange["conflict"]> {
  const published = r.conflict === "" ? null : parse(r.conflict);
  const fields = conflictFields(parse(r.before), parse(r.after), published);
  return { published, ...(fields ? { fields } : {}) };
}

interface DraftRow {
  id: number;
  name: string;
  author: string;
  base_rev: number;
  state: DraftState;
  created_at: string;
  updated_at: string;
  undo_of: number | null;
}

const toDraft = (r: DraftRow): DraftInfo => ({
  id: r.id,
  name: r.name,
  author: r.author,
  baseRev: r.base_rev,
  state: r.state,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  undoOf: r.undo_of,
});

// ---- drafts ---------------------------------------------------------------------------------------------------------

export function createDraft(store: ContentStore, o: { name: string; author: string; now: Date; undoOf?: number }): number {
  const at = iso(o.now);
  const res = store.sqlite
    .prepare("INSERT INTO drafts (name, author, base_rev, state, created_at, updated_at, undo_of) VALUES (?, ?, ?, 'open', ?, ?, ?)")
    .run(o.name, o.author, store.revision(), at, at, o.undoOf ?? null);
  return Number(res.lastInsertRowid);
}

export function getDraft(store: ContentStore, id: number): DraftInfo | undefined {
  const r = store.sqlite.prepare("SELECT * FROM drafts WHERE id = ?").get(id) as DraftRow | undefined;
  return r ? toDraft(r) : undefined;
}

export function listDrafts(store: ContentStore, state?: DraftState): DraftInfo[] {
  const rows = (state
    ? store.sqlite.prepare("SELECT * FROM drafts WHERE state = ? ORDER BY id").all(state)
    : store.sqlite.prepare("SELECT * FROM drafts ORDER BY id").all()) as DraftRow[];
  return rows.map(toDraft);
}

export function draftChanges(store: ContentStore, draftId: number): DraftChange[] {
  return (store.sqlite
    .prepare("SELECT kind, id, before, after, replacement, conflict FROM draft_changes WHERE draft_id = ? ORDER BY kind, id")
    .all(draftId) as ChangeRow[]).map(toChange);
}

function openDraft(store: ContentStore, draftId: number): DraftInfo {
  const d = getDraft(store, draftId);
  if (!d) throw new DraftError(`no draft ${draftId}`);
  if (d.state !== "open") throw new DraftError(`draft ${draftId} is ${d.state}`);
  return d;
}

function touch(store: ContentStore, draftId: number, now: Date): void {
  store.sqlite.prepare("UPDATE drafts SET updated_at = ? WHERE id = ?").run(iso(now), draftId);
}

/**
 * Writes one change: `after` null = delete. The change's `before` is what was published when the record was first staged
 * (kept across later edits of the same record). A change that ends where it began is removed.
 */
function stage(store: ContentStore, draftId: number, kind: DraftKind, id: string, after: string | null, replacement: string | null, now: Date): void {
  openDraft(store, draftId);
  const db = store.sqlite;
  const prior = db.prepare("SELECT before, conflict FROM draft_changes WHERE draft_id = ? AND kind = ? AND id = ?").get(draftId, kind, id) as
    | { before: string | null; conflict: string | null }
    | undefined;
  const before = prior ? prior.before : store.rawText(kind, id);
  if (!prior?.conflict && same(before, after) && replacement === null) {
    db.prepare("DELETE FROM draft_changes WHERE draft_id = ? AND kind = ? AND id = ?").run(draftId, kind, id);
  } else {
    db.prepare(
      `INSERT INTO draft_changes (draft_id, kind, id, before, after, replacement, conflict) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(draft_id, kind, id) DO UPDATE SET after = excluded.after, replacement = excluded.replacement`,
    ).run(draftId, kind, id, before, after, replacement, null);
  }
  touch(store, draftId, now);
}

/**
 * Adds or edits a record in a draft (validated against its kind's schema, as every route's write is: "one validator, every
 * route"). Returns the record's id. An index-keyed kind (abilitynames) names its slot with `id`; a new one appends.
 */
export function stageRecord(store: ContentStore, draftId: number, kind: DraftKind, record: Rec, o: { now: Date; id?: string }): string {
  // A world's words or tables (originals/originalsEdits.ts): the id is the text id or the table's name; checked against the
  // engine's census and the line it replaces.
  if (isOriginalsKind(kind)) {
    if (o.id === undefined) throw new DraftError(`a ${kind} change names its id`);
    const current = kind === "words" ? (store.get("words", o.id)?.line as string | undefined) : undefined;
    const problems = originalProblems(kind, o.id, record, current, (store.get("tables", "command_words")?.data as CommandWords[] | undefined));
    if (problems.length) throw new ContentValidationError(kind, o.id, problems);
    stage(store, draftId, kind, o.id, JSON.stringify(record), null, o.now);
    return o.id;
  }
  const schema = SCHEMAS[kind];
  const id = o.id ?? schema.idOf(record, store.count(kind));
  const problems = validateRecord(schema, record);
  if (problems.length) throw new ContentValidationError(kind, id, problems);
  stage(store, draftId, kind, id, JSON.stringify(record), null, o.now);
  return id;
}

/**
 * Deletes a record in a draft. `replacement` says what live state that still points at it gets instead (checked at
 * publish against live use, ADR-0034 rule 4). An abilitynames slot is not deleted (later ids would shift): set it to null.
 */
export function stageDelete(store: ContentStore, draftId: number, kind: DraftKind, id: string, o: { now: Date; replacement?: string }): void {
  if (isOriginalsKind(kind)) throw new DraftError(`${kind} ${id}: a world's ${kind} are changed, not deleted`);
  if (SCHEMAS[kind].shape === "strings") throw new DraftError(`${kind} ${id}: a slot is cleared (value null), not deleted`);
  const prior = store.sqlite.prepare("SELECT before FROM draft_changes WHERE draft_id = ? AND kind = ? AND id = ?").get(draftId, kind, id) as
    | { before: string | null }
    | undefined;
  if (!prior && !store.has(kind, id)) throw new DraftError(`${kind} ${id} does not exist`);
  stage(store, draftId, kind, id, null, o.replacement ?? null, o.now);
}

/** Drops a record's change from a draft. */
export function unstage(store: ContentStore, draftId: number, kind: DraftKind, id: string, now: Date): void {
  openDraft(store, draftId);
  store.sqlite.prepare("DELETE FROM draft_changes WHERE draft_id = ? AND kind = ? AND id = ?").run(draftId, kind, id);
  touch(store, draftId, now);
}

export function discardDraft(store: ContentStore, draftId: number, now: Date): void {
  openDraft(store, draftId);
  store.sqlite.prepare("UPDATE drafts SET state = 'discarded', updated_at = ? WHERE id = ?").run(iso(now), draftId);
}

// ---- per-draft undo (SYS-platform-beta/editor-forms-every-kind S4) ---------------------------------------------------------
//
// A step is one op (or one applyOps batch) that changed a draft's change rows. The ops layer snapshots the draft's rows
// before the op (`changeRows`) and records the difference after it (`recordStep`). Decision table (drafts.test.ts):
//   new step          -> pushed; every undone step of that draft is dropped (a new edit clears redo)
//   undo              -> the latest step not undone: its rows go back to `from`; marked undone
//   redo              -> the earliest undone step: its rows go to `to`; marked done
//   nothing to take   -> refused (StepError), nothing written
//   draft not open    -> refused (published, discarded: undo never crosses a publish)
//   rebase moved base -> every step of the draft is dropped (the rows were rewritten under them)

/** A draft change row as stored (JSON text, as the table holds it). */
export interface StoredChange { before: string | null; after: string | null; replacement: string | null; conflict: string | null }
export type ChangeRows = Map<string, StoredChange>;
const rowKey = (kind: string, id: string) => `${kind}\u0000${id}`;

export class StepError extends DraftError {}

/** Every change row of a draft, keyed by kind + id. */
export function changeRows(store: ContentStore, draftId: number): ChangeRows {
  const rows = store.sqlite.prepare("SELECT kind, id, before, after, replacement, conflict FROM draft_changes WHERE draft_id = ?").all(draftId) as ChangeRow[];
  return new Map(rows.map((r) => [rowKey(r.kind, r.id), { before: r.before, after: r.after, replacement: r.replacement, conflict: r.conflict }]));
}

const sameRow = (a: StoredChange | undefined, b: StoredChange | undefined): boolean =>
  a === b || (!!a && !!b && a.before === b.before && a.after === b.after && a.replacement === b.replacement && a.conflict === b.conflict);

interface StepRow { kind: string; id: string; from: StoredChange | null; to: StoredChange | null }

/**
 * Records what changed in a draft since `before` as one step (no step when nothing changed). True when one was recorded.
 * An add-on keeps its own data beside a step by its seq (`stepPeek`; the editor's area rows: ops/stepAreas.ts).
 */
export function recordStep(store: ContentStore, draftId: number, before: ChangeRows): boolean {
  const after = changeRows(store, draftId);
  const rows: StepRow[] = [];
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const from = before.get(key), to = after.get(key);
    if (sameRow(from, to)) continue;
    const [kind, id] = key.split("\u0000");
    rows.push({ kind, id, from: from ?? null, to: to ?? null });
  }
  if (!rows.length) return false;
  const db = store.sqlite;
  db.prepare("DELETE FROM draft_steps WHERE draft_id = ? AND undone = 1").run(draftId);
  const { n } = db.prepare("SELECT COALESCE(MAX(seq), 0) AS n FROM draft_steps WHERE draft_id = ?").get(draftId) as { n: number };
  db.prepare("INSERT INTO draft_steps (draft_id, seq, undone, rows) VALUES (?, ?, 0, ?)").run(draftId, n + 1, JSON.stringify(rows));
  return true;
}

// ---- the approval stamp (editor-addon-move M1; `@lazarus/addon-api` ChangeSets.requireApproval / approve) -----------------
//
// Who reviews, and how, is an add-on's (the editor's review flow). Core keeps only what the publish gate needs, as data, so
// the game server's publish worker checks it too: `approval_needed` (the add-on's last publish ask said an approval is
// needed) and a stamp (`approved_by`, `approved_mark` = the set's `draftMark` when approved). Decision table
// (drafts.test.ts "approval gate"): needed + no stamp -> refused "review"; needed + the mark moved -> refused; needed + the
// stamp holds -> published, reviewer = approved_by; not needed -> published, reviewer = approved_by only while it holds.

/** Says whether this set's publish needs an approval (the add-on's ask decides it; the gate checks it under the lock). */
export function requireApproval(store: ContentStore, draftId: number, needed: boolean): void {
  openDraft(store, draftId);
  store.sqlite.prepare("UPDATE drafts SET approval_needed = ? WHERE id = ?").run(needed ? 1 : 0, draftId);
}

/** Stamps an approval by `by` on the set's rows as they are now; null takes the stamp away. */
export function approveDraft(store: ContentStore, draftId: number, by: string | null, now: Date): void {
  openDraft(store, draftId);
  store.sqlite.prepare("UPDATE drafts SET approved_by = ?, approved_mark = ?, updated_at = ? WHERE id = ?")
    .run(by, by === null ? null : draftMark(store, draftId), iso(now), draftId);
}

/** The set's approval as the gate sees it (addon-api 1.14.0 `ChangeSets.approval`): needed, the stamp's name, and whether it holds. */
export function approvalOf(store: ContentStore, draftId: number): { needed: boolean; stamped: boolean; by: string | null; holds: boolean } {
  const r = store.sqlite.prepare("SELECT approval_needed, approved_by, approved_mark FROM drafts WHERE id = ?").get(draftId) as
    { approval_needed: number; approved_by: string | null; approved_mark: string | null } | undefined;
  if (!r) throw new DraftError(`no draft ${draftId}`);
  const stamped = r.approved_mark !== null;
  return { needed: r.approval_needed === 1, stamped, by: stamped ? r.approved_by : null, holds: stamped && r.approved_mark === draftMark(store, draftId) };
}

/** True when the set carries a stamp and its rows are still the ones approved. */
function approvalHeld(store: ContentStore, draftId: number): boolean {
  const r = store.sqlite.prepare("SELECT approved_mark FROM drafts WHERE id = ?").get(draftId) as { approved_mark: string | null } | undefined;
  return !!r?.approved_mark && r.approved_mark === draftMark(store, draftId);
}

/** The step `stepDraft(dir)` would take (undo: the newest done; redo: the oldest undone), as stored. */
function nextStep(store: ContentStore, draftId: number, dir: "undo" | "redo"): { seq: number; rows: string } | undefined {
  return (dir === "undo"
    ? store.sqlite.prepare("SELECT seq, rows FROM draft_steps WHERE draft_id = ? AND undone = 0 ORDER BY seq DESC LIMIT 1")
    : store.sqlite.prepare("SELECT seq, rows FROM draft_steps WHERE draft_id = ? AND undone = 1 ORDER BY seq ASC LIMIT 1")
  ).get(draftId) as { seq: number; rows: string } | undefined;
}

/** The step an undo or redo would take: its seq and the records it touches (`@lazarus/addon-api` ChangeSets.steps.peek). */
export function stepPeek(store: ContentStore, draftId: number, dir: "undo" | "redo"): { seq: number; records: { kind: string; id: string }[] } | undefined {
  const step = nextStep(store, draftId, dir);
  return step && { seq: step.seq, records: (JSON.parse(step.rows) as StepRow[]).map((r) => ({ kind: r.kind, id: r.id })) };
}

/**
 * A draft's staged rows as one hash (`@lazarus/addon-api` ChangeSets.mark): every change row's kind, id, before, after and
 * replacement in key order. The editor's publish schedules stored this hash before 1.12.0 (ops/schedule.ts), so it never changes.
 */
export function draftMark(store: ContentStore, draftId: number): string {
  const rows = store.sqlite.prepare(
    "SELECT kind, id, before, after, replacement FROM draft_changes WHERE draft_id = ? ORDER BY kind, id",
  ).all(draftId);
  return createHash("sha256").update(JSON.stringify(rows)).digest("hex");
}

export interface StepState { canUndo: boolean; canRedo: boolean }

export function stepState(store: ContentStore, draftId: number): StepState {
  const r = store.sqlite.prepare("SELECT SUM(undone = 0) AS done, SUM(undone = 1) AS undone FROM draft_steps WHERE draft_id = ?").get(draftId) as { done: number | null; undone: number | null };
  return { canUndo: (r.done ?? 0) > 0, canRedo: (r.undone ?? 0) > 0 };
}

/** Takes one step back (`undo`) or forward again (`redo`) in an open draft. */
export function stepDraft(store: ContentStore, draftId: number, dir: "undo" | "redo", now: Date, check?: (kind: DraftKind, id: string) => void): void {
  openDraft(store, draftId);
  const db = store.sqlite;
  const step = nextStep(store, draftId, dir);
  if (!step) throw new StepError(dir === "undo" ? "Nothing to undo in this draft." : "Nothing to redo in this draft.");
  const rows = JSON.parse(step.rows) as StepRow[];
  // A refusal from `check` rolls the whole op back (the caller's transaction).
  if (check) for (const r of rows) check(r.kind as DraftKind, r.id);
  for (const r of rows) {
    const want = dir === "undo" ? r.from : r.to;
    db.prepare("DELETE FROM draft_changes WHERE draft_id = ? AND kind = ? AND id = ?").run(draftId, r.kind, r.id);
    if (want) {
      db.prepare("INSERT INTO draft_changes (draft_id, kind, id, before, after, replacement, conflict) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(draftId, r.kind, r.id, want.before, want.after, want.replacement, want.conflict);
    }
  }
  db.prepare("UPDATE draft_steps SET undone = ? WHERE draft_id = ? AND seq = ?").run(dir === "undo" ? 1 : 0, draftId, step.seq);
  touch(store, draftId, now);
}

/**
 * Brings a draft onto the latest revision, record by record. Returns the changes left in conflict (also stored on the
 * change, for the editor to show both sides).
 */
export function rebaseDraft(store: ContentStore, draftId: number, now: Date): { conflicts: DraftChange[]; dropped: number } {
  const d = openDraft(store, draftId);
  const db = store.sqlite;
  let dropped = 0;
  store.transaction(() => {
    if (d.baseRev !== store.revision()) {
      // editor-addon-move M1: a rebase never takes an approval away. A stamp that held before it holds after (re-stamped).
      const held = approvalHeld(store, draftId);
      const rows = db.prepare("SELECT kind, id, before, after, replacement, conflict FROM draft_changes WHERE draft_id = ?").all(draftId) as ChangeRow[];
      for (const r of rows) {
        if (r.conflict !== null) continue; // still waiting on the author
        const published = store.rawText(r.kind, r.id);
        if (same(published, r.before)) continue; // untouched underneath
        if (same(published, r.after)) {
          db.prepare("DELETE FROM draft_changes WHERE draft_id = ? AND kind = ? AND id = ?").run(draftId, r.kind, r.id);
          dropped++;
          continue;
        }
        const merged = mergeFields(r.kind, r.before, r.after, published);
        if (merged === null) {
          db.prepare("UPDATE draft_changes SET conflict = ? WHERE draft_id = ? AND kind = ? AND id = ?").run(published ?? "", draftId, r.kind, r.id);
        } else if (same(merged, published)) {
          db.prepare("DELETE FROM draft_changes WHERE draft_id = ? AND kind = ? AND id = ?").run(draftId, r.kind, r.id);
          dropped++;
        } else {
          // ADR-0038 rule 7: the two sides changed different fields; the draft now sits on the new record with its own fields.
          db.prepare("UPDATE draft_changes SET before = ?, after = ? WHERE draft_id = ? AND kind = ? AND id = ?").run(published, merged, draftId, r.kind, r.id);
        }
      }
      db.prepare("UPDATE drafts SET base_rev = ?, updated_at = ? WHERE id = ?").run(store.revision(), iso(now), draftId);
      // Undo never crosses a publish: the steps before this rebase describe rows a publish has since rewritten.
      db.prepare("DELETE FROM draft_steps WHERE draft_id = ?").run(draftId);
      if (held) db.prepare("UPDATE drafts SET approved_mark = ? WHERE id = ?").run(draftMark(store, draftId), draftId);
    }
  });
  return { conflicts: draftChanges(store, draftId).filter((c) => c.conflict), dropped };
}

/**
 * Says a draft's changes were made from revision `base.rev` of this world (a copy of it worked on elsewhere, editor-local-app):
 * each row's `before` becomes the record as that revision had it, read from history, and a rebase then treats what was
 * published since as for any draft begun there: other fields merge, the same fields are a conflict. The hash proves the
 * revision is this world's own; undefined (nothing written) when it is not. For a draft just filled, with no conflict yet.
 */
export function startDraftFrom(store: ContentStore, draftId: number, base: { rev: number; hash: string | null }, now: Date): { conflicts: DraftChange[]; dropped: number } | undefined {
  openDraft(store, draftId);
  const at = getPublish(store, base.rev);
  if (!at || !base.hash || at.hash !== base.hash) return undefined;
  const db = store.sqlite;
  return store.transaction(() => {
    const first = db.prepare("SELECT before FROM history WHERE kind = ? AND id = ? AND rev > ? ORDER BY rev LIMIT 1");
    for (const r of db.prepare("SELECT kind, id FROM draft_changes WHERE draft_id = ?").all(draftId) as { kind: string; id: string }[]) {
      const since = first.get(r.kind, r.id, base.rev) as { before: string | null } | undefined;
      if (since) db.prepare("UPDATE draft_changes SET before = ? WHERE draft_id = ? AND kind = ? AND id = ?").run(since.before, draftId, r.kind, r.id);
    }
    db.prepare("UPDATE drafts SET base_rev = ? WHERE id = ?").run(base.rev, draftId);
    return rebaseDraft(store, draftId, now);
  });
}

const isObj = (v: unknown): v is Rec => !!v && typeof v === "object" && !Array.isArray(v);

/** The top-level fields whose values differ between two records (a field one lacks counts as changed). */
function changedFields(a: Rec, b: Rec): Set<string> {
  const out = new Set<string>();
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (!isDeepStrictEqual(a[k], b[k])) out.add(k);
  return out;
}

/**
 * The fields a rebase cannot carry over (ADR-0038 rule 7): changed by the draft (`before` -> `after`) and by a publish since
 * (`before` -> `published`), to different values. Null when it is not a per-field case: an add or a delete on either side,
 * or a record that is not an object (a strings slot).
 */
export function conflictFields(before: Rec | null, after: Rec | null, published: Rec | null): string[] | null {
  if (!isObj(before) || !isObj(after) || !isObj(published)) return null;
  const theirs = changedFields(before, published);
  return [...changedFields(before, after)].filter((k) => theirs.has(k) && !isDeepStrictEqual(after[k], published[k])).sort();
}

/**
 * A record whose draft side and published side both moved from `before` (ADR-0038 rule 7, amending ADR-0033 rule 4): when
 * they changed different fields (or the same field the same way), the published record with the draft's fields over it.
 * Null = a conflict the author settles: a field changed both ways, an add or delete on either side, or a merge the kind's
 * schema refuses (fields that only hold together).
 */
function mergeFields(kind: DraftKind, before: string | null, after: string | null, published: string | null): string | null {
  if (before === null || after === null || published === null) return null;
  const [b, a, p] = [JSON.parse(before), JSON.parse(after), JSON.parse(published)] as unknown[];
  if (!isObj(b) || !isObj(a) || !isObj(p)) return null;
  if (conflictFields(b, a, p)!.length) return null;
  const merged: Rec = { ...p };
  for (const k of changedFields(b, a)) {
    if (k in a) merged[k] = a[k];
    else delete merged[k];
  }
  if (isOriginalsKind(kind)) return null; // one field: a change both ways is always the author's to settle
  return validateRecord(SCHEMAS[kind], merged).length ? null : JSON.stringify(merged);
}

/** Settles a conflict: "mine" keeps the draft's record over the newly published one; "theirs" drops the change. */
export function resolveConflict(store: ContentStore, draftId: number, kind: DraftKind, id: string, take: "mine" | "theirs", now: Date): void {
  openDraft(store, draftId);
  const db = store.sqlite;
  const row = db.prepare("SELECT after, conflict FROM draft_changes WHERE draft_id = ? AND kind = ? AND id = ?").get(draftId, kind, id) as
    | { after: string | null; conflict: string | null }
    | undefined;
  if (!row || row.conflict === null) throw new DraftError(`${kind} ${id} is not in conflict in draft ${draftId}`);
  if (take === "theirs" || same(store.rawText(kind, id), row.after)) {
    db.prepare("DELETE FROM draft_changes WHERE draft_id = ? AND kind = ? AND id = ?").run(draftId, kind, id);
  } else {
    db.prepare("UPDATE draft_changes SET before = ?, conflict = NULL WHERE draft_id = ? AND kind = ? AND id = ?")
      .run(store.rawText(kind, id), draftId, kind, id);
  }
  touch(store, draftId, now);
}

// ---- check + publish ------------------------------------------------------------------------------------------------

function applyChanges(store: ContentStore, changes: readonly DraftChange[], rev: number): void {
  for (const c of changes) {
    if (c.after === null) store.delete(c.kind, c.id);
    else store.put(c.kind, c.after, rev, c.id);
  }
}

/**
 * Lays the draft's changes into `store` for good (editor-sandbox-play-map-data: the sandbox's map files are built from the
 * would-be world). Only for a private copy (`ContentStore.memoryCopyOf`), never a world's file.
 */
export function applyDraftToCopy(store: ContentStore, draftId: number): void {
  store.transaction(() => applyChanges(store, draftChanges(store, draftId), store.revision() + 1));
}

const ROLLBACK = Symbol("rollback");

/** Runs `read` on the would-be world (base + the draft's changes) inside a transaction that is always rolled back. */
export function withDraftApplied<T>(store: ContentStore, draftId: number, read: () => T): T {
  const changes = draftChanges(store, draftId);
  let out: T | undefined;
  try {
    store.transaction(() => {
      applyChanges(store, changes, store.revision() + 1);
      out = read();
      throw ROLLBACK;
    });
  } catch (e) {
    if (e !== ROLLBACK) throw e;
  }
  return out as T;
}

function deletesOf(changes: readonly DraftChange[]): DraftDelete[] {
  return changes
    .filter((c): c is DraftChange & { kind: ContentKind } => c.after === null && !isOriginalsKind(c.kind))
    .map((c) => ({ kind: c.kind, id: c.id, ...(c.replacement !== undefined ? { replacement: c.replacement } : {}) }));
}

/**
 * Checks the would-be world (base + draft) without publishing it: the draft is applied inside a transaction that is
 * always rolled back. `live` = what live and saved state points at (world/liveUse.ts `serverLiveUse`); it is required so
 * no caller skips the delete check by accident (a tool with no world passes an explicit empty `LiveUse`).
 * Assumes the draft is rebased (publish does that first).
 */
export function checkDraft(store: ContentStore, draftId: number, live: LiveUse): DraftCheck {
  const changes = draftChanges(store, draftId);
  const conflicts = changes.filter((c) => c.conflict);
  const base = checkWorld({ store });
  let draft: Issue[] = [];
  try {
    store.transaction(() => {
      applyChanges(store, changes, store.revision() + 1);
      draft = checkWorld({ store, deletes: deletesOf(changes), live });
      throw ROLLBACK;
    });
  } catch (e) {
    if (e !== ROLLBACK) throw e;
  }
  const cmp = compareToBase(base, draft);
  const restartOnly = changes.filter((c) => isOriginalsKind(c.kind) || RESTART_KINDS.has(c.kind)).map((c) => ({ kind: c.kind, id: c.id }));
  return { issues: cmp.issues, fixed: cmp.fixed, conflicts, blocked: cmp.blocked || conflicts.length > 0, restartOnly };
}

export interface PublishOptions {
  author: string;
  now: Date;
  /** See `checkDraft`. */
  live: LiveUse;
  /** The world folder's backups directory (`<world>/backups`). */
  backupDir: string;
  retention?: BackupRetention;
}

/**
 * Publishes a draft (ADR-0033 rule 4): rebase, check, back up, apply, stamp. Refuses (nothing written, no backup kept) on
 * conflicts or on an issue the draft adds. `preparePublish` then `commit` at once.
 */
export function publishDraft(store: ContentStore, draftId: number | readonly number[], o: PublishOptions): PublishResult {
  const p = preparePublish(store, draftId, o);
  return "commit" in p ? p.commit() : p;
}

/**
 * A publish written but not committed: its transaction stays open on `store` until `commit` or `rollback`, so the caller
 * can decide at a moment of its choosing (the live publisher re-checks what the running world holds at its step boundary,
 * SYS-platform-beta/editor-live-apply-window-holders). While it is open the store's write lock is held: nothing else may
 * write content.db, so decide promptly.
 */
export interface PreparedPublish {
  rev: number;
  hash: string;
  backup: string;
  check: DraftCheck;
  /** A bundle's drafts in order, each with its revision and check (absent for one draft). */
  bundle?: BundlePart[];
  /** Commits, folds the WAL in and prunes old backups. A throw leaves the store as it was (rolled back, backup removed). */
  commit(): Extract<PublishResult, { ok: true }>;
  /** Drops the write and its backup; the draft stays open. */
  rollback(): void;
}

export function preparePublish(
  store: ContentStore,
  draftIds: number | readonly number[],
  o: PublishOptions,
): PreparedPublish | Extract<PublishResult, { ok: false }> {
  const ids = typeof draftIds === "number" ? [draftIds] : [...draftIds];
  if (!ids.length || ids.length > BUNDLE_MAX || new Set(ids).size !== ids.length) {
    throw new DraftError(`a publish takes 1 to ${BUNDLE_MAX} different drafts`);
  }
  const bundled = ids.length > 1;
  // Alone, the draft is rebased and checked before anything is written, and a rebase's conflict marks stay for its author.
  // In a bundle each draft is rebased and checked inside the write, over the drafts before it (a later draft that changes a
  // field an earlier one changed is a conflict; an issue only the two together make blocks): see the loop below.
  let soloCheck: DraftCheck | undefined;
  if (!bundled) {
    const d = getDraft(store, ids[0]!);
    if (!d || d.state !== "open") return { ok: false, reason: "not-open" };
    const { conflicts } = rebaseDraft(store, d.id, o.now);
    if (conflicts.length) return { ok: false, reason: "conflicts" };
    if (!draftChanges(store, d.id).length) return { ok: false, reason: "empty" };
    soloCheck = checkDraft(store, d.id, o.live);
    if (soloCheck.blocked) return { ok: false, reason: "blocked", check: soloCheck };
  }

  const from = store.revision();
  mkdirSync(o.backupDir, { recursive: true });
  const backup = `content.r${from}.${(store.contentHash() ?? "nohash").slice(0, 8)}.${backupStamp(o.now)}.pre-publish.db`;
  const backupPath = resolve(o.backupDir, backup);
  if (existsSync(backupPath)) rmSync(backupPath);
  store.backupTo(backupPath);
  // its editor twin (editor-addon-move M2): the editor's rows as they were before this publish, pruned with it
  const editorBackup = resolve(o.backupDir, editorTwinName(backup)!);
  if (!store.sqlite.memory) copyEditorDb(store.sqlite.name, editorBackup);

  let hash = "";
  const db = store.sqlite;
  const abandon = () => {
    if (db.inTransaction) db.exec("ROLLBACK");
    rmSync(backupPath, { force: true }); // the store is as it was; the backup of it is not needed
    rmSync(editorBackup, { force: true });
  };
  const parts: BundlePart[] = [];
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const draftId of ids) {
      const rev = from + parts.length + 1;
      const d = getDraft(store, draftId);
      const refuse = (r: Extract<PublishResult, { ok: false }>) => {
        abandon();
        return bundled ? { ...r, draftId } : r;
      };
      if (!d || d.state !== "open") return refuse({ ok: false, reason: "not-open" });
      let check = soloCheck;
      if (bundled) {
        if (rebaseDraft(store, draftId, o.now).conflicts.length) {
          abandon();
          rebaseDraft(store, draftId, o.now); // keep the marks against the world itself for the author (none if only the bundle clashed)
          return { ok: false, reason: "conflicts", draftId };
        }
        if (!draftChanges(store, draftId).length) return refuse({ ok: false, reason: "empty" });
        check = checkDraft(store, draftId, o.live);
        if (check.blocked) return refuse({ ok: false, reason: "blocked", check });
      }
      // The approval gate, under the write lock (editor-addon-move M1; editor-review-flow S1): the add-on's ask said whether
      // this set needs an approval (`requireApproval`); one is there when a stamp (`approveDraft`) holds for the set's rows as
      // they are now. An edit or a withdrawn approval since cleared the stamp or moved the mark: refuse. No edit can land
      // after this point (the lock), so the changes read below are the ones the approval covered. Data only, so the game
      // server's publish worker runs the same check.
      const gate = db.prepare("SELECT approval_needed, approved_by FROM drafts WHERE id = ?").get(draftId) as { approval_needed: number; approved_by: string | null };
      const held = approvalHeld(store, draftId);
      if (gate.approval_needed && !held) return refuse({ ok: false, reason: "review" });
      const changes = draftChanges(store, draftId);
      applyChanges(store, changes, rev);
      const hist = db.prepare("INSERT INTO history (rev, kind, id, before, after, replacement) VALUES (?, ?, ?, ?, ?, ?)");
      for (const c of changes) {
        hist.run(rev, c.kind, c.id, c.before && JSON.stringify(c.before), c.after && JSON.stringify(c.after), c.replacement ?? null);
      }
      hash = store.stampRevision(rev);
      // ADR-0038 rule 9: the reviewer whose approval this draft carries (while the stamp still holds).
      db.prepare("INSERT INTO publishes (rev, at, author, draft_id, name, hash, backup, undo_of, reviewer, bundle) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run(rev, iso(o.now), o.author, draftId, d.name, hash, backup, d.undoOf, held ? gate.approved_by : null, bundled ? from + 1 : null);
      db.prepare("UPDATE drafts SET state = 'published', updated_at = ? WHERE id = ?").run(iso(o.now), draftId);
      parts.push({ draftId, rev, check: check! });
    }
  } catch (e) {
    abandon();
    throw e;
  }
  const rev = from + parts.length;
  const check = parts[parts.length - 1]!.check;
  let settled = false;
  const settle = () => {
    if (settled) throw new DraftError("this publish was already committed or rolled back");
    settled = true;
  };
  return {
    rev,
    hash,
    backup,
    check,
    ...(bundled ? { bundle: parts } : {}),
    commit() {
      settle();
      try {
        db.exec("COMMIT");
      } catch (e) {
        abandon();
        throw e;
      }
      store.checkpoint();
      const pruned = pruneBackups(o.backupDir, o.now, o.retention);
      return { ok: true, rev, hash, backup, check, pruned, ...(bundled ? { bundle: parts } : {}) };
    },
    rollback() {
      settle();
      abandon();
    },
  };
}

// ---- history + undo -------------------------------------------------------------------------------------------------

interface PublishRow {
  rev: number;
  at: string;
  author: string;
  draft_id: number | null;
  name: string;
  hash: string;
  backup: string | null;
  undo_of: number | null;
  reviewer: string | null;
  bundle: number | null;
}

/** Publishes, newest first. */
export function listPublishes(store: ContentStore, limit = 50): PublishInfo[] {
  return (store.sqlite.prepare("SELECT * FROM publishes ORDER BY rev DESC LIMIT ?").all(limit) as PublishRow[]).map(toPublish);
}

/** One publish, or undefined when revision `rev` was never published here. */
export function getPublish(store: ContentStore, rev: number): PublishInfo | undefined {
  const r = store.sqlite.prepare("SELECT * FROM publishes WHERE rev = ?").get(rev) as PublishRow | undefined;
  return r && toPublish(r);
}

const toPublish = (r: PublishRow): PublishInfo => ({
  rev: r.rev,
  at: r.at,
  author: r.author,
  draftId: r.draft_id,
  name: r.name,
  hash: r.hash,
  backup: r.backup,
  undoOf: r.undo_of,
  reviewer: r.reviewer,
  bundle: r.bundle,
});

interface HistoryRow {
  rev: number;
  kind: DraftKind;
  id: string;
  before: string | null;
  after: string | null;
  replacement: string | null;
}

const toHistory = (r: HistoryRow): HistoryEntry => ({
  rev: r.rev,
  kind: r.kind,
  id: r.id,
  before: parse(r.before),
  after: parse(r.after),
  ...(r.replacement !== null ? { replacement: r.replacement } : {}),
});

/** The changes one publish made. */
export function publishChanges(store: ContentStore, rev: number): HistoryEntry[] {
  return (store.sqlite.prepare("SELECT * FROM history WHERE rev = ? ORDER BY kind, id").all(rev) as HistoryRow[]).map(toHistory);
}

/** A record's published changes, newest first. */
export function recordHistory(store: ContentStore, kind: DraftKind, id: string): HistoryEntry[] {
  return (store.sqlite.prepare("SELECT * FROM history WHERE kind = ? AND id = ? ORDER BY rev DESC").all(kind, id) as HistoryRow[]).map(toHistory);
}

/**
 * Undo (ADR-0033 rule 5): a new draft that puts back what revision `rev` changed (all of it, or `only` some records). A
 * record changed again since then is staged as a conflict, so the author sees the later change before overwriting it.
 * Undoing an add deletes the record; if live state uses it by then, publish asks for a replacement like any delete.
 */
export function undoPublish(
  store: ContentStore,
  rev: number,
  o: { author: string; now: Date; only?: readonly { kind: DraftKind; id: string }[] },
): number {
  const entries = publishChanges(store, rev).filter((e) => !o.only || o.only.some((k) => k.kind === e.kind && k.id === e.id));
  if (!entries.length) throw new DraftError(`revision ${rev} has no recorded changes to undo`);
  const draftId = createDraft(store, { name: `undo revision ${rev}`, author: o.author, now: o.now, undoOf: rev });
  const ins = store.sqlite.prepare(
    "INSERT INTO draft_changes (draft_id, kind, id, before, after, replacement, conflict) VALUES (?, ?, ?, ?, ?, NULL, ?)",
  );
  store.transaction(() => {
    for (const e of entries) {
      const wrote = e.after && JSON.stringify(e.after);
      const published = store.rawText(e.kind, e.id);
      const target = e.before && JSON.stringify(e.before);
      if (same(published, target)) continue; // already back
      // The record as `rev` left it is the expected base. A later publish that changed other fields merges (ADR-0038 rule 7);
      // one that changed the same fields another way is a conflict to settle.
      if (same(published, wrote)) {
        ins.run(draftId, e.kind, e.id, wrote, target, null);
        continue;
      }
      const merged = mergeFields(e.kind, wrote, target, published);
      if (merged === null) ins.run(draftId, e.kind, e.id, wrote, target, published ?? "");
      else if (!same(merged, published)) ins.run(draftId, e.kind, e.id, published, merged, null);
    }
  });
  return draftId;
}

// ---- backups --------------------------------------------------------------------------------------------------------

/** Keep the backups of the last `lastPublishes` publishes, plus the newest of each day for `days` days (owner s564). */
export interface BackupRetention {
  lastPublishes: number;
  days: number;
}
export const DEFAULT_RETENTION: BackupRetention = { lastPublishes: 20, days: 30 };

/** `YYYYMMDD-HHMMSS` in UTC: sorts by time, and the day is its first 8 characters. */
function backupStamp(d: Date): string {
  return iso(d).replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
}

const PUBLISH_BACKUP = /^content\.r(\d+)\.[0-9a-z]+\.(\d{8})-(\d{6})\.pre-publish\.db$/;

/**
 * Prunes publish backups by the retention rule; returns the removed file names. Only `*.pre-publish.db` files are pruned
 * (an import's `pre-import` backup may be the only copy of an older world's history, so it stays).
 */
export function pruneBackups(dir: string, now: Date, keep: BackupRetention = DEFAULT_RETENTION): string[] {
  if (!existsSync(dir)) return [];
  const files = readdirSync(dir)
    .map((name) => ({ name, m: PUBLISH_BACKUP.exec(name) }))
    .filter((f): f is { name: string; m: RegExpExecArray } => f.m !== null && statSync(join(dir, f.name)).isFile())
    .map((f) => ({ name: f.name, rev: Number(f.m[1]), day: f.m[2], stamp: `${f.m[2]}${f.m[3]}` }))
    .sort((a, b) => b.rev - a.rev || b.stamp.localeCompare(a.stamp));
  const kept = new Set(files.slice(0, keep.lastPublishes).map((f) => f.name));
  const oldestDay = backupStamp(new Date(now.getTime() - (keep.days - 1) * 86_400_000)).slice(0, 8);
  const daysSeen = new Set<string>();
  for (const f of files) {
    if (f.day < oldestDay || daysSeen.has(f.day)) continue;
    daysSeen.add(f.day);
    kept.add(f.name);
  }
  const removed: string[] = [];
  for (const f of files) {
    if (kept.has(f.name)) continue;
    rmSync(join(dir, f.name));
    rmSync(join(dir, editorTwinName(f.name)!), { force: true }); // its editor twin (M2)
    removed.push(f.name);
  }
  return removed;
}
