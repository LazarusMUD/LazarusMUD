import type { ContentKind } from "@lazarus/game-model";
import type { GameData } from "../types/templates.js";
import { deleteRows, type DeleteRow } from "./contentDeletes.js";
import { draftChanges } from "./drafts.js";
import { livePatchOf, RESTART_KINDS, type LivePatch } from "./livePatch.js";
import type { ContentStore } from "./store.js";

/*
 * A draft edit laid over a running sandbox (SYS-platform-beta/editor-sandbox-live-apply; editor-experience.md §17.6 follow-up):
 * the sandbox worker keeps the records it was built from, builds the world again from the draft as it is now, and the records
 * that differ become a live patch, which `SandboxEngine.applyLive` applies through core's own live apply (ADR-0034,
 * content/liveApply.ts), as a publish reaches the live world. Characters stay where they are with what they have; a Restart
 * puts each back to its saved set-up.
 *
 * Restart kinds (maps, world, config; `RESTART_KINDS`) are not applied live, as on the live world: they are reported, and the
 * snapshot keeps their old value so every later apply reports them again until a Restart builds them in.
 */

/** Every record of a built world by `kind\tid`, as its stored JSON. */
export type RecordSnapshot = Map<string, string>;

/** What one build of a sandbox world leaves for a later live apply. */
export interface SandboxBuild {
  gameData: GameData;
  records: RecordSnapshot;
  /** The store's published deletes with a replacement, then the draft's own. */
  deletes: DeleteRow[];
  rev: number;
}

/** The store's records as they stand (inside `withDraftApplied`, the would-be world). */
export function recordSnapshot(store: ContentStore): RecordSnapshot {
  const out: RecordSnapshot = new Map();
  for (const r of store.sqlite.prepare("SELECT kind, id, data FROM records").iterate() as Iterable<{ kind: string; id: string; data: string }>) {
    out.set(`${r.kind}\t${r.id}`, r.data);
  }
  return out;
}

/** The deletes a sandbox world carries: the store's history, then the draft's deletes that name a replacement. */
export function sandboxDeletes(store: ContentStore, draftId: number | null, rev: number): DeleteRow[] {
  const rows = deleteRows(store);
  if (draftId === null) return rows;
  for (const c of draftChanges(store, draftId)) {
    if (c.after !== null || c.replacement === undefined) continue;
    rows.push({ kind: c.kind, id: c.id, before: c.before === null ? null : JSON.stringify(c.before), replacement: c.replacement, rev });
  }
  return rows;
}

/**
 * The live patch from the records a sandbox runs (`prev`) to a new build, and the snapshot to keep once it is applied (the new
 * records, except a restart kind keeps its old value). `patch` is null when nothing differs.
 */
export function sandboxPatch(prev: RecordSnapshot, next: SandboxBuild): { patch: LivePatch | null; records: RecordSnapshot } {
  const replacements = new Map(next.deletes.map((d) => [`${d.kind}\t${d.id}`, d.replacement]));
  const changes: { kind: ContentKind; id: string; after: Record<string, unknown> | null; replacement?: string }[] = [];
  const records: RecordSnapshot = new Map(next.records);
  const keys = new Set([...prev.keys(), ...next.records.keys()]);
  for (const key of [...keys].sort()) {
    const was = prev.get(key);
    const now = next.records.get(key);
    if (was === now) continue;
    const tab = key.indexOf("\t");
    const kind = key.slice(0, tab) as ContentKind;
    const id = key.slice(tab + 1);
    if (RESTART_KINDS.has(kind)) {
      if (was === undefined) records.delete(key);
      else records.set(key, was);
    }
    const replacement = now === undefined ? replacements.get(key) : undefined;
    changes.push({ kind, id, after: now === undefined ? null : {}, ...(replacement !== undefined ? { replacement } : {}) });
  }
  if (!changes.length) return { patch: null, records };
  return { patch: livePatchOf(next.deletes, next.rev, changes, next.gameData), records };
}
