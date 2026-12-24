import Database from "better-sqlite3";
import { existsSync } from "node:fs";
import type { AddonSql, WorldStorage } from "@lazarus/addon-api";
import { editorDbPathFor } from "./worldFiles.js";

/*
 * World storage (addon-api 1.15.0; editor-addon-move M3 part 1, mmud/docs/ideas/editor-addon.md §8): an add-on's own file
 * beside a world's content.db, attached on a world handle's connection under the add-on's schema name, so the add-on's writes
 * and the world's share one transaction (in WAL mode a commit is atomic per file: the editor's §8 crash-recovery rule says what
 * a half left alone means). Core makes the file, migrates it through the add-on's own `migrate` and carries it with the world
 * (worldFiles.ts); it never reads the add-on's tables.
 *
 * The file keeps SQLite's rollback journal, not WAL: a read-only handle can attach it with no writer around (a WAL file needs
 * its -shm, which only a writer makes). A missing or older file seen from a read-only connection (or one opened `existing`,
 * which cannot create a file) is made and migrated by a short connection of its own first, which reads content.db as `src`.
 */

/** Names an add-on may not attach its storage under (SQLite's own, and the short migrating connection's `src`). */
const RESERVED_SCHEMAS = new Set(["main", "temp", "src"]);

/** The world storage file names core carries (addon-api `WORLD_STORAGE_FILES`; core keeps its own copy, held equal in a test). */
export const WORLD_STORAGE_FILES: readonly string[] = ["editor.db"];

/** A spec core can attach, or the reason it cannot. */
export function storageProblem(spec: WorldStorage): string | undefined {
  if (!WORLD_STORAGE_FILES.includes(spec.file)) return `world storage ${spec.file}: core carries only ${WORLD_STORAGE_FILES.join(", ")} in this version`;
  if (!/^[a-z]+$/.test(spec.schema) || RESERVED_SCHEMAS.has(spec.schema)) return `world storage schema "${spec.schema}" is not allowed`;
  if (!Number.isInteger(spec.version) || spec.version < 1) return `world storage version ${spec.version} is not a whole number from 1`;
  return undefined;
}

/** Where a world's storage file lives, beside its content.db (`editor.db`: worldFiles.ts `editorDbPathFor`). */
export function storagePathFor(contentDb: string, spec: WorldStorage): string {
  const p = storageProblem(spec);
  if (p) throw new Error(p);
  return editorDbPathFor(contentDb);
}

const versionOf = (db: Database.Database, s: string): number => db.pragma(`${s}.user_version`, { simple: true }) as number;

/**
 * Brings schema `target` to the spec's version in one transaction that writes `target` alone (the add-on's `migrate`, then the
 * version). Refuses a file a newer version wrote (the content store's rollback guard). `legacy` is the content schema.
 */
export function migrateStorage(db: Database.Database, spec: WorldStorage, target: string, legacy: string, label: string): void {
  const found = versionOf(db, target);
  if (found > spec.version) throw new Error(`${label} is ${spec.schema} schema ${found}; this build reads ${spec.version} (a newer build wrote it)`);
  if (found === spec.version) return;
  db.transaction(() => {
    const from = versionOf(db, target);
    if (from >= spec.version) return; // another connection got there first
    spec.migrate(db as AddonSql, target, from, legacy);
    db.pragma(`${target}.user_version = ${spec.version}`);
  })();
}

/**
 * Attaches the world storage on a content connection under `spec.schema`, made and migrated first. A writable connection
 * migrates it in place (the copy reads `main`); a read-only one has it migrated by a short connection of its own, then
 * attaches it read-only. Must run outside a transaction (SQLite refuses ATTACH inside one).
 */
export function attachStorage(db: Database.Database, spec: WorldStorage): void {
  if (db.inTransaction) throw new Error(`${spec.file}: the add-on's storage was first reached inside a transaction (call storage() before it)`);
  const path = storagePathFor(db.memory ? ":memory:" : db.name, spec);
  if (path !== ":memory:" && (db.readonly || !existsSync(path))) {
    const w = new Database(path);
    try {
      if (versionOf(w, "main") < spec.version) {
        w.prepare("ATTACH DATABASE ? AS src").run(db.name);
        migrateStorage(w, spec, "main", "src", path);
      }
    } finally {
      w.close();
    }
    if (db.readonly) {
      db.prepare(`ATTACH DATABASE ? AS ${spec.schema}`).run(path);
      const found = versionOf(db, spec.schema);
      if (found > spec.version) throw new Error(`${path} is ${spec.schema} schema ${found}; this build reads ${spec.version} (a newer build wrote it)`);
      return;
    }
  }
  db.prepare(`ATTACH DATABASE ? AS ${spec.schema}`).run(path);
  migrateStorage(db, spec, spec.schema, "main", path);
}

const attached = new WeakMap<Database.Database, string>();

/** `WorldHandle.storage()` over a connection: attaches once per connection, then hands the connection as `AddonSql`. */
export function storageOn(db: Database.Database, spec: WorldStorage | undefined): AddonSql {
  if (!spec) throw new Error("these world handles were made with no world storage");
  const at = attached.get(db);
  if (at === undefined) {
    attachStorage(db, spec);
    attached.set(db, spec.schema);
  } else if (at !== spec.schema) throw new Error(`this connection already has world storage ${at} attached`);
  return db;
}
