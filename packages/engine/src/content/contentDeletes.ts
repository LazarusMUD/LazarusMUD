import type { ContentKind } from "@lazarus/game-model";
import type { ContentStore } from "./store.js";

/*
 * What published deletes replaced, for the saves that were not online to see them (ADR-0033 rule 7, ADR-0034 rule 6;
 * SYS-platform-beta/editor-p1-save-content-revision).
 *
 * A publish may delete a record only when it names a replacement for every live or saved holder (ADR-0034 rule 4,
 * `checkDeletes`), and `history` keeps that replacement. This index is the latest delete of each record that named one.
 * The login reconcile (player/contentReconcile.ts) asks it only about ids the live world no longer has, so it is idempotent
 * and needs no revision arithmetic: a re-import (`content import --replace`) starts a fresh `content.db` at revision 1 with
 * an empty history, so revision numbers alone cannot say which publishes a save missed.
 */

export interface DeletedRecord {
  /** The id that replaced it (a same-kind id the publish kept, or "despawn" for a monster). */
  replacement: string;
  /** The record as it was before the delete (its JSON), for what a holder must undo (an item's granted spell). */
  before: Record<string, unknown> | null;
}

export interface ContentDeletes {
  /** The latest delete of `kind`/`id` that named a replacement, if any. */
  deleted(kind: ContentKind, id: string): DeletedRecord | undefined;
  /** The rows it was built from (`contentDeletesFrom`), so a worker can rebuild it. */
  readonly rows?: readonly DeleteRow[];
}

export const NO_DELETES: ContentDeletes = { deleted: () => undefined, rows: [] };

/** A delete with a replacement, as the store's history keeps it (`deleteRows`); plain data, so it can cross a worker. */
export interface DeleteRow {
  kind: string;
  id: string;
  before: string | null;
  replacement: string;
  /** The publish that deleted it (absent on a row built by hand): a boot compares it with the world snapshot's revision. */
  rev?: number;
}

/** Every delete with a replacement in the store's history, oldest first. */
export function deleteRows(store: ContentStore): DeleteRow[] {
  return store.sqlite
    .prepare("SELECT kind, id, before, replacement, rev FROM history WHERE after IS NULL AND replacement IS NOT NULL ORDER BY rev ASC")
    .all() as DeleteRow[];
}

/** The deletes from `deleteRows`, newest per record. */
export function contentDeletesFrom(rows: readonly DeleteRow[]): ContentDeletes {
  if (rows.length === 0) return NO_DELETES;
  const index = new Map<string, DeletedRecord>();
  for (const r of rows) {
    index.set(`${r.kind}\t${r.id}`, { replacement: r.replacement, before: r.before ? (JSON.parse(r.before) as Record<string, unknown>) : null });
  }
  return { deleted: (kind, id) => index.get(`${kind}\t${id}`), rows };
}

/** Reads every delete with a replacement from the store's history, newest per record. */
export function loadContentDeletes(store: ContentStore): ContentDeletes {
  return contentDeletesFrom(deleteRows(store));
}

/**
 * The id a holder of `id` should now hold: `id` itself while the live world has it, else its replacement, followed while the
 * replacement was itself deleted later (A -> B, then B -> C). `undefined` = missing and no delete names a replacement (a
 * record removed by a re-import, or hand-edited away): the caller leaves the holder as it is.
 */
export function resolveReplacement(
  deletes: ContentDeletes,
  kind: ContentKind,
  id: string,
  exists: (id: string) => boolean,
): string | undefined {
  let cur = id;
  const seen = new Set<string>();
  while (!exists(cur)) {
    if (seen.has(cur)) return undefined; // a cycle cannot come from history (a replacement is kept when named), but never loop
    seen.add(cur);
    const d = deletes.deleted(kind, cur);
    if (!d) return undefined;
    cur = d.replacement;
  }
  return cur;
}
