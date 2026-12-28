import { isDeepStrictEqual } from "node:util";
import { draftChanges, getDraft, getPublish, rebaseDraft } from "./drafts.js";
import type { PackRecord } from "./packs.js";
import type { ContentStore, DraftKind } from "./store.js";

/*
 * SYS-platform-beta/editor-local-app, Send: what was changed in a copy of a world since it was copied, as records to take. Host
 * tooling (ADR-0021). The other half is the server's: `ChangeSets.startFrom` lays these over the revision the copy was made from.
 */

/** Why a copy's changes cannot be listed; the caller has the words for its reader. */
export class SendTakeRefused extends Error {
  constructor(
    readonly why: "not-the-copy" | "no-draft" | "unsettled",
    /** `unsettled`: how many changes wait to be settled. */
    readonly count = 0,
  ) {
    super(why);
  }
}

/**
 * Every record that differs from the copied world: all that was published since revision `copy.rev`, and one open draft over
 * it, as publishing that draft now would leave it. A record back as it was is left out; null = deleted.
 *
 * `copy.hash` and an unbroken row of publishes show that history tells the whole story: content put in any other way (an
 * import) starts history over, and what it changed would be missing here. `store` is a private copy (`memoryCopyOf`): the
 * draft is brought onto the latest revision in it, which the builder's own draft never notices.
 */
export function changesSinceCopy(store: ContentStore, copy: { rev: number; hash: string }, draftId: number | undefined, now: Date): PackRecord[] {
  for (let rev = copy.rev; rev <= store.revision(); rev++) if (!getPublish(store, rev)) throw new SendTakeRefused("not-the-copy");
  if (getPublish(store, copy.rev)?.hash !== copy.hash) throw new SendTakeRefused("not-the-copy");
  const parse = (t: string | null) => (t === null ? null : (JSON.parse(t) as Record<string, unknown>));
  const at = new Map<string, { kind: DraftKind; id: string; before: Record<string, unknown> | null; record: Record<string, unknown> | null }>();
  const rows = store.sqlite.prepare("SELECT kind, id, before FROM history WHERE rev > ? ORDER BY rev").all(copy.rev) as { kind: DraftKind; id: string; before: string | null }[];
  for (const r of rows) {
    const key = `${r.kind}\u0000${r.id}`;
    if (!at.has(key)) at.set(key, { kind: r.kind, id: r.id, before: parse(r.before), record: store.get(r.kind, r.id) ?? null });
  }
  if (draftId !== undefined) {
    if (getDraft(store, draftId)?.state !== "open") throw new SendTakeRefused("no-draft");
    rebaseDraft(store, draftId, now);
    const changes = draftChanges(store, draftId);
    const open = changes.filter((c) => c.conflict).length;
    if (open) throw new SendTakeRefused("unsettled", open);
    for (const c of changes) {
      const key = `${c.kind}\u0000${c.id}`;
      const before = at.has(key) ? at.get(key)!.before : (c.before as Record<string, unknown> | null);
      at.set(key, { kind: c.kind, id: c.id, before, record: c.after as Record<string, unknown> | null });
    }
  }
  return [...at.values()].filter((r) => !isDeepStrictEqual(r.before, r.record)).map(({ kind, id, record }) => ({ kind, id, record }));
}
