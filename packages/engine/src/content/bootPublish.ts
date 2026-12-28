import type { BootPublishId, BootPublishInfo, BootPublishOutcome, BootPublishState, ChangeSetId } from "@lazarus/addon-api";
import { BUNDLE_MAX, DraftError, draftMark, getDraft } from "./drafts.js";
import { authorName } from "./publishRow.js";
import type { ContentStore } from "./store.js";

/*
 * editor-addon-move M3 part 4b (addon-api 1.20.0; mmud/docs/ideas/editor-addon.md §8 "Part 4b"): a publish set for the game
 * server's next boot, as core data in content.db `boot_publishes`. An add-on sets it (`ChangeSets.publishAtBoot`) and reads
 * it back (`bootPublish`); core's boot run (content/scheduleBoot.ts) claims and runs it before the world loads. Who may
 * publish and the review rule are the add-on's, checked when it sets the row; core keeps the marks and checks the rest at boot.
 *
 * States: waiting -> running -> done | refused; waiting -> cancelled. A row left running (the boot stopped mid-run) goes
 * back to waiting at the next boot: the publish is all or none, and a set it did publish is no longer open, so the rerun
 * refuses it `not-open`.
 */

/** A boot publish the store refused to set (a `ChangeSetRefusal` `invalid`: no sets, too many, a repeat, a bad author). */
export class BootPublishInvalid extends Error {
  readonly refused = "change-set" as const;
  readonly refusal = "invalid" as const;
}

interface Row {
  id: number; change_sets: string; author: string; marks: string; state: BootPublishState;
  outcome: string | null; set_at: string; ran_at: string | null;
}

const infoOf = (r: Row): BootPublishInfo => ({
  id: r.id, changeSets: JSON.parse(r.change_sets) as ChangeSetId[], author: r.author, state: r.state,
  outcome: r.outcome === null ? null : (JSON.parse(r.outcome) as BootPublishOutcome), setAt: r.set_at, ranAt: r.ran_at,
});

/** `ChangeSets.publishAtBoot`: one row, each set's mark as it is now. Throws `DraftError` for a set that is not open. */
export function publishAtBoot(store: ContentStore, ids: readonly ChangeSetId[], o: { author: string; now: Date }): BootPublishId {
  if (!ids.length || ids.length > BUNDLE_MAX) throw new BootPublishInvalid(`A boot publish takes 1-${BUNDLE_MAX} change sets.`);
  if (new Set(ids).size !== ids.length) throw new BootPublishInvalid("A change set is named twice.");
  const author = authorName(o.author);
  if (author === null) throw new BootPublishInvalid(`${JSON.stringify(o.author)} cannot be recorded as who published.`);
  for (const id of ids) {
    const d = getDraft(store, id);
    if (!d) throw new DraftError(`no draft ${id}`);
    if (d.state !== "open") throw new DraftError(`draft ${id} is ${d.state}`);
  }
  const marks = ids.map((id) => draftMark(store, id));
  return Number(store.sqlite.prepare(
    "INSERT INTO boot_publishes (change_sets, author, marks, state, set_at) VALUES (?, ?, ?, 'waiting', ?)",
  ).run(JSON.stringify(ids), author, JSON.stringify(marks), o.now.toISOString()).lastInsertRowid);
}

/** `ChangeSets.bootPublish`. */
export function bootPublishOf(store: ContentStore, id: BootPublishId): BootPublishInfo | undefined {
  const r = store.sqlite.prepare("SELECT * FROM boot_publishes WHERE id = ?").get(id) as Row | undefined;
  return r && infoOf(r);
}

/** `ChangeSets.cancelBootPublish`: waiting -> cancelled. */
export function cancelBootPublish(store: ContentStore, id: BootPublishId, now: Date): boolean {
  return store.sqlite.prepare("UPDATE boot_publishes SET state = 'cancelled', ran_at = ? WHERE id = ? AND state = 'waiting'")
    .run(now.toISOString(), id).changes === 1;
}

// --- the boot run's half (content/scheduleBoot.ts) ------------------------------------------------------------------------

/** A run left `running` by a boot that stopped goes back to waiting. Returns how many. */
export function releaseRunningBoot(store: ContentStore): number {
  return store.sqlite.prepare("UPDATE boot_publishes SET state = 'waiting', ran_at = NULL WHERE state = 'running'").run().changes;
}

/** The waiting rows, oldest first, with the marks they were set with. */
export function waitingBoot(store: ContentStore): (BootPublishInfo & { marks: string[] })[] {
  return (store.sqlite.prepare("SELECT * FROM boot_publishes WHERE state = 'waiting' ORDER BY id").all() as Row[])
    .map((r) => ({ ...infoOf(r), marks: JSON.parse(r.marks) as string[] }));
}

/** waiting -> running; false = cancelled meanwhile. */
export function claimBoot(store: ContentStore, id: BootPublishId, now: Date): boolean {
  return store.sqlite.prepare("UPDATE boot_publishes SET state = 'running', ran_at = ? WHERE id = ? AND state = 'waiting'")
    .run(now.toISOString(), id).changes === 1;
}

/** Records how a claimed run ended. */
export function finishBoot(store: ContentStore, id: BootPublishId, state: "done" | "refused", outcome: BootPublishOutcome, now: Date): void {
  store.sqlite.prepare("UPDATE boot_publishes SET state = ?, outcome = ?, ran_at = ? WHERE id = ? AND state = 'running'")
    .run(state, JSON.stringify(outcome), now.toISOString(), id);
}
