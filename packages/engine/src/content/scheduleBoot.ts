import type { LogEvent } from "@lazarus/protocol/logEvents";
import { existsSync } from "node:fs";
import type { BootPublishOutcome } from "@lazarus/addon-api";
import type { PublishResult } from "./drafts.js";
import { approvalOf, draftMark, getDraft } from "./drafts.js";
import { publishInProcess } from "./service.js";
import { ContentStore } from "./store.js";
import { claimBoot, finishBoot, releaseRunningBoot, waitingBoot, type BootPublishInvalid } from "./bootPublish.js";
import type { LiveUse } from "./xref.js";

/*
 * The boot run (editor-addon-move M3 part 4b, addon-api 1.20.0; mmud/docs/ideas/editor-addon.md §8 "Part 4b"): every
 * publish set for the next boot (content/bootPublish.ts, `ChangeSets.publishAtBoot`) runs at the game server's boot, before
 * the world is loaded from content.db, so it takes effect in that load. No game is running yet, so the publish is the gate's
 * in-process one (service.ts `publishInProcess`), checked against the saved players' state.
 *
 * Core checks, per row, oldest first: each set still open (`not-open`); each set's mark as it was set, or an approval stamp
 * that holds now (a reviewer saw the change: owner s750 open question 2, answer b), else `changed`; then the publish gate,
 * which checks the stamp itself (`review`). Who may publish and the review rule were the add-on's to check when it set the
 * row (the editor's askPublish); a change of either between then and the boot is not re-applied here. A refusal is recorded
 * on the row (the add-on reads it back) and never stops the boot. Nothing here imports an add-on.
 */

export interface BootRunOptions {
  now: () => Date;
  /** The world folder's backups directory (`<world>/backups`). */
  backupDir: string;
  /** What the saved players hold (content/serverLoad.ts `savedUseFor`), read once, on the first row that publishes. */
  live: () => LiveUse;
  log: (event: LogEvent, fields: Record<string, unknown>) => void;
  /** How long to wait for the console's write lock (ms). */
  timeout?: number;
}

export interface BootRun {
  id: number;
  changeSets: number[];
  state: "done" | "refused";
  outcome: BootPublishOutcome;
}

const REFUSED_WORDS: Record<Exclude<PublishResult, { ok: true }>["reason"], string> = {
  "not-open": "is no longer open",
  empty: "has no changes",
  conflicts: "conflicts with what was published since",
  blocked: "has a problem that stops a publish",
  review: "changed after it was approved",
};

/** Runs every waiting boot publish, oldest first. No content.db, or none waiting: nothing happens. */
export function runBootPublishes(contentDb: string, o: BootRunOptions): BootRun[] {
  if (!existsSync(contentDb)) return [];
  const s = ContentStore.open(contentDb, { existing: true, ...(o.timeout !== undefined ? { timeout: o.timeout } : {}) });
  const ran: BootRun[] = [];
  let live: LiveUse | undefined;
  const log = o.log; // called bare, so the console's log-words scan (log-events.test.ts) finds the event name
  try {
    releaseRunningBoot(s);
    for (const row of waitingBoot(s)) {
      if (!claimBoot(s, row.id, o.now())) continue;
      const res = runOne(s, row, o, () => (live ??= o.live()));
      finishBoot(s, row.id, res.state, res.outcome, o.now());
      log("boot_publish_ran", { id: row.id, changeSets: row.changeSets, author: row.author, state: res.state, ...res.outcome });
      ran.push({ id: row.id, changeSets: [...row.changeSets], ...res });
    }
  } finally {
    s.close();
  }
  return ran;
}

type Row = ReturnType<typeof waitingBoot>[number];

function runOne(s: ContentStore, row: Row, o: BootRunOptions, live: () => LiveUse): Pick<BootRun, "state" | "outcome"> {
  const refused = (reason: string, message: string, changeSet?: number): Pick<BootRun, "state" | "outcome"> =>
    ({ state: "refused", outcome: { reason, message, ...(changeSet !== undefined ? { changeSet } : {}) } });
  try {
    for (const id of row.changeSets) {
      const d = getDraft(s, id);
      if (d?.state !== "open") return refused("not-open", `${d ? `"${d.name}"` : `Draft ${id}`} ${REFUSED_WORDS["not-open"]}, so it was not published.`, id);
    }
    for (const [i, id] of row.changeSets.entries()) {
      if (draftMark(s, id) === row.marks[i] || approvalOf(s, id).holds) continue;
      return refused("changed", `"${getDraft(s, id)!.name}" changed after its publish time was set, so it was not published. Set the time again to publish it as it is now.`, id);
    }
    const r = publishInProcess(s, row.changeSets, { author: row.author, now: o.now(), live: live(), backupDir: o.backupDir });
    if (r.ok) return { state: "done", outcome: { rev: r.rev } };
    if (r.why !== "refused") return refused("error", `The publish could not run (${r.why}).`);
    const reason = r.reason as keyof typeof REFUSED_WORDS;
    const which = (typeof r.detail.draftId === "number" ? r.detail.draftId : undefined) ?? (row.changeSets.length === 1 ? row.changeSets[0] : undefined);
    const name = which === undefined ? "The bundle" : `Draft ${which}`;
    return refused(reason, `${name} ${REFUSED_WORDS[reason] ?? "was refused"}, so it was not published.`, which);
  } catch (e) {
    return refused("error", String((e as BootPublishInvalid | Error)?.message ?? e).slice(0, 300));
  }
}
