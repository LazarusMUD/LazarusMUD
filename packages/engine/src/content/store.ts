import { immediateTx } from "../data/db/tx.js";
import type { CommandWords } from "../shared/commandTable.js";
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import type { RawContent } from "../data/loader.js";
import type { WorldJson } from "../data/worldData.js";
import { CONTENT_KINDS, SCHEMAS, refSpecs, type ContentKind, type FieldSpec, type RawRecord } from "@lazarus/game-model";
import { extractRefs, validateRecord, type RefRow } from "@lazarus/game-model";
import type { DanglingEdge } from "./xref.js";
import { scriptRefs } from "./scriptRefs.js";
import type { TextBlock } from "../types/templates.js";
import { log } from "@lazarus/protocol/log";
import { isOriginalsKind, ORIGINALS_EDITED, originalProblems, type OriginalsKind } from "../originals/originalsEdits.js";

/**
 * A kind a change set stages: a content kind, or a world's words or tables (originals/originalsEdits.ts), which the store
 * keeps in its `originals_text` / `originals_tables` rows rather than in `records`.
 */
export type DraftKind = ContentKind | OriginalsKind;

/*
 * A world's content store (ADR-0033 rules 1, 2 and 6; SYS-platform-beta/editor-p1-schema): one SQLite `content.db` in the
 * world's folder. One row per record `(kind, id, seq, rev, data)`: `data` is the raw record as its JSON import file holds it
 * (@lazarus/game-model, schema.ts), `seq` keeps the import order (the loader's Maps and lists follow it), `rev` is the content revision
 * the record last changed in. `refs` is rebuilt for a record on every write and answers "where is this used".
 *
 * Drafts, publish and history (ADR-0033 rules 3-5; SYS-platform-beta/editor-p1-publish-history) live in the same file
 * (`drafts`, `draft_changes`, `publishes`, `history`); content/drafts.ts owns them. `records` is always the published
 * revision: nothing writes it except an import or a publish.
 */

export const CONTENT_DB_FILE = "content.db";

/** A record write the schema refused. */
/** A record that fails its kind's schema (`@lazarus/addon-api` ChangeSetRefusal `invalid`). */
export class ContentValidationError extends Error {
  readonly refused = "change-set" as const;
  readonly refusal = "invalid" as const;
  constructor(
    readonly kind: DraftKind,
    readonly id: string,
    readonly problems: string[],
  ) {
    super(`${kind} ${id}: ${problems.join("; ")}`);
  }
}

// Appended only, never edited: a store runs the ones past its `user_version` (the players.db rule; each is safe to re-run).
// An entry is SQL, or a function for a step plain SQL cannot guard (ALTER TABLE ADD COLUMN has no IF NOT EXISTS).
type Migration = string | ((db: Database.Database) => void);
const addColumn = (db: Database.Database, table: string, column: string, decl: string): void => {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${decl}`);
};
const MIGRATIONS: Migration[] = [
  `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS records (
     kind TEXT NOT NULL, id TEXT NOT NULL, seq INTEGER NOT NULL, rev INTEGER NOT NULL, data TEXT NOT NULL,
     PRIMARY KEY (kind, id));
   CREATE INDEX IF NOT EXISTS records_seq ON records (kind, seq);
   CREATE TABLE IF NOT EXISTS refs (
     kind TEXT NOT NULL, id TEXT NOT NULL, field TEXT NOT NULL, ref_kind TEXT NOT NULL, ref_id TEXT NOT NULL);
   CREATE INDEX IF NOT EXISTS refs_from ON refs (kind, id);
   CREATE INDEX IF NOT EXISTS refs_to ON refs (ref_kind, ref_id);`,
  // ADR-0033 rules 3-5 (content/drafts.ts). A change's `before`/`after` is the record's JSON, NULL = absent. `conflict` is
  // what a rebase found published where the draft expected `before`: NULL = no conflict, '' = the record is gone, else its JSON.
  `CREATE TABLE IF NOT EXISTS drafts (
     id INTEGER PRIMARY KEY, name TEXT NOT NULL, author TEXT NOT NULL, base_rev INTEGER NOT NULL,
     state TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, undo_of INTEGER);
   CREATE TABLE IF NOT EXISTS draft_changes (
     draft_id INTEGER NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL, before TEXT, after TEXT, replacement TEXT,
     conflict TEXT, PRIMARY KEY (draft_id, kind, id));
   CREATE TABLE IF NOT EXISTS publishes (
     rev INTEGER PRIMARY KEY, at TEXT NOT NULL, author TEXT NOT NULL, draft_id INTEGER, name TEXT NOT NULL,
     hash TEXT NOT NULL, backup TEXT, undo_of INTEGER);
   CREATE TABLE IF NOT EXISTS history (
     rev INTEGER NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL, before TEXT, after TEXT, replacement TEXT,
     PRIMARY KEY (rev, kind, id));`,
  // Editor-only tables (ADR-0033 amendment; SYS-platform-beta/editor-ops-layer slice 2, ideas/editor-experience.md §8).
  // Nothing the engine loads reads them: the content hash and GameData come from `records` alone.
  // editor_ops: the op log (content/ops/apply.ts), one row per applied op: who (actor id + name, the role it acted with),
  //   via which route, when, and what (the op's name, draft, kind, record id, and the op itself as JSON).
  // editor_areas / editor_area_rooms: named room sets ("map/room" ids), the unit of a Builder's area scope (ADR-0038 rule 3).
  // editor_comments / editor_review: empty until the review row (ADR-0038 rules 2, 5, 8); a verdict is "approved" or
  //   "changes". Soft locks (rule 6) are no table: they are the open drafts' own changes.
  `CREATE TABLE IF NOT EXISTS editor_ops (
     id INTEGER PRIMARY KEY, at TEXT NOT NULL, actor TEXT NOT NULL, actor_name TEXT NOT NULL, role TEXT NOT NULL,
     via TEXT NOT NULL, op TEXT NOT NULL, draft_id INTEGER, kind TEXT, record_id TEXT, body TEXT NOT NULL);
   CREATE INDEX IF NOT EXISTS editor_ops_draft ON editor_ops (draft_id, id);
   CREATE INDEX IF NOT EXISTS editor_ops_record ON editor_ops (kind, record_id, id);
   CREATE TABLE IF NOT EXISTS editor_areas (
     id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, created_by TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS editor_area_rooms (
     area_id INTEGER NOT NULL, room TEXT NOT NULL, PRIMARY KEY (area_id, room));
   CREATE INDEX IF NOT EXISTS editor_area_rooms_room ON editor_area_rooms (room);
   CREATE TABLE IF NOT EXISTS editor_comments (
     id INTEGER PRIMARY KEY, draft_id INTEGER NOT NULL, kind TEXT, record_id TEXT, field TEXT, parent_id INTEGER,
     author TEXT NOT NULL, at TEXT NOT NULL, body TEXT NOT NULL, resolved_at TEXT);
   CREATE TABLE IF NOT EXISTS editor_review (
     id INTEGER PRIMARY KEY, draft_id INTEGER NOT NULL, reviewer TEXT NOT NULL, at TEXT NOT NULL, verdict TEXT NOT NULL,
     note TEXT);`,
  // The world's original game text and fact tables (import-dll-originals, ADR-0040 rule 1; contract
  // mmud/docs/ideas/dll-originals.md §a): the operator's DLL data segments as stored in the file, every string run in them
  // by "<sel>:<off>" id, and each fact table as JSON. Written only by writeOriginals (one transaction with its meta keys);
  // nothing in `records` changes, so the content hash, drafts and publish are untouched.
  `CREATE TABLE IF NOT EXISTS originals_segments (
     selector INTEGER PRIMARY KEY, seg_index INTEGER NOT NULL, bytes BLOB NOT NULL);
   CREATE TABLE IF NOT EXISTS originals_text (id TEXT PRIMARY KEY, bytes BLOB NOT NULL);
   CREATE TABLE IF NOT EXISTS originals_tables (name TEXT PRIMARY KEY, data TEXT NOT NULL);`,
  // Per-draft undo (SYS-platform-beta/editor-forms-every-kind S4, content/drafts.ts `recordStep` / `stepDraft`): one row per
  // op that changed a draft, `rows` = JSON [{kind, id, from, to}] with each touched change row before and after (null =
  // no change row). `undone` = 1 once stepped back (redo takes it again). Editor-only: nothing the engine loads reads it.
  `CREATE TABLE IF NOT EXISTS draft_steps (
     draft_id INTEGER NOT NULL, seq INTEGER NOT NULL, undone INTEGER NOT NULL DEFAULT 0, rows TEXT NOT NULL,
     PRIMARY KEY (draft_id, seq));`,
  // An area's note (such as a level band) and colour (editor-map-build S3, owner s741 picks: New Area = name + note +
  // colour). `colour` is one of the editor's eight theme-safe keys (game-model areaColours.ts); null = the editor picks one.
  (db) => {
    addColumn(db, "editor_areas", "note", "TEXT NOT NULL DEFAULT ''");
    addColumn(db, "editor_areas", "colour", "TEXT");
  },
  // Review (SYS-platform-beta/editor-review-flow S1; ADR-0038 rules 5, 8, 9). `drafts.review` = where an open draft is in
  // review: editing | ready | changes | approved (Published / Discarded stay `state`); `drafts.needs_review` = 1 when
  // its last publish ask needed an approval (drafts.ts preparePublish checks it again under the write lock). `publishes.reviewer` = the name of
  // the reviewer whose approval the published draft carried (null = published without one). The world's review setting is
  // the meta key `review_mode`. A review or comment row keeps the actor's name beside its id. Editor data: nothing the engine loads reads them.
  (db) => {
    addColumn(db, "drafts", "review", "TEXT NOT NULL DEFAULT 'editing'");
    addColumn(db, "drafts", "needs_review", "INTEGER NOT NULL DEFAULT 0");
    addColumn(db, "publishes", "reviewer", "TEXT");
    addColumn(db, "editor_review", "reviewer_name", "TEXT NOT NULL DEFAULT ''");
    addColumn(db, "editor_comments", "author_name", "TEXT NOT NULL DEFAULT ''");
  },
  // Bundle publish (SYS-platform-beta/editor-review-flow S3, ADR-0038 rule 2 "bundle drafts"): several drafts published in
  // one write as consecutive revisions, all or none. `publishes.bundle` = the bundle's first revision on each of its rows
  // (null = published alone). Editor data: nothing the engine loads reads it.
  (db) => addColumn(db, "publishes", "bundle", "INTEGER"),
  // Scheduled publish (SYS-platform-beta/editor-review-flow S3b; content/ops/schedule.ts). `at` = UTC ISO time, null = at the
  // next restart; `by_*` = who asked (the publish runs as them); state waiting | running | done | refused | cancelled;
  // `outcome` = JSON ({rev} or {reason, message}). A schedule's drafts, in publish order. Editor data: the world load never reads it.
  (db) => {
    db.exec(`CREATE TABLE IF NOT EXISTS publish_schedules (
      id INTEGER PRIMARY KEY, at TEXT, by_id TEXT NOT NULL, by_name TEXT NOT NULL, by_role TEXT NOT NULL,
      created_at TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'waiting', ran_at TEXT, outcome TEXT
    );
    CREATE INDEX IF NOT EXISTS publish_schedules_state ON publish_schedules (state, at);
    CREATE TABLE IF NOT EXISTS publish_schedule_drafts (
      schedule_id INTEGER NOT NULL REFERENCES publish_schedules(id), draft_id INTEGER NOT NULL, pos INTEGER NOT NULL,
      PRIMARY KEY (schedule_id, draft_id)
    );
    CREATE INDEX IF NOT EXISTS publish_schedule_drafts_draft ON publish_schedule_drafts (draft_id);`);
  },
  // A set draft's changes as they were when its time was set (owner s750, open question 2 answer b): `mark` = a hash of its
  // draft_changes rows then (content/ops/schedule.ts draftMark); a run refuses a draft that moved since, unless it was
  // approved again. Null on schedules made before this column. Editor data: the world load never reads it.
  (db) => addColumn(db, "publish_schedule_drafts", "mark", "TEXT"),
  // editor-addon-move M1 (mmud/docs/ideas/editor-addon.md §8): an undo step's area half leaves core's draft_steps for the
  // editor's own table (content/ops/stepAreas.ts): `rows` = JSON [{room, from, to}] (area ids; null = in none), the areas
  // the step's rooms were in before and after it. Steps recorded before this kept them inside draft_steps.rows as "@area"
  // rows: moved here, and the step keeps only its change rows. Editor data: the world load never reads it.
  (db) => {
    db.exec(`CREATE TABLE IF NOT EXISTS editor_step_areas (
      draft_id INTEGER NOT NULL, seq INTEGER NOT NULL, rows TEXT NOT NULL, PRIMARY KEY (draft_id, seq));`);
    const steps = db.prepare("SELECT draft_id, seq, rows FROM draft_steps WHERE rows LIKE '%\"@area\"%'").all() as { draft_id: number; seq: number; rows: string }[];
    const put = db.prepare("INSERT OR REPLACE INTO editor_step_areas (draft_id, seq, rows) VALUES (?, ?, ?)");
    const keep = db.prepare("UPDATE draft_steps SET rows = ? WHERE draft_id = ? AND seq = ?");
    for (const st of steps) {
      const all = JSON.parse(st.rows) as { kind: string; id: string; from: unknown; to: unknown }[];
      const areas = all.filter((r) => r.kind === "@area");
      if (!areas.length) continue;
      put.run(st.draft_id, st.seq, JSON.stringify(areas.map((r) => ({ room: r.id, from: r.from, to: r.to }))));
      keep.run(JSON.stringify(all.filter((r) => r.kind !== "@area")), st.draft_id, st.seq);
    }
  },
  // editor-addon-move M1 (mmud/docs/ideas/editor-addon.md §8): the publish gate's approval as core data, read by the gate in
  // either process (content/drafts.ts "the approval stamp"): `approval_needed` (was `needs_review`), and a stamp
  // `approved_by` + `approved_mark` (the set's draftMark when approved; null = none). The review word moves to the editor's
  // `editor_draft_review` (ops/draftReview.ts). Copied once: an approved open draft is stamped with its latest approving
  // reviewer's name and its rows as they are now. `drafts.review` / `needs_review` stay, unread, until the addon-api 2.0.0 migration drops them.
  (db) => {
    addColumn(db, "drafts", "approval_needed", "INTEGER NOT NULL DEFAULT 0");
    addColumn(db, "drafts", "approved_by", "TEXT");
    addColumn(db, "drafts", "approved_mark", "TEXT");
    db.exec(`CREATE TABLE IF NOT EXISTS editor_draft_review (draft_id INTEGER PRIMARY KEY, review TEXT NOT NULL);`);
    // re-run safety: once the addon-api 2.0.0 migration below dropped the old columns there is nothing left to copy
    if (!(db.prepare("PRAGMA table_info(drafts)").all() as { name: string }[]).some((c) => c.name === "review")) return;
    db.exec(`INSERT OR IGNORE INTO editor_draft_review (draft_id, review) SELECT id, review FROM drafts WHERE review <> 'editing';
      UPDATE drafts SET approval_needed = needs_review;`);
    const approved = db.prepare("SELECT id FROM drafts WHERE state = 'open' AND review = 'approved' AND approved_mark IS NULL").all() as { id: number }[];
    const rows = db.prepare("SELECT kind, id, before, after, replacement FROM draft_changes WHERE draft_id = ? ORDER BY kind, id");
    const by = db.prepare("SELECT reviewer_name FROM editor_review WHERE draft_id = ? AND verdict = 'approved' ORDER BY id DESC LIMIT 1");
    const stamp = db.prepare("UPDATE drafts SET approved_by = ?, approved_mark = ? WHERE id = ?");
    for (const { id } of approved) {
      // the same hash as drafts.ts draftMark (store.ts cannot import drafts.ts)
      const mark = createHash("sha256").update(JSON.stringify(rows.all(id))).digest("hex");
      stamp.run((by.get(id) as { reviewer_name: string } | undefined)?.reviewer_name ?? null, mark, id);
    }
  },
  // editor-addon-move M3 part 4b (addon-api 1.20.0 `ChangeSets.publishAtBoot`; content/bootPublish.ts): a publish set for
  // the game server's next boot, which core runs before the world loads (add-ons load on the host, too late for that).
  // `change_sets` = JSON ids in publish order; `marks` = JSON [mark] of each when it was set; state waiting | running | done
  // | refused | cancelled; `outcome` = JSON ({rev} or {reason, message, changeSet?}). The world load never reads it.
  `CREATE TABLE IF NOT EXISTS boot_publishes (
     id INTEGER PRIMARY KEY, change_sets TEXT NOT NULL, author TEXT NOT NULL, marks TEXT NOT NULL,
     state TEXT NOT NULL DEFAULT 'waiting', outcome TEXT, set_at TEXT NOT NULL, ran_at TEXT);
   CREATE INDEX IF NOT EXISTS boot_publishes_state ON boot_publishes (state, id);`,
  // editor-addon-release (addon-api 2.0.0, ChangeSetInfo.review removed): core's review columns, unread since the approval
  // stamp above took their job (`approval_needed`; the review word is the editor's `editor_draft_review`). Dropped.
  (db) => {
    const cols = (db.prepare("PRAGMA table_info(drafts)").all() as { name: string }[]).map((c) => c.name);
    for (const c of ["review", "needs_review"]) if (cols.includes(c)) db.exec(`ALTER TABLE drafts DROP COLUMN ${c}`);
  },
];


/** What content.db holds of a world's originals (contract §a): the three tables' rows and the `originals_*` meta keys. */
export interface StoredOriginals {
  segments: { selector: number; segIndex: number; bytes: Uint8Array }[];
  text: ReadonlyMap<string, Uint8Array>;
  tables: ReadonlyMap<string, string>;
  /** Every `originals_*` meta key, written with the rows. */
  meta: Readonly<Record<string, string>>;
}

/** The schema version this build reads and writes (`PRAGMA user_version`). */
export const CONTENT_SCHEMA_VERSION = MIGRATIONS.length;

/** Where a boot's migration keeps the store it started from: a folder beside content.db (never `content.db-*`). */
export const CONTENT_MIGRATE_DIR = "content-migrate";

function runMigrations(db: Database.Database): void {
  const from = db.pragma("user_version", { simple: true }) as number;
  for (let v = from; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      const m = MIGRATIONS[v]!;
      if (typeof m === "string") db.exec(m);
      else m(db);
      db.pragma(`user_version = ${v + 1}`);
    })();
  }
}

/**
 * Which edges the `refs` index holds is code, not data: a build that adds a `ref` to the schema (or changes how script refs
 * are read) must rebuild the index of a store it did not import, or Used By and the checker miss the new edges
 * (SYS-platform-beta/editor-ability-used-by). The stamp is every ref field path with its target and flags, plus
 * `REFS_LOGIC`; bump that when extractRefs or scriptRefs read the same fields differently.
 */
const REFS_LOGIC = 1;
export function refsIndexStamp(): string {
  const lines: string[] = [`logic ${REFS_LOGIC}`];
  const walk = (kind: string, fields: Record<string, FieldSpec>, prefix: string): void => {
    for (const [name, f] of Object.entries(fields)) {
      const path = `${prefix}${name}${f.type === "objectList" ? "[]" : ""}`;
      for (const r of refSpecs(f)) {
        const flags = [r.zeroIsNone && "zero", r.idOf && "idOf", r.listIdsOf && "listIdsOf", r.compareOnly && "compare", r.nullChecked && "null", r.fixedTable && "fixed", r.onlyWhen && "when"];
        lines.push(`${kind}.${path} -> ${r.kind} ${flags.filter(Boolean).join(",")}`);
      }
      if (f.fields) walk(kind, f.fields, `${path}.`);
    }
  };
  for (const kind of CONTENT_KINDS) walk(kind, SCHEMAS[kind].fields, "");
  return createHash("sha256").update(lines.join("\n")).digest("hex");
}

/** One record's index rows: the schema's refs, then a text block's script refs as field `script.<op>` (each op/target once). */
function writeRefs(db: Database.Database, kind: ContentKind, id: string, raw: Record<string, unknown>): void {
  db.prepare("DELETE FROM refs WHERE kind = ? AND id = ?").run(kind, id);
  const ins = db.prepare("INSERT INTO refs (kind, id, field, ref_kind, ref_id) VALUES (?, ?, ?, ?, ?)");
  for (const r of extractRefs(SCHEMAS[kind], raw)) ins.run(kind, id, r.field, r.refKind, r.refId);
  if (kind === "textblocks") {
    // A block's quest script names other records by id (content/scriptRefs.ts): indexed as field `script.<op>`.
    const seen = new Set<string>();
    for (const r of scriptRefs(raw as unknown as TextBlock).refs) {
      const k = `${r.op}\t${r.refKind}\t${r.refId}`;
      if (seen.has(k)) continue;
      seen.add(k);
      ins.run(kind, id, `script.${r.op}`, r.refKind, r.refId);
    }
  }
}

/**
 * Rebuilds `refs` from `records` when the store's stamp is not this build's (one transaction; records, revision and hash
 * untouched, so the content hash and GameData do not move). True when it rebuilt. A store at schema version 0 is not a store.
 */
function syncRefsIndex(db: Database.Database): boolean {
  const stamp = refsIndexStamp();
  const row = db.prepare("SELECT value FROM meta WHERE key = 'refs_index'").get() as { value: string } | undefined;
  if (row?.value === stamp) return false;
  db.transaction(() => {
    db.exec("DELETE FROM refs");
    const rows = db.prepare("SELECT kind, id, data FROM records ORDER BY kind, seq").all() as { kind: ContentKind; id: string; data: string }[];
    for (const r of rows) writeRefs(db, r.kind, r.id, JSON.parse(r.data) as Record<string, unknown>);
    db.prepare("INSERT INTO meta (key, value) VALUES ('refs_index', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(stamp);
  })();
  return true;
}

/** Rollback guard (editor-content-undo-schema): a store a newer build migrated is never opened, migrated or written. */
function refuseTooNew(db: Database.Database, path: string, found: number): never {
  db.close();
  log("error", "content_schema_too_new", { path, found, supported: MIGRATIONS.length });
  throw new Error(
    `${path} is content schema version ${found}, newer than this build understands (${MIGRATIONS.length}); refusing to open it. Restore a backup or run a newer build.`,
  );
}

export interface ContentMigration {
  from: number;
  to: number;
  /** The store as it was before (`VACUUM INTO`, at the old version), or null when none was asked for. */
  snapshot: string | null;
}

/**
 * SYS-platform-beta/editor-content-schema-migrate-on-boot: brings an existing content.db up to this build's schema, in
 * place, before anything opens it read-only. The server's own start runs it (content/serverLoad.ts), once, before the game
 * loop exists. At this version, or 0 (not a content store: the read-only open says so): nothing is written. Newer: the
 * `content_schema_too_new` refusal, file untouched. Older: `snapshotDir` gets a copy at the old version first, then each
 * migration runs in its own transaction and the WAL is checkpointed into the file (never deleted), so the file's header says
 * the new version (deploy/update.mjs `readUserVersion`, rollback mode "world").
 */
export function migrateContentStore(path: string, o: { snapshotDir: string | null; now: Date }): ContentMigration | null {
  const db = new Database(path, { fileMustExist: true });
  const from = db.pragma("user_version", { simple: true }) as number;
  if (from > MIGRATIONS.length) refuseTooNew(db, path, from);
  try {
    if (from === 0) return null;
    if (from === MIGRATIONS.length) {
      // Same schema, maybe new ref fields: the index is derived, so no snapshot (SYS-platform-beta/editor-ability-used-by).
      if (syncRefsIndex(db)) {
        db.pragma("wal_checkpoint(TRUNCATE)");
        log("info", "content_refs_reindexed", { path });
      }
      return null;
    }
    let snapshot: string | null = null;
    if (o.snapshotDir) {
      mkdirSync(o.snapshotDir, { recursive: true });
      snapshot = join(o.snapshotDir, `content.v${from}.${o.now.toISOString().replace(/[:.]/g, "-")}.db`);
      db.prepare("VACUUM INTO ?").run(snapshot);
    }
    runMigrations(db);
    syncRefsIndex(db);
    db.pragma("wal_checkpoint(TRUNCATE)");
    log("info", "content_schema_migrated", { path, from, to: MIGRATIONS.length, snapshot });
    return { from, to: MIGRATIONS.length, snapshot };
  } finally {
    db.close();
  }
}

/**
 * The map-data prebuild (prebuildMapData.ts) runs while the OLD engine still serves `path`, so it never migrates it: a store
 * behind this build is copied into `dir` (`VACUUM INTO`, read-only on the source) and the copy migrated. Null when the store
 * is at this version (read it as it is); the too-new refusal as above.
 */
export function migratedContentCopy(path: string, dir: string): string | null {
  const db = new Database(path, { readonly: true, fileMustExist: true });
  const from = db.pragma("user_version", { simple: true }) as number;
  if (from > MIGRATIONS.length) refuseTooNew(db, path, from);
  try {
    if (from === 0 || from === MIGRATIONS.length) return null;
    mkdirSync(dir, { recursive: true });
    const copy = join(dir, CONTENT_DB_FILE);
    db.prepare("VACUUM INTO ?").run(copy);
    migrateContentStore(copy, { snapshotDir: null, now: new Date(0) });
    return copy;
  } finally {
    db.close();
  }
}

export interface ImportSummary {
  revision: number;
  hash: string;
  counts: Partial<Record<ContentKind, number>>;
}

export class ContentStore {
  private constructor(private readonly db: Database.Database) {}

  /**
   * `existing` (the editor's draft writes, SYS-platform-beta/editor-draft-edit): a writable connection to a store that is
   * already there at this build's version, used as it is: no create, no migration, no journal-mode change (an installed
   * store is WAL, so the running engine's readers keep their snapshot). `timeout` = how long a write waits on a busy lock
   * before SQLITE_BUSY (better-sqlite3's default is 5 s).
   */
  /**
   * A world store's file read once, read-only, into a private in-memory copy (editor-sandbox-play threat T4): a draft laid over
   * the copy (`withDraftApplied`) never opens the file for writing.
   */
  static memoryCopyOf(path: string): ContentStore {
    const file = new Database(path, { readonly: true, fileMustExist: true });
    let bytes: Buffer;
    try {
      bytes = file.serialize();
    } finally {
      file.close();
    }
    // a WAL file's header says WAL (bytes 18-19 = 2), which an in-memory database cannot open: read it as a rollback-journal file
    bytes[18] = 1;
    bytes[19] = 1;
    const db = new Database(bytes);
    if ((db.pragma("user_version", { simple: true }) as number) !== MIGRATIONS.length) {
      db.close();
      throw new Error(`${path} is not a content store at this version (re-run content import)`);
    }
    return new ContentStore(db);
  }

  static open(path: string, opts: { readonly?: boolean; existing?: boolean; timeout?: number } = {}): ContentStore {
    const mustExist = (opts.readonly ?? false) || (opts.existing ?? false);
    const db = new Database(path, { readonly: opts.readonly ?? false, fileMustExist: mustExist, ...(opts.timeout !== undefined ? { timeout: opts.timeout } : {}) });
    const store = new ContentStore(db);
    // Rollback guard (SYS-platform-beta/editor-content-undo-schema; the players.db rule, data/database.ts): an older engine
    // must not open, and then half-understand, a world store a newer one migrated. Going back puts the kept copy back
    // (deploy/update.mjs rollbackInfo mode "world").
    const found = db.pragma("user_version", { simple: true }) as number;
    if (found > MIGRATIONS.length) refuseTooNew(db, path, found);
    if (!opts.readonly && !opts.existing) {
      db.pragma("journal_mode = WAL");
      store.migrate();
    } else if ((db.pragma("user_version", { simple: true }) as number) < MIGRATIONS.length) {
      db.close();
      throw new Error(`${path} is not a content store at this version (re-run content import)`);
    }
    return store;
  }

  private migrate(): void {
    runMigrations(this.db);
    syncRefsIndex(this.db);
  }

  /** The database's bytes as a store file (a private copy's, written for a worker to read: editor-sandbox-play-map-data). */
  serialize(): Buffer {
    return this.db.serialize();
  }

  close(): void {
    this.db.close();
  }

  /**
   * Replaces the world's originals (import-dll-originals): segments, text, tables and every `originals_*` meta key in one
   * transaction, all or nothing; rows and keys of an earlier import that the new one lacks are removed.
   */
  writeOriginals(o: StoredOriginals): void {
    this.transaction(() => {
      this.db.exec("DELETE FROM originals_segments; DELETE FROM originals_text; DELETE FROM originals_tables; DELETE FROM meta WHERE key LIKE 'originals\\_%' ESCAPE '\\';");
      const seg = this.db.prepare("INSERT INTO originals_segments (selector, seg_index, bytes) VALUES (?, ?, ?)");
      for (const g of o.segments) seg.run(g.selector, g.segIndex, Buffer.from(g.bytes));
      const text = this.db.prepare("INSERT INTO originals_text (id, bytes) VALUES (?, ?)");
      for (const [id, b] of o.text) text.run(id, Buffer.from(b));
      const table = this.db.prepare("INSERT INTO originals_tables (name, data) VALUES (?, ?)");
      for (const [n, j] of o.tables) table.run(n, j);
      for (const [k, v] of Object.entries(o.meta)) {
        if (!k.startsWith("originals_")) throw new Error(`writeOriginals: meta key ${k} is not an originals_ key`);
        this.setMeta(k, v);
      }
    });
  }

  /** The world's originals as writeOriginals left them, or null when the store holds no text (no import wrote them). */
  readOriginals(): StoredOriginals | null {
    if (!this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'originals_text'").get()) return null;
    const text = this.db.prepare("SELECT id, bytes FROM originals_text").all() as { id: string; bytes: Buffer }[];
    if (text.length === 0) return null;
    const segs = this.db.prepare("SELECT selector, seg_index, bytes FROM originals_segments ORDER BY selector").all() as
      { selector: number; seg_index: number; bytes: Buffer }[];
    const tables = this.db.prepare("SELECT name, data FROM originals_tables").all() as { name: string; data: string }[];
    const meta = this.db.prepare("SELECT key, value FROM meta WHERE key LIKE 'originals\\_%' ESCAPE '\\'").all() as { key: string; value: string }[];
    return {
      segments: segs.map((r) => ({ selector: r.selector, segIndex: r.seg_index, bytes: new Uint8Array(r.bytes) })),
      text: new Map(text.map((r) => [r.id, new Uint8Array(r.bytes)])),
      tables: new Map(tables.map((r) => [r.name, r.data])),
      meta: Object.fromEntries(meta.map((r) => [r.key, r.value])),
    };
  }

  /** The `originals_text` rows for these ids (absent ids are left out; none before the migration). Read-only. */
  originalsTextOf(ids: readonly string[]): Map<string, Uint8Array> {
    const out = new Map<string, Uint8Array>();
    if (ids.length === 0 || !this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'originals_text'").get()) return out;
    const get = this.db.prepare("SELECT bytes FROM originals_text WHERE id = ?");
    for (const id of ids) {
      const r = get.get(id) as { bytes: Buffer } | undefined;
      if (r) out.set(id, new Uint8Array(r.bytes));
    }
    return out;
  }

  /** How many text rows and which tables the store holds (the boot's backfill check; 0 and [] before the migration). */
  originalsHeld(): { text: number; tables: string[] } {
    if (!this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'originals_text'").get()) return { text: 0, tables: [] };
    const text = (this.db.prepare("SELECT COUNT(*) AS n FROM originals_text").get() as { n: number }).n;
    const tables = (this.db.prepare("SELECT name FROM originals_tables").all() as { name: string }[]).map((r) => r.name);
    return { text, tables };
  }

  /** An `originals_*` meta key (the identity and the tables stamp the boot compares), null when unset. */
  originalsMeta(key: `originals_${string}`): string | null {
    return this.meta(key);
  }

  /** Folds the WAL into the main file (CLAUDE.md WAL rule: checkpoint, never delete a live `-wal`). */
  checkpoint(): void {
    this.db.pragma("wal_checkpoint(TRUNCATE)");
  }

  /** The published content revision (0 = empty store). */
  revision(): number {
    return Number(this.meta("revision") ?? 0);
  }

  /** SHA-256 over every record in kind and import order (stamped by import; publish restamps it). */
  contentHash(): string | null {
    return this.meta("content_hash");
  }

  /** `sourceFingerprint` of the JSON folder this store was imported from (content/importWorld.ts), null if unknown. */
  importedFrom(): string | null {
    return this.meta("source_fingerprint");
  }

  /** The world's own name (editor-world-lifecycle; ours, set when the world is made or renamed), null when never named. */
  worldName(): string | null {
    return this.meta("world_name");
  }

  /** Names the world. Editor data: it never enters the content hash. */
  setWorldName(name: string): void {
    this.setMeta("world_name", name);
  }

  /** Takes the world's name away: it is a never-named world again. */
  clearWorldName(): void {
    this.db.prepare("DELETE FROM meta WHERE key = 'world_name'").run();
  }

  /**
   * The world's content line (SYS-platform-beta/console-make-world-live): an id stamped once when the store is first made
   * (content/worlds.ts newLineage) and carried by every copy, re-import and make-live of it, so two stores with one lineage
   * hold the same world's ids. Null on a store made before lineage was recorded. Editor data: never in the content hash.
   */
  lineage(): string | null {
    return this.meta("lineage");
  }

  setLineage(id: string): void {
    this.setMeta("lineage", id);
  }

  /** Where a copied world came from (`{ world, name }` as JSON, set when the copy is made), null when it was not copied. */
  copiedFrom(): { world: string; name: string | null } | null {
    const v = this.meta("copied_from");
    if (!v) return null;
    try {
      const o = JSON.parse(v) as { world?: unknown; name?: unknown };
      return typeof o.world === "string" ? { world: o.world, name: typeof o.name === "string" ? o.name : null } : null;
    } catch {
      return null;
    }
  }

  setCopiedFrom(from: { world: string; name: string | null }): void {
    this.setMeta("copied_from", JSON.stringify(from));
  }

  private meta(key: string): string | null {
    const row = this.db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  private setMeta(key: string, value: string): void {
    this.db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(key, value);
  }

  get(kind: DraftKind, id: string): Record<string, unknown> | undefined {
    if (isOriginalsKind(kind)) {
      const t = this.originalText(kind, id);
      return t === null ? undefined : (JSON.parse(t) as Record<string, unknown>);
    }
    const row = this.db.prepare("SELECT data FROM records WHERE kind = ? AND id = ?").get(kind, id) as
      | { data: string }
      | undefined;
    return row ? (JSON.parse(row.data) as Record<string, unknown>) : undefined;
  }

  /** Every record of a kind in import order. */
  all(kind: ContentKind): Record<string, unknown>[] {
    const rows = this.db.prepare("SELECT data FROM records WHERE kind = ? ORDER BY seq").all(kind) as { data: string }[];
    return rows.map((r) => JSON.parse(r.data) as Record<string, unknown>);
  }

  /** `all` with each record's stored id (a help topic's or ability name's cannot be worked out from the record). */
  entries(kind: ContentKind): { id: string; record: Record<string, unknown> }[] {
    const rows = this.db.prepare("SELECT id, data FROM records WHERE kind = ? ORDER BY seq").all(kind) as { id: string; data: string }[];
    return rows.map((r) => ({ id: r.id, record: JSON.parse(r.data) as Record<string, unknown> }));
  }

  count(kind: ContentKind): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM records WHERE kind = ?").get(kind) as { n: number }).n;
  }

  /** Records that reference `kind`/`id` ("where is this used"). */
  whereUsed(kind: ContentKind, id: string): RefRow[] {
    return this.db
      .prepare("SELECT kind, id, field, ref_kind AS refKind, ref_id AS refId FROM refs WHERE ref_kind = ? AND ref_id = ? ORDER BY kind, id, field")
      .all(kind, id) as RefRow[];
  }

  /** Every reference whose target record is missing (the checker's `dangling-ref` input, content/xref.ts). */
  danglingRefs(): DanglingEdge[] {
    return this.db
      .prepare(
        `SELECT r.kind, r.id, r.field, r.ref_kind AS refKind, r.ref_id AS refId FROM refs r
         WHERE NOT EXISTS (SELECT 1 FROM records x WHERE x.kind = r.ref_kind AND x.id = r.ref_id)
         ORDER BY r.kind, r.id, r.field, r.ref_kind, r.ref_id`,
      )
      .all() as DanglingEdge[];
  }

  has(kind: DraftKind, id: string): boolean {
    if (isOriginalsKind(kind)) return this.originalText(kind, id) !== null;
    return this.db.prepare("SELECT 1 FROM records WHERE kind = ? AND id = ?").get(kind, id) !== undefined;
  }

  /** The references a record makes. */
  refsFrom(kind: ContentKind, id: string): RefRow[] {
    return this.db
      .prepare("SELECT kind, id, field, ref_kind AS refKind, ref_id AS refId FROM refs WHERE kind = ? AND id = ? ORDER BY field, ref_kind, ref_id")
      .all(kind, id) as RefRow[];
  }

  /**
   * Writes one record (validated, refs rebuilt). The low-level write the import and publish use; editor routes go through
   * drafts (ADR-0033 rule 3), never this directly. Returns the record's id.
   */
  put(kind: DraftKind, raw: Record<string, unknown>, rev = this.revision(), explicitId?: string): string {
    if (isOriginalsKind(kind)) {
      this.putOriginal(kind, explicitId!, raw, rev);
      return explicitId!;
    }
    const schema = SCHEMAS[kind];
    const existingIds = this.db.prepare("SELECT seq FROM records WHERE kind = ? AND id = ?");
    // An index-keyed kind (abilitynames) has no id field: an edit names its slot.
    const id = explicitId ?? schema.idOf(raw, this.count(kind));
    const problems = validateRecord(schema, raw);
    if (problems.length) throw new ContentValidationError(kind, id, problems);
    const prior = existingIds.get(kind, id) as { seq: number } | undefined;
    const seq = prior?.seq ?? this.nextSeq(kind);
    this.writeRow(kind, id, seq, rev, raw);
    return id;
  }

  /** Removes a record and its outgoing refs (incoming refs stay: the cross-reference checker reports them). */
  delete(kind: DraftKind, id: string): boolean {
    if (isOriginalsKind(kind)) {
      const table = kind === "words" ? "originals_text" : "originals_tables";
      const gone = this.db.prepare(`DELETE FROM ${table} WHERE ${kind === "words" ? "id" : "name"} = ?`).run(id).changes > 0;
      if (gone) this.setMeta(ORIGINALS_EDITED, String(this.revision() + 1));
      return gone;
    }
    this.db.prepare("DELETE FROM refs WHERE kind = ? AND id = ?").run(kind, id);
    return this.db.prepare("DELETE FROM records WHERE kind = ? AND id = ?").run(kind, id).changes > 0;
  }

  /**
   * Takes the write lock at BEGIN (data/db/tx.ts `immediateTx` says why): a draft's preview, a check or a save reads first and
   * then writes, and a plain BEGIN fails at once there while another connection writes (the preview worker beside the console).
   * A read-only store's transaction stays a plain one.
   */
  transaction<T>(fn: () => T): T {
    return this.db.readonly ? this.db.transaction(fn)() : immediateTx(this.db, fn)();
  }

  /** The record's stored JSON text, exactly as written (drafts compare and keep these). */
  rawText(kind: DraftKind, id: string): string | null {
    if (isOriginalsKind(kind)) return this.originalText(kind, id);
    const row = this.db.prepare("SELECT data FROM records WHERE kind = ? AND id = ?").get(kind, id) as { data: string } | undefined;
    return row?.data ?? null;
  }

  /**
   * A words or tables row as its change-set record's JSON (`{"line":…}` with the bytes as Latin-1, `{"data":…}`), or null.
   * The stored table's text is kept as written, so a draft's `before` compares equal to it.
   */
  private originalText(kind: OriginalsKind, id: string): string | null {
    if (!this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'originals_text'").get()) return null;
    if (kind === "words") {
      const r = this.db.prepare("SELECT bytes FROM originals_text WHERE id = ?").get(id) as { bytes: Buffer } | undefined;
      return r ? JSON.stringify({ line: r.bytes.toString("latin1") }) : null;
    }
    const r = this.db.prepare("SELECT data FROM originals_tables WHERE name = ?").get(id) as { data: string } | undefined;
    return r ? `{"data":${r.data}}` : null;
  }

  /**
   * Writes one words or tables row from its record (checked as every route checks it, originalsEdits.ts) and stamps meta
   * `originals_edited` with the revision, so the world folder's own files no longer override the store at boot.
   */
  private putOriginal(kind: OriginalsKind, id: string, raw: Record<string, unknown>, rev: number): void {
    const current = kind === "words" ? (this.get("words", id)?.line as string | undefined) : undefined;
    const problems = originalProblems(kind, id, raw, current, (this.get("tables", "command_words")?.data as CommandWords[] | undefined));
    if (problems.length) throw new ContentValidationError(kind, id, problems);
    if (kind === "words") {
      this.db.prepare("INSERT INTO originals_text (id, bytes) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET bytes = excluded.bytes")
        .run(id, Buffer.from(raw.line as string, "latin1"));
    } else {
      this.db.prepare("INSERT INTO originals_tables (name, data) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET data = excluded.data")
        .run(id, JSON.stringify(raw.data));
    }
    this.setMeta(ORIGINALS_EDITED, String(rev));
  }

  /** Stamps a published revision and its hash (content/drafts.ts publish, inside its transaction). */
  stampRevision(rev: number): string {
    this.setMeta("revision", String(rev));
    const hash = this.computeHash();
    this.setMeta("content_hash", hash);
    return hash;
  }

  /** Copies the whole store to `path` (SQLite `VACUUM INTO`: a consistent snapshot, WAL folded in). */
  backupTo(path: string): void {
    this.db.prepare("VACUUM INTO ?").run(path);
  }

  /** The SQLite handle, for content/drafts.ts only (drafts, history and publishes live in this file). */
  get sqlite(): Database.Database {
    return this.db;
  }

  private nextSeq(kind: ContentKind): number {
    const row = this.db.prepare("SELECT MAX(seq) AS m FROM records WHERE kind = ?").get(kind) as { m: number | null };
    return (row.m ?? -1) + 1;
  }

  private writeRow(kind: ContentKind, id: string, seq: number, rev: number, raw: Record<string, unknown>): void {
    this.db
      .prepare(
        "INSERT INTO records (kind, id, seq, rev, data) VALUES (?, ?, ?, ?, ?) ON CONFLICT(kind, id) DO UPDATE SET seq = excluded.seq, rev = excluded.rev, data = excluded.data",
      )
      .run(kind, id, seq, rev, JSON.stringify(raw));
    writeRefs(this.db, kind, id, raw);
  }

  /**
   * Replaces the whole store with raw content (`content import`): every record validated, one transaction, revision 1 and
   * the content hash stamped. A bad record aborts the import and leaves the store as it was.
   */
  importRaw(raw: RawContent, importedAt?: string, sourceFingerprint?: string): ImportSummary {
    const rows = new Map<ContentKind, { id: string; rec: Record<string, unknown> }[]>();
    for (const kind of CONTENT_KINDS) {
      const records = toRecords(kind, raw);
      if (records !== undefined) rows.set(kind, records.map((rec, seq) => ({ id: SCHEMAS[kind].idOf(rec, seq), rec })));
    }
    return this.importRows(rows, importedAt, sourceFingerprint);
  }

  /**
   * `importRaw` with each record's id given: a whole-world copy (content/worldCopy.ts) keeps the stored ids, which an index-keyed
   * kind (helptopics, abilitynames) cannot work out again once a record before it was deleted. A kind with no rows is present.
   */
  importRows(rows: ReadonlyMap<ContentKind, readonly { id: string; rec: Record<string, unknown> }[]>, importedAt?: string, sourceFingerprint?: string): ImportSummary {
    const counts: Partial<Record<ContentKind, number>> = {};
    this.transaction(() => {
      this.db.exec("DELETE FROM records; DELETE FROM refs;");
      for (const kind of CONTENT_KINDS) {
        const records = rows.get(kind);
        if (records === undefined) continue;
        const schema = SCHEMAS[kind];
        const seen = new Set<string>();
        records.forEach(({ id, rec }, seq) => {
          const problems = validateRecord(schema, rec);
          if (seen.has(id)) problems.push("duplicate id");
          if (problems.length) throw new ContentValidationError(kind, id, problems);
          seen.add(id);
          this.writeRow(kind, id, seq, 1, rec);
        });
        counts[kind] = records.length;
      }
      this.setMeta("revision", "1");
      this.setMeta("content_hash", this.computeHash());
      this.setMeta("present_kinds", JSON.stringify(Object.keys(counts)));
      this.setMeta("refs_index", refsIndexStamp());
      if (sourceFingerprint) this.setMeta("source_fingerprint", sourceFingerprint);
      // The import is publish 1 (history starts here; its records are the baseline, not listed change by change).
      this.db.exec("DELETE FROM drafts; DELETE FROM draft_changes; DELETE FROM publishes; DELETE FROM history;");
      this.db
        .prepare("INSERT INTO publishes (rev, at, author, draft_id, name, hash, backup, undo_of) VALUES (1, ?, 'import', NULL, 'import', ?, NULL, NULL)")
        .run(importedAt ?? "", this.contentHash());
    });
    return { revision: 1, hash: this.contentHash() ?? "", counts };
  }

  /** SHA-256 over (kind, id, data) of every record in kind order then import order. */
  computeHash(): string {
    const h = createHash("sha256");
    const rows = this.db.prepare("SELECT kind, id, data FROM records ORDER BY kind, seq").iterate() as IterableIterator<{
      kind: string;
      id: string;
      data: string;
    }>;
    for (const r of rows) h.update(`${r.kind}\t${r.id}\t${r.data}\n`);
    // A world whose words or tables were edited (meta originals_edited) hashes them too, so such a publish moves the hash; an
    // unedited store keeps the hash it always had.
    if (this.meta(ORIGINALS_EDITED) !== null) {
      for (const r of this.db.prepare("SELECT id, bytes FROM originals_text ORDER BY id").iterate() as IterableIterator<{ id: string; bytes: Buffer }>) {
        h.update(`words\t${r.id}\t`).update(r.bytes).update("\n");
      }
      for (const r of this.db.prepare("SELECT name, data FROM originals_tables ORDER BY name").iterate() as IterableIterator<{ name: string; data: string }>) {
        h.update(`tables\t${r.name}\t${r.data}\n`);
      }
    }
    return h.digest("hex");
  }

  /** The kinds the store holds: the import had the kind's file, or a later write added a record. */
  presentKinds(): Set<string> {
    const present = new Set(JSON.parse(this.meta("present_kinds") ?? "[]") as string[]);
    for (const r of this.db.prepare("SELECT DISTINCT kind FROM records").all() as { kind: string }[]) present.add(r.kind);
    return present;
  }

  /** The store as the loader's raw content (the `content.db` source, ADR-0033 rule 6). */
  rawContent(): RawContent {
    const present = this.presentKinds();
    // Every stored record passed its kind's schema on write (import and put validate), so it is that kind's RawRecord.
    const typed = <K extends ContentKind>(k: K) => this.all(k) as RawRecord<K>[];
    const list = <K extends ContentKind>(k: K) => (present.has(k) ? typed(k) : undefined);
    const need = <K extends ContentKind>(k: K) => {
      if (!present.has(k)) throw new Error(`content.db has no ${k}`);
      return typed(k);
    };
    const world = present.has("world") ? (this.all("world")[0] as WorldJson | undefined) ?? null : null;
    return {
      races: need("races"),
      classes: need("classes"),
      monsters: need("monsters"),
      items: need("items"),
      rooms: need("rooms"),
      spells: need("spells"),
      shops: list("shops"),
      messages: list("messages"),
      textblocks: list("textblocks"),
      actions: list("actions"),
      spawnmonsters: list("spawnmonsters"),
      helptopics: list("helptopics"),
      maps: list("maps"),
      abilitynames: present.has("abilitynames") ? this.all("abilitynames").map((r) => r.value as string | null) : undefined,
      config: this.all("config").map((r) => [r.key as string, r.value as string]),
      world,
    };
  }
}

/** One kind of raw content as store records; undefined = the kind is absent. */
export function toRecords(kind: ContentKind, raw: RawContent): Record<string, unknown>[] | undefined {
  switch (kind) {
    case "abilitynames":
      return raw.abilitynames?.map((value) => ({ value }));
    case "config":
      return raw.config.map(([key, value]) => ({ key, value }));
    case "world":
      return raw.world ? [raw.world as unknown as Record<string, unknown>] : undefined;
    default:
      return raw[kind];
  }
}
