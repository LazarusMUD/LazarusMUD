import Database from "better-sqlite3";
import { existsSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";

/*
 * The files the world lifecycle carries beside a world's content.db (editor-addon-move M2, mmud/docs/ideas/editor-addon.md
 * §8): the editor's `editor.db`. Core owns the lifecycle (world copy, import, publish backups, snapshots, switch, restore),
 * so it moves, copies and names this file; it never reads its tables (the editor's, content/ops/editorDb.ts).
 */

/**
 * Where a world's editor.db lives: beside its content.db. A store file named `content.db` (the live world, `worlds/<id>/`)
 * pairs with `editor.db`; any other name `<stem>.db` with `<stem>.editor.db` (tests and tools keep several stores in one
 * folder). An in-memory store gets an in-memory editor.db.
 */
export function editorDbPathFor(contentDb: string): string {
  if (contentDb === "" || contentDb === ":memory:") return ":memory:";
  const base = basename(contentDb);
  if (base === "content.db") return join(dirname(contentDb), "editor.db");
  return join(dirname(contentDb), `${base.replace(/\.db$/i, "")}.editor.db`);
}

/** editor.db's files on disk: itself and its rollback journal (it keeps no WAL; see attachEditorDb). */
export const EDITOR_SIDECARS = ["", "-journal"] as const;

/**
 * The world lifecycle (M2 part 2): every copy of a content store a site keeps (a snapshot, a staged restore, a pre-publish or
 * pre-import backup) has an editor twin named the same with `content` swapped for `editor`: `content-r12-<hash>.db` ->
 * `editor-r12-<hash>.db`, `content.r3.ab12cd34.pre-import.db` -> `editor.r3.ab12cd34.pre-import.db`. Null for a name that
 * does not start with `content`.
 */
export function editorTwinName(contentName: string): string | null {
  return /^content(?=[-.])/.test(contentName) ? `editor${contentName.slice("content".length)}` : null;
}

/** True for an editor twin's file name (a snapshot, staged copy or backup; plain or encrypted), never the live editor.db. */
export function isEditorTwinName(name: string): boolean {
  return /^editor[-.].+\.db(\.age)?$/.test(name);
}

/**
 * Copies the editor.db beside `contentDb` to `out` (SQLite's VACUUM INTO: a consistent copy while the editor keeps
 * writing). False when that world has no editor.db yet (a world no M2 build opened in the editor): its content.db still
 * holds the editor's rows, so a copy of the content store carries them and the first open copies them out (rule 7).
 */
export function copyEditorDb(contentDb: string, out: string): boolean {
  const src = editorDbPathFor(contentDb);
  if (src === ":memory:" || !existsSync(src)) return false;
  for (const s of EDITOR_SIDECARS) rmSync(out + s, { force: true });
  const db = new Database(src, { readonly: true, fileMustExist: true });
  try {
    db.prepare("VACUUM INTO ?").run(out);
  } finally {
    db.close();
  }
  return true;
}
